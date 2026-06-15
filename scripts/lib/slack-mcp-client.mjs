import { mockChannelHistory } from "./slack-mock-fixtures.mjs";

const MCP_URL = "https://mcp.slack.com/mcp";

function slackTsToIso(ts) {
  const sec = Number(String(ts).split(".")[0]);
  if (!Number.isFinite(sec)) return null;
  return new Date(sec * 1000).toISOString();
}

function extractToolText(payload) {
  if (payload == null) return "";
  if (typeof payload === "string") return payload;
  const content = payload?.result?.content;
  if (Array.isArray(content)) {
    const textPart = content.find((c) => c && c.type === "text" && typeof c.text === "string");
    if (textPart) return textPart.text;
    if (typeof content[0]?.text === "string") return content[0].text;
  }
  if (typeof payload?.text === "string") return payload.text;
  return JSON.stringify(payload);
}

function parseNextCursor(text) {
  const lines = String(text || "").split(String.fromCharCode(10));
  for (const line of lines) {
    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();
    if (lower.startsWith("next_cursor:")) {
      const val = trimmed.slice("next_cursor:".length).trim();
      if (val && val.toLowerCase() !== "null") return val;
    }
  }
  return null;
}

function normalizeParsedRow(row) {
  if (!row || typeof row !== "object") return null;
  const ts = row.ts ?? row.timestamp ?? null;
  if (!ts) return null;
  const user_id = row.user_id ?? row.user ?? null;
  const user_name = row.user_name ?? row.username ?? row.name ?? null;
  const text = row.text ?? row.message ?? "";
  const thread_ts = row.thread_ts ?? null;
  return {
    ts: String(ts),
    user_id: user_id ? String(user_id) : null,
    user_name: user_name ? String(user_name) : null,
    text: String(text),
    thread_ts: thread_ts ? String(thread_ts) : null,
    created_at_iso: slackTsToIso(ts),
  };
}

function parseBlock(block) {
  const lines = block.split(String.fromCharCode(10));
  let ts = null;
  let user_id = null;
  let user_name = null;
  let thread_ts = null;
  let inMessage = false;
  const messageLines = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith("Timestamp:") || t.startsWith("ts:")) {
      ts = t.split(":").slice(1).join(":").trim();
      continue;
    }
    if (t.startsWith("User:")) {
      const rest = t.slice("User:".length).trim();
      const open = rest.lastIndexOf("(");
      const close = rest.endsWith(")") ? rest.length - 1 : -1;
      if (open !== -1 && close > open) {
        user_name = rest.slice(0, open).trim();
        user_id = rest.slice(open + 1, close).trim();
      } else {
        user_name = rest;
      }
      continue;
    }
    if (t.startsWith("Thread:") || t.startsWith("thread_ts:")) {
      const val = t.split(":").slice(1).join(":").trim();
      thread_ts = val || null;
      continue;
    }
    if (t === "Message:" || t === "Text:") {
      inMessage = true;
      continue;
    }
    if (inMessage) {
      messageLines.push(line);
      continue;
    }
    if (t.startsWith("Message:") || t.startsWith("Text:")) {
      const inline = t.split(":").slice(1).join(":").trim();
      if (inline) messageLines.push(inline);
    }
  }

  const text = messageLines.join(String.fromCharCode(10)).trim();
  if (!ts) return null;
  return {
    ts: String(ts),
    user_id,
    user_name,
    text,
    thread_ts,
    created_at_iso: slackTsToIso(ts),
  };
}
export function parseReadChannelResponse(text) {
  const s = String(text || "").trim();
  if (!s) return [];
  const blocks = s.split("---").map((b) => b.trim()).filter(Boolean);
  const out = [];
  for (const block of blocks) {
    const msg = parseBlock(block);
    if (msg) out.push(msg);
  }
  if (out.length) return out;
  const single = parseBlock(s);
  return single ? [single] : [];
}
function throwSlackMcpNotConfigured() {
  const err = new Error("slack_mcp_not_configured");
  err.code = "slack_mcp_not_configured";
  err.hint = "Use --mock or set SLACK_MCP_ACCESS_TOKEN";
  throw err;
}

export async function defaultCallTool(name, params) {
  const token = process.env.SLACK_MCP_ACCESS_TOKEN;
  if (!token) throwSlackMcpNotConfigured();
  const body = { jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name, arguments: params } };
  const res = await fetch(MCP_URL, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const raw = await res.text();
  let payload;
  try { payload = JSON.parse(raw); } catch (_err) { payload = raw; }
  if (!res.ok) { const err = new Error("slack_mcp_http_error"); err.status = res.status; err.payload = payload; throw err; }
  if (payload && payload.error) { const err = new Error(String(payload.error.message || "slack_mcp_error")); err.paymoad = payload.error; throw err; }
  return payload;
}

export function createSlackMcpClient({ mock = false, callTool = defaultCallTool } = {}) {
  async function fetchChannelHistory({ channelId, oldest, latest, maxMessages = 500 }) {
    if (!channelId) throw new Error("channelId required");
    const cap = maxMessages == null ? 500 : Number(maxMessages);
    const all = [];
    let cursor = null;
    let guard = 0;
    while (all.length < cap && guard < 50) {
      guard += 1;
      let pageMessages = [];
      let next_cursor = null;
      if (mock) {
        const page = mockChannelHistory({
          channelId,
          oldest,
          latest,
          maxMessages: Math.min(100, cap - all.length),
          cursor,
        });
        pageMessages = page.messages || [];
        next_cursor = page.next_cursor || null;
      } else {
        const params = {
          channel_id: channelId,
          oldest,
          latest,
          limit: 100,
        };
        if (cursor) params.cursor = cursor;
        const payload = await callTool("slack_read_channel", params);
        const text = extractToolText(payload);
        pageMessages = parseReadChannelResponse(text);
        next_cursor = parseNextCursor(text);
      }
      for (const m of pageMessages) {
        all.push(m);
        if (all.length >= cap) break;
      }
      if (!next_cursor || pageMessages.length === 0) break;
      cursor = next_cursor;
    }
    return all.slice(0, cap);
  }
  return { fetchChannelHistory, callTool };
}
