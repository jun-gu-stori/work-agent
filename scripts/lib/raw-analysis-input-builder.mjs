import path from "path";
import fs from "fs";
import {
  readJson,
  writeJson,
  outputDirForDate,
} from "./paths.mjs";
import { resolveDailyWindow } from "./daily-window.mjs";
import { parseArgs, getString } from "./parse-args.mjs";

export const RAW_ANALYSIS_MESSAGE_FIELDS = [
  "source",
  "message_id",
  "channel_id",
  "channel_name",
  "sender_user_id",
  "sender_name",
  "created_at",
  "timestamp",
  "thread_ts",
  "matched_projects",
  "sender_team_scope",
  "mentioned_team_members",
  "team_relevance_score",
  "text",
];

export const RAW_ANALYSIS_OUTPUT_FILENAME = "analysis-input-raw-data.json";

export function pickRawAnalysisMessage(msg) {
  const mentioned = msg.mentioned_team_members || [];
  const created_at = msg.created_at ?? msg.create_time ?? null;
  const timestamp = msg.timestamp ?? created_at ?? null;
  const picked = {
    source: msg.source ?? null,
    message_id: msg.message_id ?? null,
    channel_id: msg.channel_id ?? msg.chat_id ?? null,
    channel_name: msg.channel_name ?? msg.group_name ?? null,
    sender_user_id: msg.sender_user_id ?? null,
    sender_name: msg.sender_name ?? null,
    created_at,
    timestamp,
    thread_ts: msg.thread_ts ?? null,
    matched_projects: msg.matched_projects || [],
    sender_team_scope: msg.sender_team_scope ?? "unknown",
    mentioned_team_members: mentioned,
    team_relevance_score: msg.team_relevance_score ?? 0,
    text: msg.text ?? "",
  };
  return picked;
}

export function buildRawAnalysisCoverage(mergedData) {
  const cov = mergedData?.coverage || {};
  return {
    sources_present: cov.sources_present || [],
    total_messages: cov.total_messages ?? (mergedData?.messages || []).length,
    messages_by_source: cov.messages_by_source || {},
  };
}

export function buildRawAnalysisInput({
  runDate,
  mergedData,
  sourceFile,
  generatedAt,
}) {
  const messages = (mergedData?.messages || []).map(pickRawAnalysisMessage);
  return {
    run_date: mergedData?.run_date || runDate,
    window: mergedData?.window || {},
    coverage: buildRawAnalysisCoverage(mergedData),
    messages,
    audit: {
      source_file: sourceFile,
      messages_count: messages.length,
      generated_at: generatedAt,
    },
  };
}

export function writeRawAnalysisInputFromMerged(runDate, mergedData, options = {}) {
  const dir = outputDirForDate(runDate);
  const sourceFile =
    options.sourceFile ?? path.join(dir, "merged-source.json");
  const generatedAt =
    options.generatedAt ?? new Date().toISOString();
  const payload = buildRawAnalysisInput({
    runDate,
    mergedData,
    sourceFile,
    generatedAt,
  });
  const outPath = path.join(dir, RAW_ANALYSIS_OUTPUT_FILENAME);
  writeJson(outPath, payload);
  return {
    output_path: outPath,
    messages_count: payload.messages.length,
  };
}

export function runBuildRawAnalysisInput(args = parseArgs()) {
  let runDate = getString(args, "run-date");
  if (!runDate) {
    const resolved = resolveDailyWindow(args);
    runDate = resolved.runDate;
  }
  const dir = outputDirForDate(runDate);
  const mergedPath = path.join(dir, "merged-source.json");
  if (!fs.existsSync(mergedPath)) {
    const err = new Error("merged_source_missing");
    err.code = "merged_source_missing";
    throw err;
  }
  const mergedData = readJson(mergedPath);
  const rawResult = writeRawAnalysisInputFromMerged(runDate, mergedData, {
    sourceFile: mergedPath,
  });
  return {
    runDate,
    output_path: rawResult.output_path,
    messages_count: rawResult.messages_count,
    source_file: mergedPath,
  };
}
