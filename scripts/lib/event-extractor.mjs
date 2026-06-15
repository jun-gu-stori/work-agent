import crypto from "crypto";

const ACK_PATTERN = new RegExp("^(?:ok|收到|好的|稍等|嗯|\\+1|👍|thumbsup|got it|ack)$", "i");

const EVENT_PATTERNS = {
  release: new RegExp("发布|上线|发版|deploy|release|灰度|开量", "i"),
  blocker: new RegExp("阻塞|blocker|blocked|卡点|卡住", "i"),
  incident: new RegExp("故障|incident|异常|报警|挂了|\soutage", "i"),
  decision: new RegExp("决策|方案定了|确认采用|决定用", "i"),
  action_item: new RegExp("待办|跟进|TODO|next step|action item", "i"),
};

const URL_PATTERN = new RegExp("https?:\\/\\/", "i");

function getP0ProjectNames(projectRegistry) {
  const projects = projectRegistry?.projects || {};
  return new Set(
    Object.entries(projects)
      .filter(([, cfg]) => cfg.priority === "P0")
      .map(([name]) => name),
  );
}

function messageText(message) {
  return String(message?.text ?? "").trim();
}

function isImageOnlyPlaceholder(text) {
  const t = text.trim();
  if (!t) return false;
  return new RegExp("^\\[Image:[^\\]]*\\]$", "i").test(t);
}

export function isLowValueAck(message) {
  const score = message?.team_relevance_score ?? 0;
  if (score > 0) return false;
  if (message?.has_team_mention) return false;
  const matched = message?.matched_projects || [];
  if (matched.length > 0) return false;

  const text = messageText(message);
  if (!text) return true;
  if (text.length <= 8) return true;
  if (ACK_PATTERN.test(text)) return true;
  if (isImageOnlyPlaceholder(text)) return true;
  return false;
}

function countGateSignals(message) {
  let n = 0;
  const scope = message?.sender_team_scope;
  if (scope === "direct_team" || scope === "extended_team") n += 1;
  if (message?.has_team_mention) n += 1;
  if ((message?.matched_projects || []).length > 0) n += 1;
  return n;
}

function isSubstantive(text) {
  if (text.length > 15) return true;
  return URL_PATTERN.test(text);
}

const EVENT_TYPE_PRIORITY = ["incident", "blocker", "release", "decision", "action_item"];

function detectEventType(text) {
  for (const eventType of EVENT_TYPE_PRIORITY) {
    const pattern = EVENT_PATTERNS[eventType];
    if (pattern && pattern.test(text)) return eventType;
  }
  return null;
}

function snippet(text, maxLen = 120) {
  const t = String(text || "").replace(new RegExp("\\s+", "g"), " ").trim();
  if (t.length <= maxLen) return t;
  return t.slice(0, maxLen - 1) + "…";
}

function stableEventId(messageId, eventType) {
  return crypto
    .createHash("sha256")
    .update(messageId + ":" + eventType)
    .digest("hex")
    .slice(0, 16);
}

export function extractEventsConservative(messages, projectRegistry) {
  const extracted = [];
  for (const message of messages || []) {
    if (isLowValueAck(message)) continue;
    const text = messageText(message);
    const eventType = detectEventType(text);
    if (!eventType) continue;
    if (!isSubstantive(text)) continue;
    const gs = countGateSignals(message);
    if (gs < 1) continue;
    let confidence = "medium";
    if (gs > 1) confidence = "high";
    const ts = messageTimestamp(message);
    extracted.push({
      event_id: stableEventId(message.message_id, eventType),
      message_id: message.message_id,
      event_type: eventType,
      confidence,
      text_snippet: snippet(text),
      chat_id: messageChannelId(message),
      group_name: messageChannelName(message),
      channel_name: messageChannelName(message),
      source: message.source ?? null,
      timestamp: ts,
      create_time: ts,
      matched_projects: [...(message.matched_projects || [])],
      team_relevance_score: message.team_relevance_score ?? 0,
      sender_name: message.sender_name ?? null,
    });
  }
  return extracted;
}

export function slimMessage(message) {
  const ts = messageTimestamp(message);
  const channelName = messageChannelName(message);
  return {
    message_id: message.message_id,
    create_time: ts,
    created_at: ts,
    timestamp: ts,
    text: message.text,
    chat_id: messageChannelId(message),
    group_name: channelName,
    channel_name: channelName,
    source: message.source ?? null,
    sender_user_id: message.sender_user_id ?? null,
    sender_name: message.sender_name ?? null,
    sender_team_scope: message.sender_team_scope ?? "unknown",
    mentioned_team_members: message.mentioned_team_members || [],
    has_team_mention: Boolean(message.has_team_mention),
    team_relevance_score: message.team_relevance_score ?? 0,
    matched_projects: message.matched_projects || [],
  };
}

function intersectsP0(matchedProjects, p0Set) {
  return (matchedProjects || []).some((p) => p0Set.has(p));
}

function compareProjectSample(a, b) {
  const scoreA = a.team_relevance_score ?? 0;
  const scoreB = b.team_relevance_score ?? 0;
  const lenA = messageText(a).length;
  const lenB = messageText(b).length;
  if (scoreA !== scoreB) return scoreB - scoreA;
  return lenB - lenA;
}

function activeGroupSortKey(message, p0Set) {
  const score = message.team_relevance_score ?? 0;
  const p0Bonus = intersectsP0(message.matched_projects, p0Set) ? 2 : 0;
  const len = messageText(message).length;
  return score + p0Bonus + len / 10000;
}

function dedupeByMessageId(messages) {
  const seen = new Set();
  const out = [];
  for (const m of messages) {
    if (!m?.message_id || seen.has(m.message_id)) continue;
    seen.add(m.message_id);
    out.push(m);
  }
  return out;
}

function messageChannelId(message) {
  return message?.chat_id ?? message?.channel_id ?? null;
}

function messageTimestamp(message) {
  return message?.create_time ?? message?.created_at ?? null;
}

function messageChannelName(message) {
  return message?.group_name ?? message?.channel_name ?? null;
}

function deriveTopActiveGroups(messages, limit) {
  const lim = typeof limit === "number" ? limit : 10;
  const counts = new Map();
  for (const m of messages || []) {
    const chatId = messageChannelId(m);
    if (!chatId) continue;
    const entry = counts.get(chatId) || {
      chat_id: chatId,
      group_name: m.group_name,
      message_count: 0,
    };
    entry.message_count += 1;
    if (m.group_name) entry.group_name = m.group_name;
    counts.set(chatId, entry);
  }
  return [...counts.values()]
    .sort((a, b) => b.message_count - a.message_count)
    .slice(0, lim);
}

export function buildLlmInput(
  { messages, groups, coverage, window, runDate },
  projectRegistry,
) {
  const allMessages = messages || [];
  const p0Set = getP0ProjectNames(projectRegistry);
  const extracted_events = extractEventsConservative(allMessages, projectRegistry);
  const eventMessageIds = new Set(extracted_events.map((e) => e.message_id));

  let dropped_low_value_ack_count = 0;
  for (const m of allMessages) {
    if (isLowValueAck(m)) dropped_low_value_ack_count += 1;
  }

  const eligible = (m) => !isLowValueAck(m);

  const unclassifiedCandidates = allMessages.filter(
    (m) =>
      eligible(m) &&
      !eventMessageIds.has(m.message_id) &&
      (m.team_relevance_score ?? 0) >= 3,
  );
  unclassifiedCandidates.sort(
    (a, b) => (b.team_relevance_score ?? 0) - (a.team_relevance_score ?? 0),
  );
  const unclassified_high_relevance_messages = dedupeByMessageId(
    unclassifiedCandidates,
  )
    .slice(0, 100)
    .map(slimMessage);

  const projectCandidates = allMessages.filter(
    (m) =>
      eligible(m) &&
      !eventMessageIds.has(m.message_id) &&
      intersectsP0(m.matched_projects, p0Set),
  );
  projectCandidates.sort((a, b) => compareProjectSample(a, b));
  const project_relevant_messages_sample = dedupeByMessageId(projectCandidates)
    .slice(0, 80)
    .map(slimMessage);

  const teamMentionCandidates = allMessages.filter(
    (m) =>
      eligible(m) &&
      !eventMessageIds.has(m.message_id) &&
      (m.has_team_mention ||
        (m.mentioned_team_members || []).length > 0),
  );
  const team_mention_messages_sample = dedupeByMessageId(teamMentionCandidates)
    .slice(0, 80)
    .map(slimMessage);

  const topGroups =
    coverage?.top_active_groups?.length > 0
      ? coverage.top_active_groups
      : deriveTopActiveGroups(allMessages);

  const active_group_samples = [];
  for (const group of topGroups) {
    const chatId = group.chat_id;
    if (!chatId) continue;
    const inGroup = allMessages.filter(
      (m) => messageChannelId(m) === chatId && eligible(m),
    );
    inGroup.sort(
      (a, b) => activeGroupSortKey(b, p0Set) - activeGroupSortKey(a, p0Set),
    );
    const top = dedupeByMessageId(inGroup).slice(0, 3).map(slimMessage);
    active_group_samples.push({
      chat_id: chatId,
      group_name: group.name || group.group_name || top[0]?.group_name || null,
      messages: top,
    });
  }

  return {
    window,
    run_date: runDate,
    extracted_events,
    unclassified_high_relevance_messages,
    project_relevant_messages_sample,
    team_mention_messages_sample,
    active_group_samples,
    llm_input_summary: {
      total_messages: allMessages.length,
      extracted_events_count: extracted_events.length,
      unclassified_high_relevance_count:
        unclassified_high_relevance_messages.length,
      project_sample_count: project_relevant_messages_sample.length,
      team_mention_sample_count: team_mention_messages_sample.length,
      active_groups_sampled: active_group_samples.length,
      dropped_low_value_ack_count,
    },
  };
}
