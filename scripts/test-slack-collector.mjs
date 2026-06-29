import { runSlackCollect, resolveChannelMap, describeSlackCollectMode, formatChannelCollectLabel, printSlackCollectSummary } from "./collectors/slack-collector.mjs";
import { createSlackClient } from "./lib/slack-client.mjs";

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
    if (m === "conversations.replies") {
      const body = parseListBody(init);
      const channelId = body.get("channel");
      const threadTs = body.get("ts");
      const key = channelId + "|" + threadTs;
      const repliesByThread = options.repliesByThread || {};
      const messages = repliesByThread[key] ?? [];
      return { ok: true, json: async () => ({ ok: true, messages, response_metadata: {} }) };
    }
    if (m === "users.info") {
      return { ok: true, json: async () => ({ ok: true, user: { id: "U1", profile: { real_name: "Alice" } } }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };
}
function captureWarn(run) {
  const orig = console.warn;
  const warns = [];
  console.warn = (...args) => { warns.push(args.join(" ")); };
  return Promise.resolve(run()).then(
    (value) => ({ value, warns }),
    (err) => { console.warn = orig; throw err; }
  ).finally(() => { console.warn = orig; });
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

const {
  groupConversationsByType,
  findDuplicateConversationIds,
  printDiscoveryListDebug,
} = await import("./collectors/slack-collector.mjs");

const grouped = groupConversationsByType([
  { id: "C1", name: "a", is_private: false },
  { id: "G1", name: "p", is_private: true },
  { id: "D1", is_im: true, user: "U9" },
  { id: "M1", is_mpim: true, name: "mp" },
]);
assert(grouped.public_channel.length === 1, "group public");
assert(grouped.private_channel.length === 1, "group private");
assert(grouped.im.length === 1, "group im");
assert(grouped.mpim.length === 1, "group mpim");
assert(findDuplicateConversationIds([{ id: "C1" }, { id: "C1" }, { id: "C2" }]).join(",") === "C1", "dup ids");
const debugOut = captureLog(() => {
  printDiscoveryListDebug([
    { id: "Cdog", name: "dogfooding-stori", is_private: false },
    { id: "Cdog", name: "dogfooding-stori", is_private: false },
    { id: "D1", is_im: true, user: "U1" },
  ]);
});
const debugCaptured = await debugOut;
assert(debugCaptured.logs.some((l) => l === "public_channel: 2"), "debug count public");
assert(debugCaptured.logs.some((l) => l.includes("Cdog") && l.includes("dogfooding-stori")), "debug line");
assert(
  !debugCaptured.logs.some((l) => l.includes("page=") && l.includes("count=")),
  "debug summary no page replay"
);
assert(debugCaptured.logs.some((l) => l === "total unique conversations=2"), "debug unique");
assert(debugCaptured.warns.length === 0, "debug summary no duplicate warns");

process.env.SLACK_ENABLED = "true";
process.env.SLACK_CHANNELS = "general";
process.env.SLACK_USER_TOKEN = "xoxp-test";
delete process.env.SLACK_BOT_TOKEN;
delete process.env.SLACK_AUTH_FILE;

const logs = [];
const origLog = console.log;
console.log = (...args) => { logs.push(args.join(" ")); };

const userResult = await runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    channelRows: [{ id: "C1", name: "general", is_member: false, is_private: false }],
  }),
});
console.log = origLog;
assert(userResult && userResult.dry_run, "user dry run");
assert(userResult.messages_found === 1, "user collects when not member");
assert(userResult.channels_resolved === 1, "user resolved count");
process.env.SLACK_CHANNELS = "a,b";
const partialMissing = await captureWarn(() => runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    channelRows: [{ id: "Ca", name: "a", is_member: true, is_private: false }],
  }),
}));
assert(partialMissing.value.messages_found === 1, "partial missing collects a");
assert(partialMissing.value.missing_channels.join(",") === "b", "missing b");
assert(partialMissing.warns.some((w) => w.includes("b")), "missing warning");
process.env.SLACK_CHANNELS = "x,y";
const allMissing = await captureWarn(() => runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({ channelRows: [] }),
}));
assert(allMissing.value.messages_found === 0, "all missing zero messages");
assert(allMissing.warns.some((w) => w.includes("slack_no_active_conversations")), "all missing warn");
process.env.SLACK_AUTH_FILE = "auth/missing-for-slack-collector-test.json";
delete process.env.SLACK_USER_TOKEN;
process.env.SLACK_BOT_TOKEN = "xoxb-test";
process.env.SLACK_CHANNELS = "a,b";
const botPartial = await captureWarn(() => runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    channelRows: [
      { id: "Ca", name: "a", is_member: true, is_private: false },
      { id: "Cb", name: "b", is_member: false, is_private: false },
    ],
  }),
}));
assert(botPartial.value.messages_found === 1, "bot partial collects a");
assert(botPartial.value.skipped_channels.join(",") === "b", "skipped b");
assert(botPartial.warns.some((w) => w.includes("b") && w.includes("worklogai")), "bot skip warning");
process.env.SLACK_CHANNELS = "only";
const botAllSkipped = await captureWarn(() => runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    channelRows: [{ id: "Co", name: "only", is_member: false, is_private: false }],
  }),
}));
assert(botAllSkipped.value.messages_found === 0, "bot all skipped zero");
assert(botAllSkipped.warns.some((w) => w.includes("slack_no_active_conversations")), "bot all skipped warn");
process.env.SLACK_USER_TOKEN = "xoxp-test";
delete process.env.SLACK_BOT_TOKEN;
delete process.env.SLACK_AUTH_FILE;
process.env.SLACK_CHANNELS = "paginated-ch";
const pageResult = await runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    listPages: [
      { channelRows: [{ id: "C0", name: "filler", is_member: true, is_private: false }], next: "p2" },
      { channelRows: [{ id: "C2", name: "paginated-ch", is_member: true, is_private: true }], next: "" },
    ],
  }),
});
assert(pageResult && pageResult.dry_run, "pagination dry run");
assert(pageResult.messages_found === 1, "pagination found channel");
const pagingFetch = makeFetchFn({
  listPages: [
    { channelRows: [{ id: "C1", name: "one", is_member: true, is_private: false }], next: "p2" },
    { channelRows: [{ id: "C2", name: "two", is_member: false, is_private: true }], next: "" },
  ],
});
const pagingClient = createSlackClient({ token: "x", fetchFn: pagingFetch });
const listed = await pagingClient.listChannels();
assert(listed.length === 2, "client list pagination");
assert(listed[1].name === "two" && listed[1].is_private === true, "client list fields");
Reflect.set(process.env, "SLACK_CHANNELS", "auto");
Reflect.set(process.env, "SLACK_USER_TOKEN", "xoxp-test");
const autoResult = await runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    listPages: [{ channelRows: [{ id: "Cdog", name: "dogfooding-stori", is_private: false, is_member: true, latest: "1781150000.000000" }], next: "" }],
    historyByChannel: { Cdog: [{ type: "message", user: "U1", text: "hi", ts: "1781110800.000001" }] },
  }),
});
assert(autoResult.channels_resolved === 1, "auto discovers active channel");
assert(autoResult.messages_found === 1, "auto discovers messages");
Reflect.set(process.env, "SLACK_CHANNELS", "auto,dogfooding-stori");
const dedupeResult = await runSlackCollect({ "run-date": "2026-06-12", "dry-run": true, fetchFn: makeFetchFn({ listPages: [{ channelRows: [{ id: "Cdog", name: "dogfooding-stori", is_private: false, is_member: true, latest: "1781150000.000000" }], next: "" }], historyByChannel: { Cdog: [{ type: "message", user: "U1", text: "hi", ts: "1781110800.000001" }] } }) });
assert(dedupeResult.channels_resolved === 1, "auto manual dedupe");
Reflect.set(process.env, "SLACK_CHANNELS", "auto");
const { discoverActiveConversations } = await import("./collectors/slack-collector.mjs");
const { windowToUnixSeconds } = await import("./lib/daily-window.mjs");
const imFetch = makeFetchFn({ listPages: [{ channelRows: [{ id: "D1", is_im: true, user: "U1", latest: "1781150000.000000" }], next: "" }], historyByChannel: { D1: [{ type: "message", user: "U1", text: "hi", ts: "1781110800.000001" }] } });
const imClient = createSlackClient({ token: "xoxp-test", fetchFn: imFetch });
const imRange = windowToUnixSeconds({ start: "2026-06-11T00:00:00+08:00", end: "2026-06-12T00:00:00+08:00" });
const imDisc = await discoverActiveConversations(imClient, "user_token", imRange, {
  policy: {
    include: { channels: [], dm_users: ["U1"], mpim: [] },
    exclude: { channels: [], dm_users: [], mpim: [] },
  },
});
assert(imDisc.active.length === 1, "IM active one");
assert(imDisc.active[0].channel_name === "DM:Alice", "IM named DM:Alice");
{
  const { selectHistoryProbeTargets } = await import("./collectors/slack-collector.mjs");
  const { normalizePolicy } = await import("./lib/slack-conversation-policy.mjs");
  const policy = normalizePolicy({
    exclude: { channels: [], dm_users: [], mpim: [] },
    include: { channels: [], dm_users: [], mpim: [] },
  });
  const mix = [
    { id: "C1", name: "pub", is_private: false, is_im: false, is_mpim: false, is_member: true },
    { id: "D2", user: "U2", is_im: true, is_mpim: false },
    { id: "G1", name: "mpdm-test", is_im: false, is_mpim: true },
  ];
  const sel = selectHistoryProbeTargets(mix, "user_token", policy);
  assert(sel.targets.length === 1 && sel.targets[0].id === "C1", "only channel kept for history probe");
  assert(sel.afterPolicyByType.im === 0 && sel.afterPolicyByType.mpim === 0, "im and mpim zero in probe targets");
  assert(sel.excludedByPolicy.im === 1 && sel.excludedByPolicy.mpim === 1, "type default deny counts");
  const includePolicy = normalizePolicy({
    exclude: { channels: [], dm_users: [], mpim: [] },
    include: { channels: [], dm_users: ["U2"], mpim: ["mpdm-test"] },
  });
  const selInclude = selectHistoryProbeTargets(mix, "user_token", includePolicy);
  assert(selInclude.targets.length === 3, "include allows im and mpim history probe");
  assert(selInclude.afterPolicyByType.im === 1 && selInclude.afterPolicyByType.mpim === 1, "included im and mpim in targets");
}

const filterImports = await import("./collectors/slack-collector.mjs");
const applyDiscoveryMembershipFilter = filterImports.applyDiscoveryMembershipFilter;
const previewConversationLabel = filterImports.previewConversationLabel;
const imRangeFilter = windowToUnixSeconds({ start: "2026-06-11T00:00:00+08:00", end: "2026-06-12T00:00:00+08:00" });
var nonMemberHistoryCalls=0;
const nonMemberBase=makeFetchFn({ listPages: [{ channelRows: [{ id: "Cpub", name: "pub", is_private: false, is_member: false, latest: "1781150000.000000" }], next: "" }] });
const nonMemberFetch=async (url, init)=>{ const m=url.split("/").pop(); if(m==="conversations.history") nonMemberHistoryCalls++; return nonMemberBase(url, init); };
const nonMemberClient=createSlackClient({ token: "xoxp-test", fetchFn: nonMemberFetch });
const nonMemberDisc=await discoverActiveConversations(nonMemberClient, "user_token", imRangeFilter, {});
assert(nonMemberDisc.active.length==0, "public non-member not active");
assert(nonMemberHistoryCalls==0, "public non-member no history");

const noMetaFetch = makeFetchFn({
  listPages: [{ channelRows: [{ id: "Cnometa", name: "no-meta", is_private: false, is_member: true }], next: "" }],
  historyByChannel: {
    Cnometa: [{ type: "message", user: "U1", text: "hi", ts: "1781110800.000001" }],
  },
});
const noMetaClient = createSlackClient({ token: "xoxp-test", fetchFn: noMetaFetch });
const noMetaDisc = await discoverActiveConversations(noMetaClient, "user_token", imRangeFilter, {});
assert(noMetaDisc.active.length === 1, "no metadata fields but history probe active");
assert(noMetaDisc.active[0].channel_id === "Cnometa", "no metadata active id");
assert(noMetaDisc.active[0].message_count === 1, "no metadata probe message_count");

const emptyHistFetch = makeFetchFn({
  listPages: [{ channelRows: [{ id: "Cempty", name: "empty", is_private: false, is_member: true }], next: "" }],
  historyByChannel: { Cempty: [] },
});
const emptyHistClient = createSlackClient({ token: "xoxp-test", fetchFn: emptyHistFetch });
const emptyHistDisc = await discoverActiveConversations(emptyHistClient, "user_token", imRangeFilter, {});
assert(emptyHistDisc.active.length === 0, "empty history not active");

assert(previewConversationLabel({ id: "C1", name: "chan", is_private: false })=="#chan", "preview label channel");
const memberFilter=applyDiscoveryMembershipFilter([{ id: "Cp", is_private: false, is_member: false }], "user_token");
assert(memberFilter.kept.length==0 && memberFilter.skippedNonMemberPublic==1, "membership filter public");

const scopeFetch = makeFetchFn({
  missingScopeByType: { im: "im:read", mpim: "mpim:read" },
  listPages: [{
    channelRows: [{ id: "Cdog", name: "dogfooding-stori", is_private: false, is_member: true, latest: "1781150000.000000" }],
    next: "",
  }],
  historyByChannel: {
    Cdog: [{ type: "message", user: "U1", text: "hi", ts: "1781110800.000001" }],
  },
});
const scopeClient = createSlackClient({ token: "xoxp-test", fetchFn: scopeFetch });
const scopeDisc = await captureWarn(() =>
  discoverActiveConversations(scopeClient, "user_token", imRange, {})
);
assert(scopeDisc.value.active.length === 1, "degraded discovery still finds channel");
assert(scopeDisc.value.active[0].channel_id === "Cdog", "degraded discovery channel id");
assert(scopeDisc.value.skippedTypes.join(",") === "im,mpim", "degraded skipped types");
assert(scopeDisc.warns.some((w) => w.includes("Skip IM discovery: missing im:read")), "degraded IM warn");
assert(scopeDisc.warns.some((w) => w.includes("Skip MPIM discovery: missing mpim:read")), "degraded MPIM warn");

const emptyListTypes = [];
const emptyResolveClient = createSlackClient({
  token: "xoxp-test",
  fetchFn: makeFetchFn({ listTypesCalls: emptyListTypes }),
});
const emptyResolve = await resolveChannelMap(emptyResolveClient, [], "user_token", {});
assert(emptyResolve.foundChannels.length === 0, "empty resolve no channels");
assert(emptyListTypes.length === 0, "empty resolve skips conversations.list");

const { getSlackConfig } = await import("./lib/slack-config.mjs");
Reflect.set(process.env, "SLACK_CHANNELS", "auto");
assert(describeSlackCollectMode(getSlackConfig()) === "auto only", "describe mode auto only");
Reflect.set(process.env, "SLACK_CHANNELS", "auto,dogfooding-stori");
assert(describeSlackCollectMode(getSlackConfig()) === "auto and manual", "describe mode auto and manual");
Reflect.set(process.env, "SLACK_CHANNELS", "dogfooding-stori");
assert(describeSlackCollectMode(getSlackConfig()) === "manual only", "describe mode manual only");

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

Reflect.set(process.env, "SLACK_CHANNELS", "auto");
const autoOnlyListTypes = [];
await runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    listTypesCalls: autoOnlyListTypes,
    listPages: [{ channelRows: [dogRow], next: "" }],
    historyByChannel: dogHistory,
  }),
});
assert(!autoOnlyListTypes.some((types) => types.includes(",")), "auto only no combined listChannels");
assert(autoOnlyListTypes.includes("public_channel"), "auto only public_channel discovery");
assert(autoOnlyListTypes.includes("private_channel"), "auto only private_channel discovery");
assert(autoOnlyListTypes.includes("im"), "auto only im discovery");
assert(autoOnlyListTypes.includes("mpim"), "auto only mpim discovery");
for (const type of ["public_channel", "private_channel", "im", "mpim"]) {
  assert(
    autoOnlyListTypes.filter((t) => t === type).length === 1,
    "auto dry-run lists " + type + " exactly once"
  );
}

Reflect.set(process.env, "SLACK_CHANNELS", "auto,dogfooding-stori");
const autoManualListTypes = [];
await runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    listTypesCalls: autoManualListTypes,
    listPages: [{ channelRows: [dogRow], next: "" }],
    historyByChannel: dogHistory,
  }),
});
assert(
  autoManualListTypes.includes("public_channel,private_channel"),
  "auto manual has combined types call"
);

Reflect.set(process.env, "SLACK_CHANNELS", "dogfooding-stori");
const manualOnlyListTypes = [];
await runSlackCollect({
  "run-date": "2026-06-12",
  "dry-run": true,
  fetchFn: makeFetchFn({
    listTypesCalls: manualOnlyListTypes,
    listPages: [{ channelRows: [dogRow], next: "" }],
    historyByChannel: dogHistory,
  }),
});
assert(
  manualOnlyListTypes.includes("public_channel,private_channel"),
  "manual only combined types call"
);
assert(!manualOnlyListTypes.includes("im"), "manual only no im alone");
assert(!manualOnlyListTypes.includes("mpim"), "manual only no mpim alone");

{
  const { resolveDailyWindow, windowToUnixSeconds, slackTsInWindow } = await import("./lib/daily-window.mjs");
  const { collectMessagesFromChannels, isSlackCollectMessageInWindow } = await import("./collectors/slack-collector.mjs");
  const winResolved = resolveDailyWindow({ "run-date": "2026-06-24" });
  const collectWindow = winResolved.window;
  const range = windowToUnixSeconds(collectWindow);
  const parentSec = range.start + 3600;
  const outsideSec = range.start - 3600;
  const parentTs = parentSec + ".000001";
  const outsideTs = outsideSec + ".000001";
  assert(slackTsInWindow(parentTs, collectWindow), "parent ts in window");
  assert(!slackTsInWindow(outsideTs, collectWindow), "outside ts not in window");
  assert(isSlackCollectMessageInWindow(parentTs, collectWindow), "filter helper in window");
  const threadKey = "Cthread|" + parentTs;
  const windowFetch = makeFetchFn({
    historyByChannel: {
      Cthread: [{ type: "message", user: "U1", text: "parent", ts: parentTs, reply_count: 1 }],
    },
    repliesByThread: {
      [threadKey]: [
        { type: "message", user: "U1", text: "parent", ts: parentTs },
        { type: "message", user: "U1", text: "old reply", ts: outsideTs },
      ],
    },
  });
  const windowClient = createSlackClient({ token: "xoxp-test", fetchFn: windowFetch });
  const collected = await collectMessagesFromChannels(
    windowClient,
    [{ channel_id: "Cthread", name: "thread-test" }],
    range,
    collectWindow
  );
  assert(collected.length === 1, "only in-window parent kept");
  assert(collected[0].text === "parent", "parent message kept");
}


{
  assert(formatChannelCollectLabel({ name: "public-product" }) === "#public-product", "name with hash");
  assert(formatChannelCollectLabel({ channel_name: "#dogfooding-stori" }) === "#dogfooding-stori", "channel_name kept");
  const summaryLogs = [];
  const origLog = console.log;
  console.log = (...args) => { summaryLogs.push(args.join(" ")); };
  printSlackCollectSummary({activeCount: 19, messagesFound: 197, outputPath: "output/2026-06-29/raw/slack.jsonl" });
  console.log = origLog;
  assert(summaryLogs[0] === "Active conversations: 19", "summary active");
  assert(summaryLogs[1] === "Messages found: 197", "summary messages");
  assert(summaryLogs[2] === "Output: output/2026-06-29/raw/slack.jsonl", "summary output");
}


{
  const { collectMessagesFromChannels } = await import("./collectors/slack-collector.mjs");
  const { resolveDailyWindow, windowToUnixSeconds } = await import("./lib/daily-window.mjs");
  const winResolved = resolveDailyWindow({ "run-date": "2026-06-24" });
  const collectWindow = winResolved.window;
  const range = windowToUnixSeconds(collectWindow);
  const parentSec = range.start + 3600;
  const parentTs = parentSec + ".000001";
  const windowFetch = makeFetchFn({
    historyByChannel: {
      Cthread: [{ type: "message", user: "U1", text: "parent", ts: parentTs, reply_count: 0 }],
    },
  });
  const windowClient = createSlackClient({ token: "xoxp-test", fetchFn: windowFetch });
  const logs = [];
  const origLog = console.log;
  console.log = (...args) => { logs.push(args.join(" ")); };
  const collected = await collectMessagesFromChannels(
    windowClient,
    [{ channel_id: "Cthread", name: "public-product" }],
    range,
    collectWindow,
  );
  console.log = origLog;
  assert(collected.length === 1, "progress logging does not change collect output");
  assert(collected[0].text === "parent", "progress logging parent kept");
  assert(logs.some((l) => l.includes("Collecting Slack channel")), "progress log printed");
}

console.log("test:slack-collector ok");
