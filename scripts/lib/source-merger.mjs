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

export function normalizeFeishuMessage(raw) {
  return {
    source: "feishu",
    message_id: raw.message_id,
    created_at: feishuCreateTimeToIso(raw.create_time),
    text: raw.text ?? "",
    channel_id: raw.chat_id ?? null,
    channel_name: raw.group_name ?? null,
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
  return {
    source: "slack",
    message_id: raw.message_id,
    created_at: raw.created_at ?? null,
    text: raw.text ?? "",
    channel_id: raw.channel_id ?? null,
    channel_name: raw.channel_name ?? null,
    sender_user_id: raw.sender_user_id ?? null,
    sender_name: raw.sender_name ?? null,
    thread_ts: raw.thread_ts ?? null,
    matched_projects: raw.matched_projects || [],
    sender_team_scope: raw.sender_team_scope ?? "unknown",
    mentioned_team_members: raw.mentioned_team_members || [],
    team_relevance_score: raw.team_relevance_score ?? 0,
  };
}

function pickWindow(feishuSource, slackSource) {
  if (feishuSource?.window) return feishuSource.window;
  if (slackSource?.window) return slackSource.window;
  return {};
}

function countMatchedProjects(messages) {
  return messages.filter((m) => (m.matched_projects || []).length > 0).length;
}

function countTeamRelevant(messages) {
  return messages.filter((m) => (m.team_relevance_score || 0) > 0).length;
}

function sourceMeta(present, messagesCount, coverage, warning) {
  const meta = {
    present,
    messages_count: messagesCount,
    coverage: coverage || {},
  };
  if (warning) meta.warning = warning;
  return meta;
}

export function mergeSources({ runDate, feishuSource = null, slackSource = null }) {
  const hasFeishu = feishuSource != null;
  const hasSlack = slackSource != null;

  if (!hasFeishu && !hasSlack) {
    const err = new Error("no_sources_present");
    err.code = "no_sources_present";
    throw err;
  }

  const warnings = [];
  const sources = {
    feishu: sourceMeta(
      hasFeishu,
      hasFeishu ? (feishuSource.messages || []).length : 0,
      hasFeishu ? feishuSource.coverage : {},
      hasFeishu ? undefined : "feishu_source_missing",
    ),
    slack: sourceMeta(
      hasSlack,
      hasSlack ? (slackSource.messages || []).length : 0,
      hasSlack ? slackSource.coverage : {},
      hasSlack ? undefined : "slack_source_missing",
    ),
  };

  if (!hasFeishu) warnings.push("feishu_source_missing");
  if (!hasSlack) warnings.push("slack_source_missing");

  const normalized = [];
  if (hasFeishu) {
    for (const msg of feishuSource.messages || []) {
      normalized.push(normalizeFeishuMessage(msg));
    }
  }
  if (hasSlack) {
    for (const msg of slackSource.messages || []) {
      normalized.push(normalizeSlackMessage(msg));
    }
  }

  const seen = new Set();
  const deduped = [];
  for (const msg of normalized) {
    const id = msg.message_id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deduped.push(msg);
  }

  deduped.sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : Number.POSITIVE_INFINITY;
    const tb = b.created_at ? Date.parse(b.created_at) : Number.POSITIVE_INFINITY;
    if (ta !== tb) return ta - tb;
    return String(a.message_id).localeCompare(String(b.message_id));
  });

  const messagesBySource = { feishu: 0, slack: 0 };
  for (const msg of deduped) {
    if (msg.source === "feishu") messagesBySource.feishu += 1;
    else if (msg.source === "slack") messagesBySource.slack += 1;
  }

  const sourcesPresent = [];
  if (hasFeishu) sourcesPresent.push("feishu");
  if (hasSlack) sourcesPresent.push("slack");

  const feishuCoverage = hasFeishu ? feishuSource.coverage || {} : {};
  const slackCoverage = hasSlack ? slackSource.coverage || {} : {};

  const coverage = {
    sources_present: sourcesPresent,
    total_messages: deduped.length,
    messages_by_source: messagesBySource,
    matched_project_messages_count: countMatchedProjects(deduped),
    team_relevant_messages_count: countTeamRelevant(deduped),
    active_groups_count: feishuCoverage.active_groups_count ?? 0,
    active_channels_count: slackCoverage.active_channels_count ?? 0,
  };

  return {
    run_date: runDate,
    window: pickWindow(feishuSource, slackSource),
    sources,
    messages: deduped,
    coverage,
    warnings,
  };
}
