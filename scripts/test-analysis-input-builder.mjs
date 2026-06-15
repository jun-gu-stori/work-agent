import fs from "fs";
import path from "path";
import { readJson, writeJson } from "./lib/paths.mjs";
import { mergeSources } from "./lib/source-merger.mjs";
import { loadAnalysisSource } from "./lib/analysis-source-loader.mjs";
import { runBuildAnalysisInput } from "./lib/analysis-input-builder.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function collectMessageIds(analysis) {
  const ids = new Set();
  for (const ev of analysis.events || []) {
    if (ev.message_id) ids.add(ev.message_id);
  }
  for (const msg of analysis.important_messages || []) {
    if (msg.message_id) ids.add(msg.message_id);
  }
  for (const section of Object.values(analysis.project_sections || {})) {
    for (const ref of section.messages || []) {
      if (ref.message_id) ids.add(ref.message_id);
    }
    for (const ref of section.events || []) {
      if (ref.message_id) ids.add(ref.message_id);
    }
  }
  return ids;
}

function collectSources(analysis) {
  const sources = new Set();
  for (const ev of analysis.events || []) {
    if (ev.source) sources.add(ev.source);
  }
  for (const msg of analysis.important_messages || []) {
    if (msg.source) sources.add(msg.source);
  }
  return sources;
}

function countDupRefs(analysis, messageId) {
  let n = 0;
  for (const ev of analysis.events || []) {
    if (ev.message_id === messageId) n += 1;
  }
  for (const msg of analysis.important_messages || []) {
    if (msg.message_id === messageId) n += 1;
  }
  for (const section of Object.values(analysis.project_sections || {})) {
    for (const ref of section.messages || []) {
      if (ref.message_id === messageId) n += 1;
    }
    for (const ref of section.events || []) {
      if (ref.message_id === messageId) n += 1;
    }
  }
  return n;
}

const runDate = "2099-01-15";
const outRel = path.join("output", runDate);
let feishuOnlyDir = null;
const outDir = path.join(process.cwd(), outRel);
fs.mkdirSync(outDir, { recursive: true });

const feishuSample = readJson("scripts/test-fixtures/feishu-source.sample.json");
const slackSample = readJson("scripts/test-fixtures/slack-source.sample.json");

const merged = mergeSources({
  runDate,
  feishuSource: feishuSample,
  slackSource: slackSample,
});
writeJson(path.join(outRel, "merged-source.json"), merged);

try {
  const built = runBuildAnalysisInput({ "run-date": runDate });
  assert(built.warnings.length === 0, "merged build no loader warnings");
  const analysis = readJson(built.output_path);
  const sources = collectSources(analysis);
  assert(sources.has("feishu") && sources.has("slack"), "both sources in analysis output");
  const ids = collectMessageIds(analysis);
  assert([...ids].filter((id) => id === "om_feishu_dup").length <= 1, "dedup id once");
  assert(ids.has("slack:only"), "slack-only message represented");

  const feishuOnlyRun = "2099-01-16";
  const feishuOnlyRel = path.join("output", feishuOnlyRun);
  feishuOnlyDir = path.join(process.cwd(), feishuOnlyRel);
  fs.mkdirSync(feishuOnlyDir, { recursive: true });
  writeJson(path.join(feishuOnlyRel, "feishu-source.json"), feishuSample);
  const loaded = loadAnalysisSource(feishuOnlyRun);
  assert(
    loaded.warnings.includes("merged_source_missing_use_feishu_fallback"),
    "feishu fallback warning",
  );
  assert(loaded.kind === "feishu_fallback", "feishu fallback kind");
  const fb = runBuildAnalysisInput({ "run-date": feishuOnlyRun });
  assert(
    fb.warnings.includes("merged_source_missing_use_feishu_fallback"),
    "builder propagates fallback warning",
  );

  const feishuOnlyMerge = mergeSources({
    runDate: "2099-01-17",
    feishuSource: feishuSample,
    slackSource: null,
  });
  assert(feishuOnlyMerge.warnings.includes("slack_source_missing"), "merge slack missing warning");

  const dupRefs = countDupRefs(analysis, "om_feishu_dup");
  assert(dupRefs <= 1, "om_feishu_dup appears once in compact output");

  console.log("test:analysis-input-builder ok", {
    sources: [...sources],
    message_ids: ids.size,
    dup_refs: dupRefs,
  });
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
  if (feishuOnlyDir) fs.rmSync(feishuOnlyDir, { recursive: true, force: true });
}
