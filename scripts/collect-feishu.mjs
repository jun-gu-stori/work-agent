import path from "path";
import { parseArgs, getBool } from "./lib/parse-args.mjs";
import { readJson, writeJson, outputDirForDate } from "./lib/paths.mjs";
import { resolveDailyWindow } from "./lib/daily-window.mjs";
import { runActiveScan } from "./feishu-active-scan.mjs";
import { runHistoryCollect } from "./feishu-history-collect.mjs";
import { loadProjectMatcher, attachMatchedProjects } from "./lib/project-matcher.mjs";
import {
  loadTeamRegistry,
  buildTeamLookup,
  attachTeamAttribution,
  summarizeTeamCoverage,
} from "./lib/team-attribution.mjs";
import { pathToFileURL } from "url";
import { buildLlmInput } from "./lib/event-extractor.mjs";
import { compactAnalysisInput } from "./lib/analysis-compactor.mjs";

export async function runCollect(args = parseArgs()) {
  const mock = getBool(args, "mock", false);
  const compactFlag = getBool(args, "compact", false);
  const resolved = resolveDailyWindow(args);
  if (resolved.skip) {
    return { skipped: true, reason: resolved.reason, runDate: resolved.runDate };
  }
  const scan = await runActiveScan(args);
  if (scan.skipped) return scan;
  const history = await runHistoryCollect(args);
  if (history.skipped) return history;
  const matcher = loadProjectMatcher();
  const matchPayload = { groups: history.groupsWithMessages || [] };
  attachMatchedProjects(matchPayload, matcher);
  const teamRegistry = loadTeamRegistry();
  const teamLookup = buildTeamLookup(teamRegistry);
  const projectRegistry = readJson("config/project-registry.json");
  for (const group of matchPayload.groups || []) {
    for (const msg of group.messages || []) {
      attachTeamAttribution(msg, teamLookup, { projectRegistry });
    }
  }
  const coverageMessages = (matchPayload.groups || []).flatMap((g) => g.messages || []);
  const teamCoverage = summarizeTeamCoverage(coverageMessages);
  const messages = matchPayload.groups.flatMap((g) =>
    g.messages.map((m) => ({
      message_id: m.message_id,
      create_time: m.create_time,
      text: m.text,
      chat_id: m.chat_id,
      group_name: m.group_name,
      sender: m.sender,
      sender_user_id: m.sender_user_id ?? null,
      sender_name: m.sender_name ?? null,
      sender_team_scope: m.sender_team_scope ?? "unknown",
      sender_team_member_name: m.sender_team_member_name ?? null,
      mentioned_team_members: m.mentioned_team_members || [],
      mentioned_direct_team_members: m.mentioned_direct_team_members || [],
      mentioned_extended_team_members: m.mentioned_extended_team_members || [],
      has_team_mention: Boolean(m.has_team_mention),
      team_relevance_score: m.team_relevance_score ?? 0,
      team_relevance_audit: m.team_relevance_audit ?? null,
      mentions: m.mentions || [],
      matched_projects: m.matched_projects || [],
    })),
  );
  const groups = history.groups;
  const mentions = messages.flatMap((m) => m.mentions || []);
  const coverage = {
    active_groups_count: scan.active_groups_count,
    groups_collected: groups.length,
    messages_total: messages.length,
    messages_with_project_match: messages.filter((m) => m.matched_projects.length > 0).length,
    top_active_groups: history.coverage?.top_active_groups || [],
    ...teamCoverage,
  };
  const token_usage = {
    model_tokens: 0,
    api_calls: (scan.token_usage?.api_calls || 0) + (history.token_usage?.api_calls || 0),
    messages_read: history.token_usage?.messages_read || messages.length,
  };
  const out = { window: resolved.window, groups, messages, mentions, coverage, token_usage };
  const outPath = path.join(outputDirForDate(resolved.runDate), "feishu-source.json");
  writeJson(outPath, out);
  const llmInput = buildLlmInput(
    { messages, groups, coverage, window: resolved.window, runDate: resolved.runDate },
    projectRegistry,
  );
  const llmOutPath = path.join(outputDirForDate(resolved.runDate), "feishu-llm-input.json");
  writeJson(llmOutPath, llmInput);

  let analysisInputPath = null;
  if (compactFlag) {
    const compact = compactAnalysisInput(llmInput, {}, projectRegistry, coverage);
    analysisInputPath = path.join(outputDirForDate(resolved.runDate), "analysis-input.json");
    writeJson(analysisInputPath, compact);
  }

  return {
    ...out,
    output_path: outPath,
    llm_input_path: llmOutPath,
    analysis_input_path: analysisInputPath,
    llm_input_summary: llmInput.llm_input_summary,
    runDate: resolved.runDate,
  };
}

async function main() {
  const result = await runCollect();
  if (result.skipped) {
    console.log(JSON.stringify({ skipped: true, reason: result.reason, run_date: result.runDate }));
    process.exit(0);
  }
  console.log(
    JSON.stringify({
      ok: true,
      output_path: result.output_path,
      llm_input_path: result.llm_input_path,
      analysis_input_path: result.analysis_input_path,
      groups: result.groups.length,
      messages: result.messages.length,
    }),
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
