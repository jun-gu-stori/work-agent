import fs from "fs";
import path from "path";
import { projectRoot, readJson } from "./paths.mjs";

const DEFAULT_POLICY_PATH = "config/slack-conversation-policy.json";

function toLowerName(value) {
  return value == null ? "" : String(value).trim().toLowerCase();
}

function toSet(list, normalize) {
  const set = new Set();
  for (const item of list || []) {
    const v = normalize(item);
    if (v) set.add(v);
  }
  return set;
}

export function normalizePolicy(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const exclude = source.exclude && typeof source.exclude === "object" ? source.exclude : {};
  const include = source.include && typeof source.include === "object" ? source.include : {};
  const dangerous =
    Array.isArray(source.dangerous_channel_prefixes) ? source.dangerous_channel_prefixes : [];
  return {
    exclude: {
      channels: toSet(exclude.channels, toLowerName),
      dm_users: toSet(exclude.dm_users, (v) => String(v).trim()),
      mpim: toSet(exclude.mpim, toLowerName),
    },
    include: {
      channels: toSet(include.channels, toLowerName),
      dm_users: toSet(include.dm_users, (v) => String(v).trim()),
      mpim: toSet(include.mpim, toLowerName),
    },
    dangerous_channel_prefixes: dangerous
      .map((p) => toLowerName(p))
      .filter(Boolean),
  };
}

export function emptyPolicy() {
  return normalizePolicy({});
}

export function loadSlackConversationPolicy(options = {}) {
  if (options.policy != null) return normalizePolicy(options.policy);
  const rel =
    options.slackConversationPolicyPath ||
    options.policyPath ||
    DEFAULT_POLICY_PATH;
  const filePath = path.isAbsolute(rel) ? rel : path.join(projectRoot, rel);
  if (!fs.existsSync(filePath)) return emptyPolicy();
  try {
    return normalizePolicy(readJson(rel));
  } catch (err) {
    if (err && err.code === "ENOENT") return emptyPolicy();
    throw err;
  }
}

function inferConversationKind(conv) {
  if (conv.is_im) return "im";
  if (conv.is_mpim) return "mpim";
  if (conv.is_private) return "channel";
  return "channel";
}

function channelNameLower(conv) {
  return toLowerName(conv.name);
}

function matchesDangerousPrefix(nameLower, prefixes) {
  if (!nameLower || !prefixes || prefixes.length === 0) return false;
  for (const prefix of prefixes) {
    if (prefix && nameLower.startsWith(prefix)) return true;
  }
  return false;
}

export function isForceIncluded(conv, policy) {
  if (!conv || !policy) return false;
  if (conv.is_im) {
    const userId = conv.user ? String(conv.user).trim() : "";
    return userId && policy.include.dm_users.has(userId);
  }
  if (conv.is_mpim) {
    const name = channelNameLower(conv);
    return name && policy.include.mpim.has(name);
  }
  const name = channelNameLower(conv);
  return name && policy.include.channels.has(name);
}

export function shouldExcludeByPolicy(conv, policy) {
  if (!conv || !policy) return false;
  if (conv.is_im) {
    const userId = conv.user ? String(conv.user).trim() : "";
    return userId && policy.exclude.dm_users.has(userId);
  }
  if (conv.is_mpim) {
    const name = channelNameLower(conv);
    return name && policy.exclude.mpim.has(name);
  }
  const name = channelNameLower(conv);
  if (!name) return false;
  if (policy.exclude.channels.has(name)) return true;
  return matchesDangerousPrefix(name, policy.dangerous_channel_prefixes);
}

export function isHistoryProbeAllowedByType(conv, policy) {
  if (!conv) return false;
  if (conv.is_im || conv.is_mpim) return isForceIncluded(conv, policy);
  return true;
}

export function applyHistoryProbeTypePolicy(conversations, policy) {
  const normalized = policy || emptyPolicy();
  const kept = [];
  const excludedByType = { im: 0, mpim: 0 };
  for (const conv of conversations || []) {
    if (isHistoryProbeAllowedByType(conv, normalized)) {
      kept.push(conv);
      continue;
    }
    if (conv.is_im) excludedByType.im++;
    else if (conv.is_mpim) excludedByType.mpim++;
  }
  return { kept, excludedByType };
}

export function applyConversationPolicy(conversations, policy) {
  const normalized = policy || emptyPolicy();
  const kept = [];
  const excludedByPolicy = { channels: 0, im: 0, mpim: 0 };
  for (const conv of conversations || []) {
    if (isForceIncluded(conv, normalized)) {
      kept.push(conv);
      continue;
    }
    if (shouldExcludeByPolicy(conv, normalized)) {
      if (conv.is_im) excludedByPolicy.im++;
      else if (conv.is_mpim) excludedByPolicy.mpim++;
      else excludedByPolicy.channels++;
      continue;
    }
    kept.push(conv);
  }
  return { kept, excludedByPolicy };
}
