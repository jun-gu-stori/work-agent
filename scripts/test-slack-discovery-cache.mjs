import fs from "fs";
import os from "os";
import path from "path";
import { runSlackCollect, isForceDiscovery } from "./collectors/slack-collector.mjs";
import { resolveDailyWindow } from "./lib/daily-window.mjs";
import {
  buildSlackActiveCachePayload,
  writeSlackActiveCache,
  readSlackActiveCache,
} from "./lib/slack-discovery-cache.mjs";
import { getSlackConfig } from "./lib/slack-config.mjs";

function assert(c, m) {
  if (!c) throw new Error(m);
}

function parseListBody(init) {
  const raw = init && init.body != null ? init.body : "";
  return new URLSearchParams(String(raw));
}

function channelMatchesType(row, type) {
  if (type === "im") return row.is_im === true;
  if (type === "mpim") return row.is_mpim === true;
  if (type === "private_channel") return row.is_private === true && !row.is_im && !row.is_mpim;
  if (type === "public_channel") return !row.is_private && !row.is_im && !row.is_mpim;
  return true;
}

function makeFetchFn(options) {
  const listPages = options.listPages || [{ channelRows: options.channelRows || [], next: "" }];
  return async (url, init) => {
    const m = url.split("/").pop();
    if (m === "auth.test") return { ok: true, json: async () => ({ ok: true }) };
    if (m === "conversations.list") {
      const typesParam = parseListBody(init).get("types") || "";
      if (options.listTypesCalls) options.listTypesCalls.push(typesParam);

      const cur = parseListBody(init).get("cursor") || "";
      const idx = cur === "p2" ? 1 : 0;
      const page = listPages[idx] || { channelRows: [], next: "" };
      const types = parseListBody(init).get("types") || "";
      const typeList = types.split(",").filter(Boolean);
      const missingScopeByType = options.missingScopeByType || {};
      if (typeList.length === 1 && missingScopeByType[typeList[0]]) {
        const needed = missingScopeByType[typeList[0]];
        return {
          ok: true,
          json: async () => ({ ok: false, error: "missing_scope", needed }),
        };
      }
      let channelRows = page.channelRows;
      if (typeList.length) channelRows = channelRows.filter((row) => typeList.some((tp) => channelMatchesType(row, tp)));
      return {
        ok: true,
        json: async () => ({
          ok: true,
          channels: channelRows,
          response_metadata: page.next ? { next_cursor: page.next } : {},
        }),
      };
    }
    if (m === "conversations.history") {
      const body = parseListBody(init);
      const channelId = body.get("channel");
      const historyByChannel = options.historyByChannel || {};
      let messages = historyByChannel[channelId];
      if (messages === undefined) messages = [{ type: "message", user: "U1", text: "hi", ts: "1781110800.000001" }];
      const limitRaw = body.get("limit");
      if (limitRaw != null && limitRaw !== "") {
        const limit = Number.parseInt(String(limitRaw), 10);
        if (Number.isFinite(limit)) messages = messages.slice(0, limit);
      }
      return { ok: true, json: async () => ({ ok: true, messages, response_metadata: {} }) };
    }
    if (m === "users.info") {
      return { ok: true, json: async () => ({ ok: true, user: { id: "U1", profile: { real_name: "Alice" } } }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
}
function captureLog(run) {
  const origLog = console.log;
  const origWarn = console.warn;
  const logs = [];
  const warns = [];
  console.log = (...args) => { logs.push(args.join(" ")); };
  console.warn = (...args) => { warns.push(args.join(" ")); };
  return Promise.resolve(run()).then(
    (value) => ({ value, logs, warns }),
    (err) => {
      console.log = origLog;
      console.warn = origWarn;
      throw err;
    }
  ).finally(() => {
    console.log = origLog;
    console.warn = origWarn;
  });
}


const runDate = "2026-06-12";
const resolved = resolveDailyWindow({ "run-date": runDate });
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "slack-discovery-cache-"));
const cachePath = path.join(tmpDir, "slack-active-conversations.json");

process.env.SLACK_ENABLED = "true";
process.env.SLACK_CHANNELS = "auto";
process.env.SLACK_USER_TOKEN = "xoxp-test";
delete process.env.SLACK_BOT_TOKEN;
delete process.env.SLACK_AUTH_FILE;
delete process.env.SLACK_FORCE_DISCOVERY;
process.env.SLACK_AUTH_FILE = "auth/missing-for-slack-discovery-cache-test.json";
const slackConfig = getSlackConfig();

const dogRow = {
  id: "Cdog",
  name: "dogfooding-stori",
  is_private: false,
  is_member: true,
  latest: "1781150000.000000",
};
const dogHistory = {
  Cdog: [{ type: "message", user: "U1", text: "hi", ts: "1781110800.000001" }],
};

function cachePayload(active) {
  return buildSlackActiveCachePayload({
    runDate: resolved.runDate,
    window: resolved.window,
    tokenType: slackConfig.tokenType,
    tokenSource: slackConfig.tokenSource,
    active,
  });
}

function writeValidCache(active) {
  writeSlackActiveCache(resolved.runDate, cachePayload(active), { cachePath });
}

assert(isForceDiscovery({ "force-discovery": true }), "force-discovery arg");
assert(isForceDiscovery({}, { SLACK_FORCE_DISCOVERY: "true" }), "force-discovery env");
assert(!isForceDiscovery({}), "force-discovery default false");

fs.rmSync(cachePath, { force: true });
const dryListTypes = [];
await runSlackCollect({
  "run-date": runDate,
  "dry-run": true,
  _cachePath: cachePath,
  fetchFn: makeFetchFn({
    listTypesCalls: dryListTypes,
    listPages: [{ channelRows: [dogRow], next: "" }],
    historyByChannel: dogHistory,
  }),
});
assert(fs.existsSync(cachePath), "dry-run wrote cache file");
const dryCache = readSlackActiveCache(resolved.runDate, { cachePath });
assert(!dryCache.corrupt, "dry-run cache not corrupt");
assert(dryCache.run_date === resolved.runDate, "dry-run cache run_date");
assert(dryCache.window.start === resolved.window.start, "dry-run cache window start");
assert(dryCache.token_type === slackConfig.tokenType, "dry-run cache token_type");
assert(dryCache.token_source === slackConfig.tokenSource, "dry-run cache token_source");
assert(Array.isArray(dryCache.conversations) && dryCache.conversations.length === 1, "dry-run cache conversations");
assert(dryCache.conversations[0].id === "Cdog", "dry-run cache conversation id");

writeValidCache([
  {
    channel_id: "Cdog",
    channel_name: "#dogfooding-stori",
    name: "dogfooding-stori",
    conversation_type: "public_channel",
  },
]);
const cachedListTypes = [];
const cachedLogs = await captureLog(() =>
  runSlackCollect({
    "run-date": runDate,
    _cachePath: cachePath,
    fetchFn: makeFetchFn({
      listTypesCalls: cachedListTypes,
      listPages: [{ channelRows: [dogRow], next: "" }],
      historyByChannel: dogHistory,
    }),
  })
);
assert(cachedListTypes.length === 0, "cached formal collect skips conversations.list");
assert(
  cachedLogs.logs.some((l) => l === "Using cached Slack active conversations: 1"),
  "cached skip count log"
);
assert(
  cachedLogs.logs.some((l) => l === "Skip auto discovery / history probe"),
  "cached skip discovery log"
);
assert(cachedLogs.value.messages_found === 1, "cached formal collect finds messages");

writeValidCache([
  {
    channel_id: "Cdog",
    channel_name: "#dogfooding-stori",
    name: "dogfooding-stori",
    conversation_type: "public_channel",
  },
]);
const forcedListTypes = [];
await runSlackCollect({
  "run-date": runDate,
  "force-discovery": true,
  _cachePath: cachePath,
  fetchFn: makeFetchFn({
    listTypesCalls: forcedListTypes,
    listPages: [{ channelRows: [dogRow], next: "" }],
    historyByChannel: dogHistory,
  }),
});
assert(forcedListTypes.includes("public_channel"), "force-discovery public_channel");
assert(forcedListTypes.includes("private_channel"), "force-discovery private_channel");
assert(forcedListTypes.includes("im"), "force-discovery im");
assert(forcedListTypes.includes("mpim"), "force-discovery mpim");

fs.writeFileSync(cachePath, "{not-json", "utf8");
const corruptListTypes = [];
const corruptRun = await captureLog(() =>
  runSlackCollect({
    "run-date": runDate,
    _cachePath: cachePath,
    fetchFn: makeFetchFn({
      listTypesCalls: corruptListTypes,
      listPages: [{ channelRows: [dogRow], next: "" }],
      historyByChannel: dogHistory,
    }),
  })
);
assert(
  corruptRun.warns.some((w) => w.includes("slack_active_cache_corrupt")),
  "corrupt cache warning"
);
assert(corruptListTypes.includes("public_channel"), "corrupt cache fallback");

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log("test:slack-discovery-cache ok");
