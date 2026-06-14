/**
 * Report quality metrics from analysis input and normalized report.
 */
function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function activeGroupsCount(analysisInput) {
  const input = analysisInput ?? {};
  if (input.coverage?.active_groups_count != null) {
    return Number(input.coverage.active_groups_count) || 0;
  }
  if (input.window?.active_groups_count != null) {
    return Number(input.window.active_groups_count) || 0;
  }
  if (input.audit?.active_groups_sampled != null) {
    return Number(input.audit.active_groups_sampled) || 0;
  }
  return 0;
}

function messagesReadCount(analysisInput) {
  const input = analysisInput ?? {};
  if (input.coverage?.messages_total != null) {
    return Number(input.coverage.messages_total) || 0;
  }
  if (input.audit?.deduped_messages_count != null) {
    return Number(input.audit.deduped_messages_count) || 0;
  }
  return 0;
}

export function computeReportQuality(analysisInput, report) {
  const events = (analysisInput?.events ?? []).length;
  const important = (analysisInput?.important_messages ?? []).length;
  const activeGroups = activeGroupsCount(analysisInput);

  const coverage_score = Math.round(
    (Math.min(events, 50) / 50) * 40 +
      (Math.min(important, 80) / 80) * 30 +
      (Math.min(activeGroups, 10) / 10) * 30,
  );

  const sections = report?.sections ?? {};
  const projectNames = [];
  for (const item of sections.project_progress ?? []) {
    projectNames.push(item.project);
  }
  for (const item of sections.risks_blockers ?? []) {
    projectNames.push(item.project);
  }

  const memberNames = [];
  for (const item of sections.direct_team_activity ?? []) {
    memberNames.push(item.member_name);
  }
  for (const item of sections.extended_team_activity ?? []) {
    memberNames.push(item.member_name);
  }

  return {
    active_groups_count: activeGroups,
    messages_read: messagesReadCount(analysisInput),
    events_used: events,
    important_messages_used: important,
    projects_detected: uniqueSorted(projectNames),
    team_members_detected: uniqueSorted(memberNames),
    coverage_score,
  };
}
