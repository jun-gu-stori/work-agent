import fs from "fs";
import path from "path";
import { outputDirForDate, ensureDir } from "./paths.mjs";

export function slackActiveCachePath(runDate, options = {}) {
  if (options.cachePath) return options.cachePath;
  return path.join(outputDirForDate(runDate), "state", "slack-active-conversations.json");
}

export function activeEntriesToCacheRows(active) {
  return (active || []).map((entry) => ({
    id: entry.channel_id,
    name: entry.channel_name || entry.name,
    conversation_type: entry.conversation_type,
  }));
}

export function cacheRowsToActiveEntries(rows) {
  return (rows || []).map((row) => ({
    channel_id: row.id,
    channel_name: row.name,
    name: row.name,
    conversation_type: row.conversation_type,
  }));
}

export function buildSlackActiveCachePayload({ runDate, window, tokenType, tokenSource, active }) {
  return {
    run_date: runDate,
    window: { start: window.start, end: window.end },
    token_type: tokenType,
    token_source: tokenSource,
    conversations: activeEntriesToCacheRows(active),
  };
}

export function cacheMatchesContext(cache, context) {
  if (!cache || typeof cache !== "object") return false;
  if (cache.run_date !== context.runDate) return false;
  if (cache.token_type !== context.tokenType) return false;
  if (cache.token_source !== context.tokenSource) return false;
  const w = cache.window;
  if (!w || typeof w !== "object") return false;
  if (w.start !== context.window.start || w.end !== context.window.end) return false;
  if (!Array.isArray(cache.conversations)) return false;
  return true;
}

function isValidConversationRow(row) {
  return (
    row &&
    typeof row === "object" &&
    typeof row.id === "string" &&
    row.id.length > 0 &&
    typeof row.name === "string" &&
    typeof row.conversation_type === "string" &&
    row.conversation_type.length > 0
  );
}

export function readSlackActiveCache(runDate, options = {}) {
  const fsMod = options.fs || fs;
  const filePath = slackActiveCachePath(runDate, options);
  if (!fsMod.existsSync(filePath)) return null;
  let text;
  try {
    text = fsMod.readFileSync(filePath, "utf8");
  } catch {
    return { corrupt: true };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { corrupt: true };
  }
  if (!parsed || typeof parsed !== "object") return { corrupt: true };
  if (!Array.isArray(parsed.conversations)) return { corrupt: true };
  for (const row of parsed.conversations) {
    if (!isValidConversationRow(row)) return { corrupt: true };
  }
  return parsed;
}

export function writeSlackActiveCache(runDate, payload, options = {}) {
  const fsMod = options.fs || fs;
  const filePath = slackActiveCachePath(runDate, options);
  ensureDir(path.dirname(filePath));
  fsMod.writeFileSync(filePath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return filePath;
}

export function tryLoadSlackActiveCache(context, options = {}) {
  const readResult = readSlackActiveCache(context.runDate, options);
  if (readResult == null) {
    return { loaded: false, active: [], reason: "missing" };
  }
  if (readResult.corrupt) {
    return { loaded: false, active: [], reason: "corrupt" };
  }
  if (!cacheMatchesContext(readResult, context)) {
    return { loaded: false, active: [], reason: "mismatch" };
  }
  return {
    loaded: true,
    active: cacheRowsToActiveEntries(readResult.conversations),
    reason: null,
  };
}
