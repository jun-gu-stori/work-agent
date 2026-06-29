import { attachTeamAttribution } from "./team-attribution.mjs";
import { matchProjects } from "./project-matcher.mjs";

const FEISHU_TZ_SUFFIX = "+08:00";

export function feishuCreateTimeToIso(createTime) {
  if (createTime == null || createTime === "") return null;
  const s = String(createTime).trim();
  const space = s.indexOf(" ");
  if (space <= 0) return null;
  const datePart = s.slice(0, space);
  const timePart = s.slice(space + 1).trim();
  if (datePart.length !== 10 || datePart[4] !== "-" || datePart[7] !== "-") return null;
  const tp = timePart.split(":");
  if (tp.length < 2 || tp.length > 3) return null;
  const hh = tp[0];
  const mm = tp[1];
  const ss = tp[2] != null ? tp[2] : "00";
  if (hh.length !== 2 || mm.length !== 2) return null;
  return datePart + "T" + hh + ":" + mm + ":" + ss + FEISHU_TZ_SUFFIX;
}

export function isUnifiedMessage(msg) {
  return msg != null && msg.source != null && Object.prototype.hasOwnProperty.call(msg, "created_at");
}

export function normalizeFeishuMessage(raw) {
  if (isUnifiedMessage(raw) && raw.source === "feishu") {
    if (raw.create_time != null && raw.create_time !== "") {
      const { created_at: _createdAt, ...rest } = raw;
      return normalizeFeishuMessage({ ...rest, create_time: raw.create_time });
    }
    return raw;
  }
  const createTime = raw.create_time ?? raw.created_at;
  return {
    source: "feishu",
    message_id: raw.message_id,
    created_at: feishuCreateTimeToIso(createTime) ?? (typeof createTime === "string" && createTime.includes("T") ? createTime : null),
    text: raw.text ?? "",
    channel_id: raw.chat_id ?? raw.channel_id ?? null,
    channel_name: raw.group_name ?? raw.channel_name ?? null,
    sender_user_id: raw.sender_user_id ?? raw.sender?.id ?? null,
    sender_name: raw.sender_name ?? raw.sender?.name ?? null,
    thread_ts: null,
    matched_projects: raw.matched_projects || [],
    sender_team_scope: raw.sender_team_scope ?? "unknown",
    mentioned_team_members: raw.mentioned_team_members || [],
    team_relevance_score: raw.team_relevance_score ?? 0,
  };
}

export function normalizeSlackMessage(raw) {
  if (isUnifiedMessage(raw) && raw.source === "slack") {
    return raw;
  }
  return {
    source: "slack",
    message_id: raw.message_id,
    created_at: raw.created_at ?? raw.timestamp ?? null,
    text: raw.text ?? "",
    channel_id: raw.channel_id ?? null,
    channel_name: raw.channel_name ?? null,
    sender_user_id: raw.sender_user_id ?? raw.sender_id ?? null,
    sender_name: raw.sender_name ?? null,
    thread_ts: raw.thread_ts ?? raw.thread_id ?? null,
    matched_projects: raw.matched_projects || [],
    sender_team_scope: raw.sender_team_scope ?? "unknown",
    mentioned_team_members: raw.mentioned_team_members || [],
    team_relevance_score: raw.team_relevance_score ?? 0,
  };
}

export function toUnifiedMessage(raw, source) {
  if (source === "feishu") return normalizeFeishuMessage(raw);
  if (source === "slack") return normalizeSlackMessage(raw);
  if (isUnifiedMessage(raw)) return raw;
  throw new Error("unknown_message_source:" + String(source));
}

export function normalizeFeishuSource(feishuSource) {
  const meta = {
    window: feishuSource?.window || {},
    groups: feishuSource?.groups || [],
    coverage: feishuSource?.coverage || {},
  };
  const messages = (feishuSource?.messages || []).map((m) => toUnifiedMessage(m, "feishu"));
  return { messages, meta };
}

export function applySlackAttribution(records, matcherState, teamLookup, projectRegistry) {
  const { matchers, caseSensitive } = matcherState;
  return records.map((rec) => {
    if (rec.source !== "slack") return rec;
    const draft = {
      sender: { user_id: rec.sender_id ?? rec.sender_user_id, name: rec.sender_name },
      text: rec.text || "",
    };
    attachTeamAttribution(draft, teamLookup, { projectRegistry });
    const matched_projects = matchProjects(draft.text, matchers, caseSensitive);
    return {
      ...rec,
      matched_projects,
      sender_team_scope: draft.sender_team_scope ?? "unknown",
      mentioned_team_members: draft.mentioned_team_members || [],
      team_relevance_score: draft.team_relevance_score ?? 0,
    };
  });
}

export function slackJsonlRecordToInternal(record) {
  if (record == null) return record;
  if (record.source !== "slack") return record;
  return {
    source: "slack",
    channel_id: record.channel_id ?? null,
    channel_name: record.channel_name ?? null,
    message_id: record.message_id,
    created_at: record.timestamp ?? record.created_at ?? null,
    sender_user_id: record.sender_id ?? record.sender_user_id ?? null,
    sender_name: record.sender_name ?? null,
    text: record.text ?? "",
    thread_ts: record.thread_id ?? record.thread_ts ?? null,
    matched_projects: record.matched_projects || record.raw?.matched_projects || [],
    sender_team_scope: record.sender_team_scope ?? record.raw?.sender_team_scope ?? "unknown",
    mentioned_team_members:
      record.mentioned_team_members || record.raw?.mentioned_team_members || [],
    team_relevance_score:
      record.team_relevance_score ?? record.raw?.team_relevance_score ?? 0,
  };
}

export function normalizeSlackRecords(records, { matcherState, teamLookup, projectRegistry }) {
  const attributedRecords = applySlackAttribution(
    records || [],
    matcherState,
    teamLookup,
    projectRegistry,
  );
  const messages = attributedRecords
    .filter((r) => r.source === "slack")
    .map((r) => normalizeSlackMessage(slackJsonlRecordToInternal(r)));
  return { messages, attributedRecords };
}
