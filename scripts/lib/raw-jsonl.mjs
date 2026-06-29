import fs from "fs";
import path from "path";
import { ensureDir } from "./paths.mjs";
import { feishuCreateTimeToIso } from "./source-merger.mjs";

export function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, "utf8");
  const out = [];
  for (const line of text.split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    out.push(JSON.parse(trimmed));
  }
  return out;
}

export function writeJsonl(filePath, records) {
  ensureDir(path.dirname(filePath));
  const nl = String.fromCharCode(10);
  const lines = (records || []).map((r) => JSON.stringify(r));
  fs.writeFileSync(filePath, lines.join(nl) + (lines.length ? nl : ""), "utf8");
  return filePath;
}

export function exportFeishuJsonlFromSource(feishuSource) {
  const messages = feishuSource?.messages || [];
  return messages.map((msg) => ({
    source: "feishu",
    source_type: "chat",
    message_id: msg.message_id,
    channel_id: msg.chat_id ?? null,
    channel_name: msg.group_name ?? null,
    timestamp: feishuCreateTimeToIso(msg.create_time),
    text: msg.text ?? "",
    thread_id: null,
    sender_id: msg.sender_user_id ?? msg.sender?.id ?? null,
    sender_name: msg.sender_name ?? msg.sender?.name ?? null,
    raw: msg,
  }));
}

export function buildFeishuSourceFromJsonl(records, feishuMeta) {
  const meta = feishuMeta || {};
  const messages = (records || []).filter((r) => r.source === "feishu").map((r) => ({
    message_id: r.message_id,
    create_time: r.timestamp,
    text: r.text ?? "",
    chat_id: r.channel_id ?? null,
    group_name: r.channel_name ?? null,
    sender_user_id: r.sender_id ?? null,
    sender_name: r.sender_name ?? null,
    matched_projects: r.raw?.matched_projects || [],
    sender_team_scope: r.raw?.sender_team_scope ?? "unknown",
    mentioned_team_members: r.raw?.mentioned_team_members || [],
    team_relevance_score: r.raw?.team_relevance_score ?? 0,
  }));
  return {
    runDate: meta.runDate ?? null,
    window: meta.window || {},
    groups: meta.groups || [],
    messages,
    coverage: meta.coverage || {},
  };
}

export function buildSlackSourceFromJsonl(records, slackMeta) {
  const meta = slackMeta || {};
  const messages = (records || []).filter((r) => r.source === "slack").map((r) => ({
    source: "slack",
    channel_id: r.channel_id ?? null,
    channel_name: r.channel_name ?? null,
    message_id: r.message_id,
    created_at: r.timestamp ?? null,
    sender_user_id: r.sender_id ?? null,
    sender_name: r.sender_name ?? null,
    text: r.text ?? "",
    thread_ts: r.thread_id ?? null,
    matched_projects: r.matched_projects || r.raw?.matched_projects || [],
    sender_team_scope: r.sender_team_scope ?? r.raw?.sender_team_scope ?? "unknown",
    mentioned_team_members: r.mentioned_team_members || r.raw?.mentioned_team_members || [],
    team_relevance_score: r.team_relevance_score ?? r.raw?.team_relevance_score ?? 0,
  }));
  return {
    runDate: meta.runDate ?? null,
    window: meta.window || {},
    channels: meta.channels || [],
    messages,
    coverage: meta.coverage || {},
  };
}
