import {
  feishuCreateTimeToIso,
  normalizeFeishuMessage,
  normalizeSlackMessage,
  toUnifiedMessage,
} from "./message-normalizer.mjs";

export { feishuCreateTimeToIso, normalizeFeishuMessage, normalizeSlackMessage };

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

export function mergeSources({
  runDate,
  feishuSource = null,
  slackSource = null,
  preNormalized = false,
}) {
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
      normalized.push(preNormalized ? msg : toUnifiedMessage(msg, "feishu"));
    }
  }
  if (hasSlack) {
    for (const msg of slackSource.messages || []) {
      normalized.push(preNormalized ? msg : toUnifiedMessage(msg, "slack"));
    }
  }

  const seen = new Set();
  const deduped = [];
  for (const msg of normalized) {
    const id = msg.source + ":" + msg.message_id;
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
