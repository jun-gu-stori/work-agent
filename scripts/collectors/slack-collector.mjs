import path from "path";
import { pathToFileURL } from "url";
import { parseArgs, getBool, getString } from "../lib/parse-args.mjs";
import { outputDirForDate } from "../lib/paths.mjs";
import { resolveDailyWindow, windowToUnixSeconds, slackTsInWindow, formatSlackWindowLog } from "../lib/daily-window.mjs";
import { isSlackEnabled, getSlackConfig } from "../lib/slack-config.mjs";
import { createSlackClient, slackTsToIso, formatSlackApiStats } from "../lib/slack-client.mjs";
import { writeJsonl } from "../lib/raw-jsonl.mjs";
import {
  loadSlackConversationPolicy,
  applyConversationPolicy,
  applyHistoryProbeTypePolicy,
} from "../lib/slack-conversation-policy.mjs";
import {
  buildSlackActiveCachePayload,
  writeSlackActiveCache,
  tryLoadSlackActiveCache,
} from "../lib/slack-discovery-cache.mjs";

const MAX_PER_CHANNEL = 200;

export function logSlackCollectionWindow(window) {
  const formatted = formatSlackWindowLog(window);
  console.log("Slack collection window: " + formatted.isoStart + " ~ " + formatted.isoEnd);
  console.log("Slack collection window unix: oldest=" + formatted.oldest + " latest=" + formatted.latest);
}

export function isSlackCollectMessageInWindow(ts, window) {
  return slackTsInWindow(ts, window);
}

export function describeSlackCollectMode(config) {
  const manualCount = config && config.manualChannelNames ? config.manualChannelNames.length : 0;
  if (config && config.autoDiscover && manualCount === 0) return "auto only";
  if (config && config.autoDiscover && manualCount > 0) return "auto and manual";
  return "manual only";
}

export function printSlackCollectModeSummary(config) {
  console.log("mode: " + describeSlackCollectMode(config));
  console.log(
    "manual channels: " +
      (config && config.manualChannelNames ? config.manualChannelNames.length : 0)
  );
  console.log("auto discovery: " + (config && config.autoDiscover ? "enabled" : "disabled"));
}

export const AUTO_CHANNEL_TOKEN = "auto";

export function isForceDiscovery(args, env = process.env) {
  return getBool(args, "force-discovery") || env.SLACK_FORCE_DISCOVERY === "true";
}

function requireSlackEnv() {
  if (!isSlackEnabled()) {
    const err = new Error("SLACK_ENABLED must be true for slack collect");
    err.code = "slack_not_enabled";
    throw err;
  }
}

export function inferConversationType(conv) {
  if (conv.is_im) return "im";
  if (conv.is_mpim) return "mpim";
  if (conv.is_private) return "private_channel";
  return "public_channel";
}

export async function formatConversationDisplayName(conv, client) {
  const type = inferConversationType(conv);
  if (type === "im") {
    const user = conv.user ? await client.getUserInfo(conv.user) : null;
    const label = user?.name || conv.user || conv.id;
    return "DM:" + label;
  }
  if (type === "mpim") {
    return "MPIM:" + (conv.name || conv.id);
  }
  return "#" + (conv.name || conv.id);
}
const DISCOVERY_DEBUG_TYPES = ["public_channel", "private_channel", "im", "mpim"];

export function groupConversationsByType(rows) {
  const groups = { public_channel: [], private_channel: [], im: [], mpim: [] };
  for (const row of rows || []) {
    const type = inferConversationType(row);
    if (groups[type]) groups[type].push(row);
  }
  return groups;
}

export function findDuplicateConversationIds(rows) {
  const seen = new Set();
  const duplicates = [];
  for (const row of rows || []) {
    const id = row && row.id;
    if (!id) continue;
    if (seen.has(id)) {
      if (!duplicates.includes(id)) duplicates.push(id);
    } else {
      seen.add(id);
    }
  }
  return duplicates;
}

export function formatDiscoveryConversationLine(conv) {
  const type = inferConversationType(conv);
  let label;
  if (type === "im") label = conv.user || conv.id;
  else label = conv.name || conv.id;
  return "  " + conv.id + "  " + label;
}

export function printConversationDiscoverySummary(all) {
  const groups = groupConversationsByType(all);
  let total = 0;
  for (const type of DISCOVERY_DEBUG_TYPES) {
    const count = groups[type].length;
    total += count;
    console.log(type + ": " + count);
  }
  console.log("total: " + total);
  for (const type of DISCOVERY_DEBUG_TYPES) {
    console.log(type);
    for (const conv of groups[type].slice(0, 20)) {
      console.log(formatDiscoveryConversationLine(conv));
    }
  }
  const uniqueIds = new Set((all || []).map((row) => row.id).filter(Boolean));
  console.log("total unique conversations=" + uniqueIds.size);
}

export const printDiscoveryListDebug = printConversationDiscoverySummary;

export function dedupeConversations(conversations) {
  const seen = new Set();
  const unique = [];
  const duplicates = [];
  for (const conv of conversations || []) {
    const id = conv && conv.id;
    if (!id) {
      unique.push(conv);
      continue;
    }
    if (seen.has(id)) {
      if (!duplicates.includes(id)) duplicates.push(id);
      continue;
    }
    seen.add(id);
    unique.push(conv);
  }
  return { unique, duplicates };
}

export async function discoverConversations(client, tokenType, options = {}) {
  const all = [];
  const skippedTypes = [];
  for (const type of discoveryTypesForToken(tokenType)) {
    try {
      const listOpts = { types: type };
      if (options.debug) {
        listOpts.onListPage = (page) => {
          console.log(
            type +
              " page=" +
              page.page +
              " count=" +
              page.count +
              " next_cursor=" +
              page.next_cursor
          );
        };
      }
      const rows = await client.listConversations(listOpts);
      for (const row of rows) all.push(row);
    } catch (err) {
      if (isMissingScopeError(err)) {
        console.warn(
          "Warning: Skip " +
            ({ public_channel: "public channel", private_channel: "private channel", im: "IM", mpim: "MPIM" }[type] || type) +
            " discovery: missing " +
            (err.needed || err.message || "missing scope")
        );
        skippedTypes.push(type);
        continue;
      }
      throw err;
    }
  }
  return { all, skippedTypes };
}

export function selectHistoryProbeTargets(conversations, tokenType, policy) {
  const visibleByType = countConversationsByType(conversations);
  const membership = applyDiscoveryMembershipFilter(conversations, tokenType);
  const afterMembership = membership.kept;
  const afterMembershipByType = countConversationsByType(afterMembership);
  const policyApplied = applyConversationPolicy(afterMembership, policy);
  const typeFiltered = applyHistoryProbeTypePolicy(policyApplied.kept, policy);
  const targets = typeFiltered.kept;
  const afterPolicyByType = countConversationsByType(targets);
  const excludedByPolicy = {
    channels: policyApplied.excludedByPolicy.channels,
    im: policyApplied.excludedByPolicy.im + typeFiltered.excludedByType.im,
    mpim: policyApplied.excludedByPolicy.mpim + typeFiltered.excludedByType.mpim,
  };
  return {
    targets,
    membership,
    policyApplied,
    typeFiltered,
    visibleByType,
    afterMembershipByType,
    afterPolicyByType,
    excludedByPolicy,
  };
}

export async function probeConversationHistories(client, targets, range) {
  const active = [];
  console.log("History probe candidates: " + targets.length);
  for (let i = 0; i < targets.length; i++) {
    const conv = targets[i];
    console.log(
      "Checking history " +
        (i + 1) +
        "/" +
        targets.length +
        " " +
        previewConversationLabel(conv)
    );
    const probe = await client.getChannelHistory({
      channelId: conv.id,
      oldest: String(range.start),
      latest: String(range.end),
      inclusive: false,
      limit: 1,
    });
    if (probe.length === 0) continue;
    const displayName = await formatConversationDisplayName(conv, client);
    active.push({
      channel_id: conv.id,
      name: conv.name || conv.id,
      channel_name: displayName,
      conversation_type: inferConversationType(conv),
      message_count: probe.length,
    });
  }
  return active;
}

export function mergeCollectTargets(autoActive, manualFound) {
  const byId = new Map();
  for (const entry of autoActive || []) byId.set(entry.channel_id, entry);
  for (const entry of manualFound || []) {
    if (!byId.has(entry.channel_id)) byId.set(entry.channel_id, entry);
  }
  return [...byId.values()];
}


export function countConversationsByType(rows) {
  const groups = groupConversationsByType(rows);
  return {
    public_channel: groups.public_channel.length,
    private_channel: groups.private_channel.length,
    im: groups.im.length,
    mpim: groups.mpim.length,
  };
}

export function applyDiscoveryMembershipFilter(conversations, tokenType) {
  const kept = [];
  let skippedNonMemberPublic = 0;
  for (const conv of conversations || []) {
    const type = inferConversationType(conv);
    if (type === "public_channel" && conv.is_member !== true) {
      skippedNonMemberPublic++;
      continue;
    }
    if (tokenType === "bot_token" && conv.is_member === false) continue;
    kept.push(conv);
  }
  return { kept, skippedNonMemberPublic };
}

export function previewConversationLabel(conv) {
  const type = inferConversationType(conv);
  if (type === "im") return "DM:" + (conv.user || conv.id);
  if (type === "mpim") return "MPIM:" + (conv.name || conv.id);
  return "#" + (conv.name || conv.id);
}

function printDiscoveryTypeCounts(title, byType) {
  console.log(title);
  for (const type of DISCOVERY_DEBUG_TYPES) {
    console.log("  " + type + ": " + (byType[type] ?? 0));
  }
}
export function discoveryTypesForToken(tokenType) {
  if (tokenType === "bot_token") {
    return ["public_channel", "private_channel"];
  }
  return ["public_channel", "private_channel", "im", "mpim"];
}

export function isMissingScopeError(err) {
  return err.slackError === "missing_scope";
}



export async function discoverActiveConversations(client, tokenType, range, options) {
  if (!options) options = {};
  const { all, skippedTypes } = await discoverConversations(client, tokenType, options);
  if (options.debug) {
    printConversationDiscoverySummary(all);
  }
  const { unique, duplicates } = dedupeConversations(all);
  for (const id of duplicates) {
    console.warn("duplicate conversation id: " + id);
  }
  const visible = unique.filter((conv) => !conv.is_archived);
  const policy = loadSlackConversationPolicy(options);
  const selection = selectHistoryProbeTargets(visible, tokenType, policy);
  const probeTypes = selection.afterPolicyByType;
  console.log(
    "History probe candidate types: public_channel=" +
      probeTypes.public_channel +
      " private_channel=" +
      probeTypes.private_channel +
      " im=" +
      probeTypes.im +
      " mpim=" +
      probeTypes.mpim
  );
  const active = await probeConversationHistories(client, selection.targets, range);
  const activeByType = {
    public_channel: 0,
    private_channel: 0,
    im: 0,
    mpim: 0,
  };
  for (const entry of active) {
    const t = entry.conversation_type;
    if (t in activeByType) activeByType[t]++;
  }
  const stats = {
    visibleByType: selection.visibleByType,
    afterMembershipByType: selection.afterMembershipByType,
    afterPolicyByType: selection.afterPolicyByType,
    excludedByPolicy: selection.excludedByPolicy,
    historyProbesChecked: selection.targets.length,
    activeCount: active.length,
    activeByType,
    skippedNonMemberPublic: selection.membership.skippedNonMemberPublic,
  };
  return { active, visibleCount: visible.length, skippedTypes, stats };
}
export function printAutoDiscoverySummary(opts) {
  console.log("Slack auto discovery");
  console.log("- token_type: " + opts.tokenType);
  console.log("- token_source: " + opts.tokenSource);
  console.log("- window: " + opts.window.start + " .. " + opts.window.end);
  if (opts.stats) {
    printDiscoveryTypeCounts("visible conversations:", opts.stats.visibleByType);
    printDiscoveryTypeCounts("after membership filter:", opts.stats.afterMembershipByType);
    if (opts.stats.excludedByPolicy) {
      console.log("excluded_by_policy:");
      const ebp = opts.stats.excludedByPolicy;
      console.log("  channels: " + ebp.channels);
      console.log("  im: " + ebp.im);
      console.log("  mpim: " + ebp.mpim);
    }
    if (opts.stats.afterPolicyByType) {
      printDiscoveryTypeCounts("after policy filter:", opts.stats.afterPolicyByType);
    }
    console.log("history probes checked: " + opts.stats.historyProbesChecked);
    printDiscoveryTypeCounts("active conversations:", opts.stats.activeByType);
    console.log("active conversations: " + opts.stats.activeCount);
    console.log("skipped_non_member_public: " + opts.stats.skippedNonMemberPublic);
  } else {
    console.log("- visible conversations: " + opts.visibleCount);
    console.log("- active conversations: " + opts.active.length);
  }
  console.log("Active conversations:");
  opts.active.forEach(function (entry, idx) {
    const label = entry.channel_name || entry.name;
    const count = entry.message_count != null ? entry.message_count : 0;
    console.log(idx + 1 + ". " + label + "  messages=" + count);
  });
  const warningLines = [];
  if (opts.missingChannels && opts.missingChannels.length) {
    warningLines.push("- missing configured channels: " + opts.missingChannels.join(", "));
  }
  if (opts.skippedChannels && opts.skippedChannels.length) {
    warningLines.push("- skipped bot-not-in-channel: " + opts.skippedChannels.join(", "));
  }
  if (warningLines.length) {
    console.log("Warnings:");
    for (let i = 0; i < warningLines.length; i++) console.log(warningLines[i]);
  }
}


export function formatChannelCollectLabel(channel) {
  const raw = channel.channel_name || channel.name;
  if (!raw) return "#(unknown)";
  return raw.startsWith("#") ? raw : "#" + raw;
}

export function printSlackCollectSummary({ activeCount, messagesFound, outputPath }) {
  console.log("Active conversations: " + activeCount);
  console.log("Messages found: " + messagesFound);
  console.log("Output: " + outputPath);
}

export function formatChannelDebugLine(ch) {
  return ch.name + " id=" + ch.id + " is_private=" + ch.is_private + " is_member=" + ch.is_member;
}

export function printChannelListDebug(all, channelNames) {
  console.log("Requested channels: " + channelNames.join(", "));
  console.log("conversations.list count: " + all.length);
  const preview = all.slice(0, 20);
  for (const ch of preview) {
    console.log(formatChannelDebugLine(ch));
  }
  if (all.length > 20) {
    console.log("... and " + (all.length - 20) + " more");
  }
}
export async function resolveChannelMap(client, channelNames, tokenType, options = {}) {
  if (!channelNames || channelNames.length === 0) {
    return { foundChannels: [], missingChannels: [], skippedChannels: [] };
  }
  const listOpts = {};
  if (options.debug) {
    listOpts.onListPage = (page) => {
      console.log("channels " + "page" + "=" + page.page + " count" + "=" + page.count + " next_cursor" + "=" + page.next_cursor);
    };
  }
  const all = await client.listChannels(listOpts);
  if (options.debug) { printConversationDiscoverySummary(all); }
  const byName = new Map(all.map((c) => [c.name, c]));
  const foundChannels = [];
  const missingChannels = [];
  const skippedChannels = [];
  for (const name of channelNames) {
    const ch = byName.get(name);
    if (!ch) { missingChannels.push(name); continue; }
    if (tokenType === "bot_token" && ch.is_member === false) { skippedChannels.push(name); continue; }
    foundChannels.push({ name, channel_id: ch.id, conversation_type: inferConversationType(ch), channel_name: "#" + name });
  }
  return { foundChannels, missingChannels, skippedChannels };
}
export function warnChannelIssues(missingChannels, skippedChannels) {
  if (missingChannels.length) {
    console.warn(
      "Warning: Slack channels not found or not visible: " + missingChannels.join(", ")
    );
  }
  for (const name of skippedChannels) {
    console.warn(
      "Warning: bot is not in channel " + name + ". Invite with " + String.fromCharCode(47) + "invite @worklogai"
    );
  }
}
async function recordFromSlackMessage(client, channel, msg, rootThreadTs) {
  const user = msg.user ? await client.getUserInfo(msg.user) : null;
  const messageId = String(msg.ts);
  return {
    source: "slack",
    source_type: "chat",
    message_id: messageId,
    channel_id: channel.channel_id,
    channel_name: channel.name,
    timestamp: slackTsToIso(msg.ts),
    text: msg.text || "",
    thread_id: rootThreadTs || msg.thread_ts || messageId,
    sender_id: msg.user || null,
    sender_name: user?.name || msg.user || null,
    raw: msg,
  };
}
export async function runSlackCollect(args) {
  if (!args) args = parseArgs();
  requireSlackEnv();
  const dryRun = getBool(args, "dry-run", false);
  const runDate = getString(args, "run-date");
  if (!runDate) throw new Error("--run-date is required");
  const resolved = resolveDailyWindow(Object.assign({}, args, { "run-date": runDate }));
  if (resolved.skip) return { skipped: true, reason: resolved.reason, runDate: resolved.runDate };
  const config = getSlackConfig();
  const fetchFn = args.fetchFn;
  const client = createSlackClient({ token: config.token, fetchFn });
  const range = windowToUnixSeconds(resolved.window);
  logSlackCollectionWindow(resolved.window);
  const outPath = path.join(outputDirForDate(resolved.runDate), "raw", "slack.jsonl");

  if (dryRun) {
    printSlackCollectModeSummary(config);
    console.log("Token type: " + config.tokenType);
    console.log("Token source: " + config.tokenSource);
  }

  const cacheOptions = {};
  if (args._cachePath) cacheOptions.cachePath = args._cachePath;

  let autoDiscoveryStats = null;
  let autoActive = [];
  let autoVisibleCount = 0;
  if (config.autoDiscover) {
    const cacheContext = {
      runDate: resolved.runDate,
      window: resolved.window,
      tokenType: config.tokenType,
      tokenSource: config.tokenSource,
    };
    const discoveryOpts = {
      debug: dryRun,
      window: resolved.window,
    };
    let usedCache = false;

    if (dryRun) {
      const discovery = await discoverActiveConversations(
        client,
        config.tokenType,
        range,
        discoveryOpts
      );
      autoActive = discovery.active;
      autoVisibleCount = discovery.visibleCount;
      autoDiscoveryStats = discovery.stats;
      writeSlackActiveCache(
        resolved.runDate,
        buildSlackActiveCachePayload({
          runDate: resolved.runDate,
          window: resolved.window,
          tokenType: config.tokenType,
          tokenSource: config.tokenSource,
          active: autoActive,
        }),
        cacheOptions
      );
    } else {
      const forceDiscovery = isForceDiscovery(args);
      if (!forceDiscovery) {
        const cacheResult = tryLoadSlackActiveCache(cacheContext, cacheOptions);
        if (cacheResult.loaded) {
          autoActive = cacheResult.active;
          usedCache = true;
          console.log("Using cached Slack active conversations: " + autoActive.length);
          console.log("Skip auto discovery / history probe");
        } else if (cacheResult.reason === "corrupt") {
          console.warn("Warning: slack_active_cache_corrupt, falling back to auto discovery");
        }
      }
      if (!usedCache) {
        const discovery = await discoverActiveConversations(
          client,
          config.tokenType,
          range,
          discoveryOpts
        );
        autoActive = discovery.active;
        autoVisibleCount = discovery.visibleCount;
        autoDiscoveryStats = discovery.stats;
        writeSlackActiveCache(
          resolved.runDate,
          buildSlackActiveCachePayload({
            runDate: resolved.runDate,
            window: resolved.window,
            tokenType: config.tokenType,
            tokenSource: config.tokenSource,
            active: autoActive,
          }),
          cacheOptions
        );
      }
    }
  }

  let foundChannels = [];
  let missingChannels = [];
  let skippedChannels = [];
  if (config.manualChannelNames.length) {
    const resolveOpts = { debug: dryRun };
    const resolvedMap = await resolveChannelMap(
      client,
      config.manualChannelNames,
      config.tokenType,
      resolveOpts
    );
    foundChannels = resolvedMap.foundChannels;
    missingChannels = resolvedMap.missingChannels;
    skippedChannels = resolvedMap.skippedChannels;
    warnChannelIssues(missingChannels, skippedChannels);
  }

  const channelList = mergeCollectTargets(autoActive, foundChannels);

  if (channelList.length === 0) {
    console.warn("Warning: slack_no_active_conversations");
    const collectResult = {
      runDate: resolved.runDate,
      output_path: outPath,
      messages_read: 0,
      messages_found: 0,
      missing_channels: missingChannels,
      skipped_channels: skippedChannels,
      channels_resolved: 0,
    };
    if (dryRun) {
      if (config.autoDiscover) {
        printAutoDiscoverySummary({
          tokenType: config.tokenType,
          tokenSource: config.tokenSource,
          window: resolved.window,
          visibleCount: autoVisibleCount,
          active: autoActive,
          missingChannels,
          skippedChannels,
          stats: autoDiscoveryStats,
        });
      } else {
        console.log("Slack collect dry-run");
        console.log("Requested channel count: " + config.manualChannelNames.length);
        console.log("Resolved channel count: 0");
        console.log(
          "Missing channels: " + (missingChannels.length ? missingChannels.join(", ") : "(none)")
        );
        console.log(
          "Skipped channels: " + (skippedChannels.length ? skippedChannels.join(", ") : "(none)")
        );
        console.log("Window: " + resolved.window.start + " .. " + resolved.window.end);
        console.log("Messages found: 0");
        console.log("Output: " + outPath);
      }
      return withApiStats(Object.assign({ dry_run: true }, collectResult), client);
    }
    writeJsonl(outPath, []);
    printSlackCollectSummary({ activeCount: 0, messagesFound: 0, outputPath: outPath });
    return withApiStats(collectResult, client);
  }

  const records = await collectMessagesFromChannels(client, channelList, range, resolved.window);

  const collectResult = {
    runDate: resolved.runDate,
    output_path: outPath,
    messages_read: records.length,
    messages_found: records.length,
    missing_channels: missingChannels,
    skipped_channels: skippedChannels,
    channels_resolved: channelList.length,
  };

  if (dryRun) {
    if (config.autoDiscover) {
      const activeForSummary = autoActive.map((entry) => {
        const inList = channelList.find((c) => c.channel_id === entry.channel_id);
        if (!inList) return entry;
        const count = records.filter((r) => r.channel_id === entry.channel_id).length;
        return Object.assign({}, entry, { message_count: count });
      });
      for (const ch of channelList) {
        if (!activeForSummary.some((e) => e.channel_id === ch.channel_id)) {
          const count = records.filter((r) => r.channel_id === ch.channel_id).length;
          activeForSummary.push(Object.assign({}, ch, { message_count: count }));
        }
      }
      printAutoDiscoverySummary({
        tokenType: config.tokenType,
        tokenSource: config.tokenSource,
        window: resolved.window,
        visibleCount: autoVisibleCount,
        active: activeForSummary,
        missingChannels,
        skippedChannels,
        stats: autoDiscoveryStats,
      });
    } else {
      console.log("Slack collect dry-run");
      console.log("Requested channel count: " + config.manualChannelNames.length);
      console.log("Resolved channel count: " + channelList.length);
      console.log(
        "Missing channels: " + (missingChannels.length ? missingChannels.join(", ") : "(none)")
      );
      console.log(
        "Skipped channels: " + (skippedChannels.length ? skippedChannels.join(", ") : "(none)")
      );
      console.log("Window: " + resolved.window.start + " .. " + resolved.window.end);
      console.log("Messages found: " + records.length);
      console.log("Output: " + outPath);
    }
    return withApiStats(Object.assign({ dry_run: true }, collectResult), client);
  }

  writeJsonl(outPath, records);
  printSlackCollectSummary({ activeCount: channelList.length, messagesFound: records.length, outputPath: outPath });
  return withApiStats(collectResult, client);
}

export async function collectMessagesFromChannels(client, channelList, range, window) {
  const records = [];
  for (let i = 0; i < channelList.length; i++) {
    const channel = channelList[i];
    console.log(
      "Collecting Slack channel " +
        (i + 1) +
        "/" +
        channelList.length +
        " " +
        formatChannelCollectLabel(channel),
    );
    const history = await client.getChannelHistory({
      channelId: channel.channel_id,
      oldest: String(range.start),
      latest: String(range.end),
      inclusive: false,
      limit: MAX_PER_CHANNEL,
    });
    for (const msg of history) {
      if (!slackTsInWindow(msg.ts, window)) continue;
      records.push(await recordFromSlackMessage(client, channel, msg, msg.ts));
      const replyCount = msg.reply_count || 0;
      if (replyCount > 0) {
        const threadTs = msg.thread_ts || msg.ts;
        const replies = await client.getThreadReplies({
          channelId: channel.channel_id,
          threadTs,
          oldest: String(range.start),
          latest: String(range.end),
          inclusive: false,
        });
        for (const reply of replies) {
          if (String(reply.ts) === String(threadTs)) continue;
          if (!slackTsInWindow(reply.ts, window)) continue;
          records.push(await recordFromSlackMessage(client, channel, reply, threadTs));
        }
      }
    }
  }
  return records;
}

function withApiStats(result, client) {
  const apiStats = client.getStats();
  console.log(formatSlackApiStats(apiStats));
  return Object.assign({}, result, { api_stats: apiStats });
}

async function main() {
  try {
    const result = await runSlackCollect();
    if (result.skipped) {
      console.log(JSON.stringify({ skipped: true, reason: result.reason, run_date: result.runDate }));
      return;
    }
    console.log(JSON.stringify({ ok: true, ...result }));
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();

