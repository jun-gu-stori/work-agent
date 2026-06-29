import path from "path";
import fs from "fs";
import { pathToFileURL } from "url";
import { parseArgs, getString } from "./lib/parse-args.mjs";
import { readJson, writeJson, outputDirForDate } from "./lib/paths.mjs";
import { mergeSources } from "./lib/source-merger.mjs";
import { isSlackEnabled } from "./lib/slack-config.mjs";
import { readJsonl, writeJsonl, exportFeishuJsonlFromSource, buildFeishuSourceFromJsonl } from "./lib/raw-jsonl.mjs";
import { loadProjectMatcher } from "./lib/project-matcher.mjs";
import { loadTeamRegistry, buildTeamLookup, summarizeTeamCoverage } from "./lib/team-attribution.mjs";
import { normalizeSlackRecords, normalizeFeishuSource } from "./lib/message-normalizer.mjs";

export function runMergeSources(args) {
  if (!args) args = parseArgs();
  const runDate = getString(args, "run-date");
  if (!runDate) throw new Error("--run-date is required");
  const dir = outputDirForDate(runDate);
  const rawDir = path.join(dir, "raw");
  fs.mkdirSync(rawDir, { recursive: true });
  const feishuSourcePath = path.join(dir, "feishu-source.json");
  const feishuJsonlPath = path.join(rawDir, "feishu.jsonl");
  const slackJsonlPath = path.join(rawDir, "slack.jsonl");
  let feishuMeta = null;
  if (fs.existsSync(feishuSourcePath)) {
    feishuMeta = readJson(feishuSourcePath);
    writeJsonl(feishuJsonlPath, exportFeishuJsonlFromSource(feishuMeta));
  }
  const slackOn = isSlackEnabled();
  if (slackOn && !fs.existsSync(slackJsonlPath)) {
    const err = new Error("slack.jsonl missing");
    err.code = "slack_jsonl_missing";
    throw err;
  }
  let feishuSource = null;
  let slackSource = null;
  if (fs.existsSync(feishuJsonlPath)) {
    feishuSource = buildFeishuSourceFromJsonl(readJsonl(feishuJsonlPath), feishuMeta || {});
  } else if (feishuMeta) {
    feishuSource = feishuMeta;
  }
  if (feishuSource) {
    (function (src, norm) {
      Object.assign(src, norm.meta, { messages: norm.messages });
    })(feishuSource, normalizeFeishuSource(feishuSource));
  }
  if (fs.existsSync(slackJsonlPath)) {
    const matcherState = loadProjectMatcher();
    const teamLookup = buildTeamLookup(loadTeamRegistry());
    const projectRegistry = readJson("config/project-registry.json");
    (function (norm) {
      const active = new Set(norm.attributedRecords.map((r) => r.channel_id).filter(Boolean));
      const teamCov = summarizeTeamCoverage(norm.attributedRecords.map((r) => ({ text: r.text, sender_team_scope: r.sender_team_scope, mentioned_team_members: r.mentioned_team_members, team_relevance_score: r.team_relevance_score })));
      slackSource = { runDate, window: feishuMeta?.window || {}, channels: [], messages: norm.messages, coverage: Object.assign({ channels_scanned_count: active.size, active_channels_count: active.size, messages_read: norm.attributedRecords.length }, teamCov) };
    })(normalizeSlackRecords(readJsonl(slackJsonlPath), { matcherState, teamLookup, projectRegistry }));

  }
  const merged = mergeSources({ runDate, feishuSource, slackSource, preNormalized: true });
  const outPath = path.join(dir, "merged-source.json");
  writeJson(outPath, merged);
  return { output_path: outPath, runDate, merged };
}

async function main() {
  const result = runMergeSources();
  const { merged } = result;
  console.log(JSON.stringify({ ok: true, output_path: result.output_path, run_date: merged.run_date, warnings: merged.warnings, coverage: merged.coverage, messages: merged.messages.length }));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
