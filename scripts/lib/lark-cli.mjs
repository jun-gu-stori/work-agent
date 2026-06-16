import { spawnSync } from "child_process";
import {
  isFeishuAuthExpiredMessage,
  createFeishuAuthExpiredError,
} from "./feishu-auth-errors.mjs";

const DEFAULT_BIN = "lark-cli";

export function runLarkCli(args, { bin = process.env.LARK_CLI_BIN || DEFAULT_BIN, cwd } = {}) {
  const result = spawnSync(bin, args, { cwd, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  if (result.error) throw new Error("Failed to spawn " + bin + ": " + result.error.message);
  if (result.status !== 0) {
    const stderr = (result.stderr || "").trim();
    const stdout = (result.stdout || "").trim();
    const errText = stderr || stdout || "";
    if (isFeishuAuthExpiredMessage(errText)) {
      const authErr = createFeishuAuthExpiredError(
        errText || "lark-cli exited " + result.status + ": Feishu auth failed",
      );
      authErr.stderr = stderr;
      authErr.stdout = stdout;
      throw authErr;
    }
    const err = new Error("lark-cli exited " + result.status + ": " + errText);
    err.stderr = stderr;
    err.stdout = stdout;
    throw err;
  }
  const out = (result.stdout || "").trim();
  if (!out) return null;
  try { return JSON.parse(out); } catch { return { raw: out }; }
}

export function extractMessagesFromPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.data?.messages)) return payload.data.messages;
  if (Array.isArray(payload.messages)) return payload.messages;
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.data?.items)) return payload.data.items;
  return [];
}

export function countMessagesFromPayload(payload) {
  return extractMessagesFromPayload(payload).length;
}

export function pickMessagePageToken(payload) {
  return payload?.page_token ?? payload?.pageToken ?? payload?.data?.page_token ?? null;
}

export function messageListHasMore(payload) {
  if (payload?.has_more === true || payload?.hasMore === true) return true;
  if (payload?.data?.has_more === true) return true;
  return Boolean(pickMessagePageToken(payload));
}

export function listChatMessages({ chatId, start, end, pageSize = 50, pageToken } = {}) {
  const args = ["im", "+chat-messages-list", "--chat-id", chatId, "--start", String(start), "--end", String(end), "--page-size", String(pageSize), "--format", "json"];
  if (pageToken) args.push("--page-token", pageToken);
  return runLarkCli(args);
}

function normalizeChatListPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.chats)) return payload.chats;
  if (payload.data && Array.isArray(payload.data.items)) return payload.data.items;
  if (payload.data && Array.isArray(payload.data.chats)) return payload.data.chats;
  return [];
}

function pickChatPageToken(payload) {
  return payload?.page_token || payload?.pageToken || payload?.data?.page_token || null;
}

function chatListHasMore(payload) {
  if (payload?.has_more || payload?.hasMore) return true;
  return Boolean(pickChatPageToken(payload));
}

export function listChats({ types = "group", pageSize = 50, pageToken } = {}) {
  const args = ["im", "+chat-list", "--format", "json", "--types", types, "--page-size", String(pageSize)];
  if (pageToken) args.push("--page-token", pageToken);
  return runLarkCli(args);
}

export function listAllChats({ types = "group", pageSize = 50 } = {}) {
  const all = [];
  let pageToken;
  let guard = 0;
  do {
    guard += 1;
    if (guard > 500) break;
    const payload = listChats({ types, pageSize, pageToken });
    all.push(...normalizeChatListPayload(payload));
    pageToken = pickChatPageToken(payload);
    if (!chatListHasMore(payload)) pageToken = null;
  } while (pageToken);
  return all;
}
