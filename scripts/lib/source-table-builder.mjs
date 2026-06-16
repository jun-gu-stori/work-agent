import path from "path";
import fs from "fs";
import { readJson, outputDirForDate } from "./paths.mjs";
import { toInternalMessage } from "./analysis-source-loader.mjs";

function channelKey(msg) {
  const source = msg.source ?? "feishu";
  const channelId = msg.chat_id ?? msg.channel_id ?? "";
  const channelName = msg.group_name ?? msg.channel_name ?? (channelId || "(unknown)");
  return { source, channelId, channelName, key: `${source}\u0000${channelId}\u0000${channelName}` };
}

function isTeamRelevant(msg) {
  if (msg.has_team_mention) return true;
  const score = msg.team_relevance_score;
  if (typeof score === "number" && score > 0) return true;
  const mentioned = msg.mentioned_team_members;
  return Array.isArray(mentioned) && mentioned.length > 0;
}

function isProjectMatched(msg) {
  const projects = msg.matched_projects;
  return Array.isArray(projects) && projects.length > 0;
}

export function loadSourceMessagesForTable(runDate) {
  const dir = outputDirForDate(runDate);
  const mergedPath = path.join(dir, "merged-source.json");
  const feishuPath = path.join(dir, "feishu-source.json");
  const warnings = [];
  let groups = [];
  if (fs.existsSync(feishuPath)) {
    try {
      const feishuData = readJson(feishuPath);
      groups = feishuData.groups || [];
    } catch {
      warnings.push("feishu_groups_load_failed");
    }
  }
  if (fs.existsSync(mergedPath)) {
    const data = readJson(mergedPath);
    return {
      kind: "merged",
      warnings,
      messages: (data.messages || []).map(toInternalMessage),
      groups,
      runDate: data.run_date || runDate,
    };
  }
  if (fs.existsSync(feishuPath)) {
    warnings.push("merged_source_missing_use_feishu_fallback");
    const data = readJson(feishuPath);
    return {
      kind: "feishu_fallback",
      warnings,
      messages: (data.messages || []).map((m) => toInternalMessage({ ...m, source: "feishu" })),
      groups: data.groups || groups,
      runDate,
    };
  }
  const err = new Error("analysis_source_missing");
  err.code = "analysis_source_missing";
  throw err;
}

export function buildSourceTable({ messages, groups }) {
  const groupByChatId = new Map();
  for (const group of groups || []) {
    const chatId = group.chat_id || group.channel_id;
    if (chatId) groupByChatId.set(chatId, group);
  }
  const buckets = new Map();
  for (const msg of messages || []) {
    const { source, channelId, channelName, key } = channelKey(msg);
    let row = buckets.get(key);
    if (!row) {
      const meta = channelId ? groupByChatId.get(channelId) : undefined;
      row = {
        source,
        channel: channelName,
        channel_id: channelId || null,
        project: meta?.project ?? null,
        priority: meta?.priority ?? null,
        messages: 0,
        team_relevant_messages: 0,
        matched_project_messages: 0,
      };
      buckets.set(key, row);
    }
    row.messages += 1;
    if (isTeamRelevant(msg)) row.team_relevant_messages += 1;
    if (isProjectMatched(msg)) row.matched_project_messages += 1;
  }
  const rows = [...buckets.values()].sort(function (a, b) {
    if (b.messages !== a.messages) return b.messages - a.messages;
    const src = String(a.source).localeCompare(String(b.source));
    if (src !== 0) return src;
    return String(a.channel).localeCompare(String(b.channel), "zh-CN");
  });
  const agg = {
    messages: rows.reduce(function (n, r) { return n + r.messages; }, 0),
    channels: rows.length,
    team_relevant_messages: rows.reduce(function (n, r) { return n + r.team_relevant_messages; }, 0),
    matched_project_messages: rows.reduce(function (n, r) { return n + r.matched_project_messages; }, 0),
  };
  return { rows, totals: agg };
}
function escapeMdCell(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

export function renderSourceTableMd(sourceTable) {
  const lines = [];
  lines.push("## 10. " + String.fromCharCode(0x4fe1,0x606f,0x6765,0x6e90));
  lines.push("");
  const stats = sourceTable?.totals || {};
  lines.push(String.fromCharCode(0x5408,0x8ba1,0xff1a) + String(stats.messages || 0) + String.fromCharCode(0x6761,0x6d88,0x606f,0xff0c) + String(stats.channels || 0) + String.fromCharCode(0x4e2a,0x6765,0x6e90,0x9891,0x9053,0x2f,0x7fa4,0x3002));
  lines.push("");
  lines.push("| " + String.fromCharCode(0x6765,0x6e90) + " | " + String.fromCharCode(0x9891,0x9053,0x2f,0x7fa4) + " | " + String.fromCharCode(0x6d88,0x606f,0x6570) + " | " + String.fromCharCode(0x56e2,0x961f,0x76f8,0x5173) + " | " + String.fromCharCode(0x9879,0x76ee,0x5339,0x914d) + " | " + String.fromCharCode(0x9879,0x76ee) + " | " + String.fromCharCode(0x4f18,0x5148,0x7ea7) + " |");
  lines.push("| --- | --- | ---: | ---: | ---: | --- | --- |");
  for (const row of sourceTable?.rows || []) {
    lines.push(
      "| " +
        [
          escapeMdCell(row.source),
          escapeMdCell(row.channel),
          row.messages,
          row.team_relevant_messages,
          row.matched_project_messages,
          escapeMdCell(row.project || ""),
          escapeMdCell(row.priority || ""),
        ].join(" | ") +
        " |",
    );
  }
  if (!(sourceTable?.rows || []).length) {
    lines.push("| " + String.fromCharCode(0x2014) + " | " + String.fromCharCode(0x65e0) + " | 0 | 0 | 0 | " + String.fromCharCode(0x2014) + " | " + String.fromCharCode(0x2014) + " |");
  }
  return lines.join("\n").trim();
}

export function appendSourceTableToMarkdown(md, sourceTable) {
  const base = String(md || "").trimEnd();
  const block = renderSourceTableMd(sourceTable);
  if (!base) return block + "\n";
  return base + "\n\n" + block + "\n";
}

