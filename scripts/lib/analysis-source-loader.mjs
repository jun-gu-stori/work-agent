import path from "path";
import fs from "fs";
import { readJson, outputDirForDate } from "./paths.mjs";

export function toInternalMessage(msg) {
  const mentioned = msg.mentioned_team_members || [];
  return {
    ...msg,
    message_id: msg.message_id,
    text: msg.text ?? "",
    chat_id: msg.chat_id ?? msg.channel_id ?? null,
    group_name: msg.group_name ?? msg.channel_name ?? null,
    create_time: msg.create_time ?? msg.created_at ?? null,
    source: msg.source ?? "feishu",
    sender_user_id: msg.sender_user_id ?? null,
    sender_name: msg.sender_name ?? null,
    sender_team_scope: msg.sender_team_scope ?? "unknown",
    mentioned_team_members: mentioned,
    has_team_mention: Boolean(
      msg.has_team_mention ?? mentioned.length > 0,
    ),
    matched_projects: msg.matched_projects || [],
    team_relevance_score: msg.team_relevance_score ?? 0,
  };
}

export function buildAnalysisCoverage(loaded) {
  const { kind, data } = loaded;
  if (kind === "feishu_fallback") {
    return data.coverage || {};
  }
  const feishuCov = data.sources?.feishu?.coverage || {};
  const slackMeta = data.sources?.slack || {};
  const mergedCov = data.coverage || {};
  return {
    ...feishuCov,
    ...mergedCov,
    sources: data.sources,
    slack_coverage: slackMeta.coverage || {},
    slack_messages_count: slackMeta.messages_count ?? 0,
    feishu_messages_count: data.sources?.feishu?.messages_count ?? 0,
  };
}

export function loadAnalysisSource(runDate) {
  const dir = outputDirForDate(runDate);
  const mergedPath = path.join(dir, "merged-source.json");
  const feishuPath = path.join(dir, "feishu-source.json");
  const warnings = [];

  if (fs.existsSync(mergedPath)) {
    const data = readJson(mergedPath);
    return {
      kind: "merged",
      data,
      warnings,
      messages: (data.messages || []).map(toInternalMessage),
      window: data.window,
      runDate: data.run_date || runDate,
      groups: [],
    };
  }

  if (fs.existsSync(feishuPath)) {
    warnings.push("merged_source_missing_use_feishu_fallback");
    const data = readJson(feishuPath);
    const messages = (data.messages || []).map((m) => toInternalMessage({ ...m, source: "feishu" }));
    return {
      kind: "feishu_fallback",
      data,
      warnings,
      messages,
      window: data.window,
      runDate,
      groups: data.groups || [],
    };
  }

  const err = new Error("analysis_source_missing");
  err.code = "analysis_source_missing";
  throw err;
}
