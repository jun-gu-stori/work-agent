import { readJson } from "./paths.mjs";

const SCOPE_DIRECT = "direct_team";
const SCOPE_EXTENDED = "extended_team";
const SCOPE_UNKNOWN = "unknown";

const TEXT_MENTION_AT = String.fromCharCode(64);
const TEXT_MENTION_PATTERN = new RegExp(
  TEXT_MENTION_AT + "([^" + TEXT_MENTION_AT + "\s,，。！!?\n]+)",
  "g",
);


const SURNAME_PINYIN_MAP = {
  陈: "chen",
  杨: "yang",
  林: "lin",
  张: "zhang",
  赖: "lai",
  潘: "pan",
  黄: "huang",
  项: "xiang",
  孙: "sun",
  彭: "peng",
  谭: "tan",
  储: "chu",
  卢: "lu",
  余: "yu",
};

const TEXT_MENTION_DELIMITERS = new Set([",", "，", "。", "！", "!", "?", "\n"]);
export function loadTeamRegistry() {
  return readJson("config/team-registry.json");
}

export function normalizeMemberName(name) {
  if (name == null) return null;
  const s = String(name).trim();
  if (!s) return null;
  return s.toLowerCase();
}

function memberRecord(name, user_id, scope) {
  return { name, user_id, team_scope: scope };
}

function titleCasePinyin(pinyin) {
  if (!pinyin) return "";
  return pinyin.charAt(0).toUpperCase() + pinyin.slice(1).toLowerCase();
}

function surnamePinyinFromMemberName(name) {
  if (!name) return null;
  const surname = String(name).trim().charAt(0);
  return SURNAME_PINYIN_MAP[surname] ?? null;
}

function registerAliasKey(byAlias, key, rec) {
  if (key && !byAlias.has(key)) {
    byAlias.set(key, rec);
  }
}

function registerMemberLookup(byName, byEnName, byAlias, member, rec) {
  const nameKey = normalizeMemberName(member.name);
  if (nameKey && !byName.has(nameKey)) {
    byName.set(nameKey, rec);
  }
  const enNameKey = normalizeMemberName(member.en_name);
  if (enNameKey && !byEnName.has(enNameKey)) {
    byEnName.set(enNameKey, rec);
  }
  const surnamePinyin = surnamePinyinFromMemberName(member.name);
  if (enNameKey && surnamePinyin) {
    registerAliasKey(byAlias, `${enNameKey}.${surnamePinyin}`, rec);
    registerAliasKey(
      byAlias,
      normalizeMemberName(`${member.en_name} ${titleCasePinyin(surnamePinyin)}`),
      rec,
    );
  }
}

function lookupMemberByTextKey(key, lookup) {
  if (lookup.byName.has(key)) {
    return lookup.byName.get(key);
  }
  if (lookup.byEnName.has(key)) {
    return lookup.byEnName.get(key);
  }
  if (lookup.byAlias.has(key)) {
    return lookup.byAlias.get(key);
  }
  return null;
}

function isTextMentionKeyBoundary(rest, keyLen) {
  if (rest.length === keyLen) return true;
  const next = rest.charAt(keyLen);
  if (TEXT_MENTION_DELIMITERS.has(next)) return true;
  if (next === " " || next === "\t") return true;
  return false;
}

export function buildTeamLookup(registry) {
  const byUserId = new Map();
  const byName = new Map();
  const byEnName = new Map();
  const byAlias = new Map();

  for (const member of registry.direct_team || []) {
    const rec = { name: member.name, user_id: member.user_id, scope: SCOPE_DIRECT };
    byUserId.set(member.user_id, rec);
    registerMemberLookup(byName, byEnName, byAlias, member, rec);
  }
  for (const member of registry.extended_team || []) {
    const rec = { name: member.name, user_id: member.user_id, scope: SCOPE_EXTENDED };
    if (!byUserId.has(member.user_id)) {
      byUserId.set(member.user_id, rec);
    }
    registerMemberLookup(byName, byEnName, byAlias, member, rec);
  }

  const byNameKeysLongestFirst = [...byName.keys()].sort(
    (a, b) => b.length - a.length,
  );
  const textMentionKeysLongestFirst = [
    ...new Set([...byName.keys(), ...byEnName.keys()]),
  ].sort((a, b) => b.length - a.length);

  return {
    byUserId,
    byName,
    byNameKeysLongestFirst,
    byEnName,
    byAlias,
    textMentionKeysLongestFirst,
  };
}

export function normalizeSender(raw) {
  if (raw == null) {
    return { user_id: null, name: null };
  }
  if (typeof raw === "string") {
    return { user_id: raw, name: null };
  }
  if (typeof raw === "object") {
    const user_id =
      raw.user_id ?? raw.open_id ?? raw.id ?? raw.sender_id ?? null;
    const name = raw.name ?? raw.display_name ?? null;
    return { user_id, name };
  }
  return { user_id: null, name: null };
}

function mentionDedupeKey(candidate) {
  if (candidate.user_id) return `id:${candidate.user_id}`;
  const key = normalizeMemberName(candidate.name);
  if (key) return `name:${key}`;
  return null;
}

function pushMentionCandidate(out, seen, candidate, source) {
  if (!candidate) return;
  const user_id =
    candidate.user_id ??
    candidate.open_id ??
    candidate.id ??
    candidate.key ??
    null;
  const name = candidate.name ?? candidate.display_name ?? null;
  if (!user_id && !name) return;
  const entry = { user_id, name, source };
  const key = mentionDedupeKey(entry);
  if (!key || seen.has(key)) return;
  seen.add(key);
  out.push(entry);
}

function collectMentionArrays(message) {
  const arrays = [];
  if (Array.isArray(message?.mentions)) arrays.push(message.mentions);
  if (Array.isArray(message?.mention_users)) arrays.push(message.mention_users);
  if (message?.content && typeof message.content === "object") {
    if (Array.isArray(message.content.mentions)) {
      arrays.push(message.content.mentions);
    }
  }
  if (Array.isArray(message?.body?.mentions)) arrays.push(message.body.mentions);
  if (Array.isArray(message?.data?.mentions)) arrays.push(message.data.mentions);
  return arrays;
}

function parseContentMentions(message) {
  const content = message?.content;
  if (typeof content !== "string" || !content.trim()) return [];
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.mentions)) {
      return parsed.mentions;
    }
  } catch (_err) {
    return [];
  }
  return [];
}

export function extractMentionsFromMessage(message, text) {
  const out = [];
  const seen = new Set();
  const root = message && typeof message === "object" ? message : {};

  for (const arr of collectMentionArrays(root)) {
    for (const item of arr) {
      if (typeof item === "string") {
        pushMentionCandidate(out, seen, { user_id: item, name: null }, "structured");
      } else if (item && typeof item === "object") {
        pushMentionCandidate(out, seen, item, "structured");
      }
    }
  }

  for (const item of parseContentMentions(root)) {
    if (typeof item === "string") {
      pushMentionCandidate(out, seen, { user_id: item, name: null }, "content_json");
    } else if (item && typeof item === "object") {
      pushMentionCandidate(out, seen, item, "content_json");
    }
  }

  return out;
}

export function matchTeamMember(user_id, name, lookup) {
  if (user_id && lookup.byUserId.has(user_id)) {
    const entry = lookup.byUserId.get(user_id);
    return memberRecord(entry.name, entry.user_id, entry.scope);
  }
  const nameKey = normalizeMemberName(name);
  if (nameKey && lookup.byName.has(nameKey)) {
    const entry = lookup.byName.get(nameKey);
    return memberRecord(entry.name, entry.user_id, entry.scope);
  }
  if (nameKey && lookup.byEnName.has(nameKey)) {
    const entry = lookup.byEnName.get(nameKey);
    return memberRecord(entry.name, entry.user_id, entry.scope);
  }
  if (nameKey && lookup.byAlias.has(nameKey)) {
    const entry = lookup.byAlias.get(nameKey);
    return memberRecord(entry.name, entry.user_id, entry.scope);
  }
  return null;
}

function extractTextMentionNames(text, lookup) {
  const s = String(text || "");
  if (!s.includes(TEXT_MENTION_AT)) return [];
  const found = [];
  const seenNames = new Set();
  const keys = lookup.textMentionKeysLongestFirst || [];

  for (let i = 0; i < s.length; i++) {
    if (s.charAt(i) !== TEXT_MENTION_AT) continue;
    const rest = s.slice(i + 1);
    const restLower = rest.toLowerCase();
    let matched = null;
    for (const key of keys) {
      if (restLower.startsWith(key) && isTextMentionKeyBoundary(restLower, key.length)) {
        matched = lookupMemberByTextKey(key, lookup);
        break;
      }
    }
    if (!matched) continue;
    const dedupe = normalizeMemberName(matched.name);
    if (seenNames.has(dedupe)) continue;
    seenNames.add(dedupe);
    found.push(memberRecord(matched.name, matched.user_id, matched.scope));
  }
  return found;
}

function resolveMentionedMembers(message, lookup, text) {
  const raw = message.raw && typeof message.raw === "object" ? message.raw : message;
  const structured = extractMentionsFromMessage(raw, text);
  const members = [];
  const seenMember = new Set();

  function addMember(m) {
    const key = m.user_id || normalizeMemberName(m.name);
    if (!key || seenMember.has(key)) return;
    seenMember.add(key);
    members.push(m);
  }

  for (const candidate of structured) {
    const matched = matchTeamMember(candidate.user_id, candidate.name, lookup);
    if (matched) addMember(matched);
  }

  for (const matched of extractTextMentionNames(text, lookup)) {
    addMember(matched);
  }

  return members;
}

function p0ProjectsFromRegistry(projectRegistry) {
  const projects = projectRegistry?.projects || {};
  return new Set(
    Object.entries(projects)
      .filter(([, meta]) => meta?.priority === "P0")
      .map(([name]) => name),
  );
}

export function computeTeamRelevanceScore(message, lookup, projectRegistry) {
  const p0 = p0ProjectsFromRegistry(projectRegistry);
  let sender_score = 0;
  let mention_score = 0;
  let project_score = 0;

  const senderScope = message.sender_team_scope;
  if (senderScope === SCOPE_DIRECT) sender_score = 3;
  else if (senderScope === SCOPE_EXTENDED) sender_score = 2;

  const mentionSeen = new Set();
  for (const m of message.mentioned_team_members || []) {
    const key = m.user_id || normalizeMemberName(m.name);
    if (!key || mentionSeen.has(key)) continue;
    mentionSeen.add(key);
    if (m.team_scope === SCOPE_DIRECT) mention_score += 3;
    else if (m.team_scope === SCOPE_EXTENDED) mention_score += 2;
  }

  for (const project of message.matched_projects || []) {
    if (p0.has(project)) {
      project_score = 1;
      break;
    }
  }

  const raw_score = Math.min(30, sender_score + mention_score + project_score);
  return {
    score: raw_score,
    audit: {
      raw_score,
      sender_score,
      mention_score,
      project_score,
    },
  };
}

export function attachTeamAttribution(message, lookup, options = {}) {
  const { projectRegistry = null, includeAudit = false } = options;
  const { user_id, name } = normalizeSender(message.sender);
  message.sender_user_id = user_id;
  message.sender_name = name;

  const senderMatch = matchTeamMember(user_id, name, lookup);
  if (senderMatch) {
    message.sender_team_scope = senderMatch.team_scope;
    message.sender_team_member_name = senderMatch.name;
  } else {
    message.sender_team_scope = SCOPE_UNKNOWN;
    message.sender_team_member_name = null;
  }

  const text = message.text ?? "";
  const mentioned = resolveMentionedMembers(message, lookup, text);
  message.mentioned_team_members = mentioned;
  message.mentioned_direct_team_members = mentioned.filter(
    (m) => m.team_scope === SCOPE_DIRECT,
  );
  message.mentioned_extended_team_members = mentioned.filter(
    (m) => m.team_scope === SCOPE_EXTENDED,
  );
  message.has_team_mention = mentioned.length > 0;

  const { score, audit } = computeTeamRelevanceScore(
    message,
    lookup,
    projectRegistry,
  );
  message.team_relevance_score = score;
  if (includeAudit || projectRegistry) {
    message.team_relevance_audit = audit;
  }

  return message;
}

function bumpMember(map, member) {
  const user_id = member.user_id;
  if (!user_id) return;
  const existing = map.get(user_id);
  if (existing) {
    existing.message_count += 1;
  } else {
    map.set(user_id, {
      name: member.name,
      user_id,
      team_scope: member.team_scope,
      message_count: 1,
    });
  }
}

export function summarizeTeamCoverage(messages) {
  let sender_direct_team_messages_count = 0;
  let sender_extended_team_messages_count = 0;
  let sender_unknown_messages_count = 0;
  let mentioned_direct_team_messages_count = 0;
  let mentioned_extended_team_messages_count = 0;
  let team_relevant_messages_count = 0;

  const bySender = new Map();
  const byMention = new Map();

  for (const message of messages) {
    const scope = message.sender_team_scope || SCOPE_UNKNOWN;
    if (scope === SCOPE_DIRECT) sender_direct_team_messages_count += 1;
    else if (scope === SCOPE_EXTENDED) sender_extended_team_messages_count += 1;
    else sender_unknown_messages_count += 1;

    if ((message.mentioned_direct_team_members || []).length > 0) {
      mentioned_direct_team_messages_count += 1;
    }
    if ((message.mentioned_extended_team_members || []).length > 0) {
      mentioned_extended_team_messages_count += 1;
    }
    if ((message.team_relevance_score || 0) > 0) {
      team_relevant_messages_count += 1;
    }

    if (scope === SCOPE_DIRECT || scope === SCOPE_EXTENDED) {
      bumpMember(bySender, {
        user_id: message.sender_user_id,
        name: message.sender_team_member_name || message.sender_name,
        team_scope: scope,
      });
    }

    const mentionSeen = new Set();
    for (const m of message.mentioned_team_members || []) {
      const key = m.user_id || normalizeMemberName(m.name);
      if (!key || mentionSeen.has(key)) continue;
      mentionSeen.add(key);
      bumpMember(byMention, m);
    }
  }

  const active_team_members_by_sender = [...bySender.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const active_team_members_by_mention = [...byMention.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const top_team_members_by_sender_count = [...bySender.values()].sort(
    (a, b) =>
      b.message_count - a.message_count || a.name.localeCompare(b.name),
  );
  const top_team_members_by_mention_count = [...byMention.values()].sort(
    (a, b) =>
      b.message_count - a.message_count || a.name.localeCompare(b.name),
  );

  return {
    sender_direct_team_messages_count,
    sender_extended_team_messages_count,
    sender_unknown_messages_count,
    mentioned_direct_team_messages_count,
    mentioned_extended_team_messages_count,
    team_relevant_messages_count,
    active_team_members_by_sender,
    active_team_members_by_mention,
    top_team_members_by_sender_count,
    top_team_members_by_mention_count,
    direct_team_messages_count: sender_direct_team_messages_count,
    extended_team_messages_count: sender_extended_team_messages_count,
    unknown_sender_messages_count: sender_unknown_messages_count,
    active_team_members: active_team_members_by_sender,
    top_team_members_by_message_count: top_team_members_by_sender_count,
  };
}
