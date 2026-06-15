export const DEFAULT_COMPACT_OPTIONS = {
  max_chars_total: 120000,
  max_chars_events: 60000,
  max_chars_important_messages: 40000,
  max_chars_sections: 20000,
  max_events: 50,
  max_important_messages: 80,
  max_evidence_per_event: 2,
  max_chars_per_message: 350,
  max_chars_per_evidence: 220,
};

const EVENT_TYPE_BONUS = {
  incident: 500,
  blocker: 450,
  risk: 400,
  action_item: 350,
  release: 300,
  decision: 250,
  progress: 150,
  question: 100,
  other: 50,
};

const PRIORITY_SCORE = { P0: 300, P1: 200, P2: 100 };
const WS = new RegExp("\\s+", "g");

const TIER_BONUS = {
  group_rep: 1000,
  p0: 100,
  team_mention: 50,
  team_high: 25,
};

function truncate(text, maxLen) {
  const t = String(text ?? "").replace(WS, " ").trim();
  if (t.length <= maxLen) return t;
  return t.slice(0, maxLen - 1) + "…";
}

function parseCreateTime(createTime) {
  if (createTime == null) return null;
  if (typeof createTime === "number" && Number.isFinite(createTime)) {
    return createTime < 1e12 ? createTime * 1000 : createTime;
  }
  const parsed = Date.parse(String(createTime));
  return Number.isNaN(parsed) ? null : parsed;
}

function buildPriorityMap(projectRegistry) {
  const map = new Map();
  const projects = projectRegistry?.projects || {};
  for (const [name, cfg] of Object.entries(projects)) {
    map.set(name, PRIORITY_SCORE[cfg?.priority] ?? 0);
  }
  return map;
}

function maxProjectScore(matchedProjects, priorityMap) {
  let max = 0;
  for (const p of matchedProjects || []) {
    const s = priorityMap.get(p) ?? 0;
    if (s > max) max = s;
  }
  return max;
}

function isP0Matched(msg, projectRegistry) {
  const projects = projectRegistry?.projects || {};
  for (const p of msg.matched_projects || []) {
    if (projects[p]?.priority === "P0") return true;
  }
  return false;
}

function computeRecencyBounds(messages) {
  let min = Infinity;
  let max = -Infinity;
  for (const m of messages) {
    const ts = parseCreateTime(m.create_time);
    if (ts == null) continue;
    if (ts < min) min = ts;
    if (ts > max) max = ts;
  }
  if (!Number.isFinite(min) || min === max) return null;
  return { min, max };
}

function recencyBonus(createTime, bounds) {
  const ts = parseCreateTime(createTime);
  if (ts == null || !bounds) return 0;
  return Math.round(((ts - bounds.min) / (bounds.max - bounds.min)) * 100);
}

export function toTraceRecord(msgOrEvent, maxCharsPerMessage) {
  const textSource =
    msgOrEvent.text ??
    msgOrEvent.text_snippet ??
    msgOrEvent.body ??
    "";
  return {
    message_id: msgOrEvent.message_id,
    chat_id: msgOrEvent.chat_id ?? null,
    group_name: msgOrEvent.group_name ?? null,
    sender_name: msgOrEvent.sender_name ?? null,
    sender_team_scope: msgOrEvent.sender_team_scope ?? "unknown",
    mentioned_team_members: msgOrEvent.mentioned_team_members || [],
    matched_projects: [...(msgOrEvent.matched_projects || [])],
    created_at: msgOrEvent.create_time ?? msgOrEvent.created_at ?? msgOrEvent.timestamp ?? null,
    timestamp: msgOrEvent.timestamp ?? msgOrEvent.create_time ?? msgOrEvent.created_at ?? null,
    source: msgOrEvent.source ?? null,
    channel_name: msgOrEvent.channel_name ?? msgOrEvent.group_name ?? null,
    text_snippet: truncate(textSource, maxCharsPerMessage),
  };
}

function mergeMessageRecords(existing, incoming) {
  if (!existing) return { ...incoming };
  const out = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined || value === null) continue;
    if (key === "matched_projects" && Array.isArray(value) && value.length) {
      out.matched_projects = [...new Set([...(out.matched_projects || []), ...value])];
      continue;
    }
    if (key === "mentioned_team_members" && Array.isArray(value) && value.length) {
      out.mentioned_team_members = value;
      continue;
    }
    if (out[key] == null || out[key] === "" || out[key] === "unknown") {
      out[key] = value;
    }
  }
  return out;
}

function eventToMessageRecord(event) {
  const ts = event.timestamp ?? event.create_time ?? event.created_at ?? null;
  const channelName = event.channel_name ?? event.group_name ?? null;
  return {
    message_id: event.message_id,
    chat_id: event.chat_id,
    group_name: event.group_name ?? channelName,
    channel_name: channelName,
    source: event.source ?? null,
    timestamp: ts,
    sender_name: event.sender_name,
    sender_team_scope: event.sender_team_scope ?? "unknown",
    mentioned_team_members: event.mentioned_team_members || [],
    matched_projects: event.matched_projects || [],
    create_time: ts,
    text: event.text,
    text_snippet: event.text_snippet,
    team_relevance_score: event.team_relevance_score ?? 0,
    has_team_mention: event.has_team_mention,
  };
}

function collectSourceMessages(llmInput) {
  let count = 0;
  const lists = [
    llmInput.unclassified_high_relevance_messages,
    llmInput.project_relevant_messages_sample,
    llmInput.team_mention_messages_sample,
    (llmInput.active_group_samples || []).flatMap((g) => g.messages || []),
  ];
  for (const list of lists) count += (list || []).length;
  count += (llmInput.extracted_events || []).length;
  return count;
}

function scoreMessage(msg, priorityMap, bounds, eventType = null) {
  const projectScore = maxProjectScore(msg.matched_projects, priorityMap);
  const eventBonus = eventType
    ? (EVENT_TYPE_BONUS[eventType] ?? EVENT_TYPE_BONUS.other)
    : 0;
  const teamScore = (msg.team_relevance_score ?? 0) * 10;
  const recency = recencyBonus(msg.create_time, bounds);
  return projectScore + eventBonus + teamScore + recency;
}

function hasDirectTeamSignal(msg) {
  if (msg.sender_team_scope === "direct_team") return true;
  if ((msg.mentioned_direct_team_members || []).length > 0) return true;
  return (msg.mentioned_team_members || []).some((m) => m.team_scope === "direct_team");
}

function hasExtendedTeamSignal(msg) {
  if (msg.sender_team_scope === "extended_team") return true;
  if ((msg.mentioned_extended_team_members || []).length > 0) return true;
  return (msg.mentioned_team_members || []).some((m) => m.team_scope === "extended_team");
}

function classifyTeamSection(msg) {
  if (hasDirectTeamSignal(msg)) return "direct_team";
  if (hasExtendedTeamSignal(msg)) return "extended_team";
  if (
    (msg.sender_team_scope === "unknown" || msg.sender_team_scope == null) &&
    (msg.matched_projects || []).length > 0
  ) {
    return "unknown_but_project_relevant";
  }
  return null;
}

function deriveMinimalCoverage(llmInput) {
  const summary = llmInput.llm_input_summary || {};
  return {
    total_messages: summary.total_messages ?? null,
    extracted_events_count: summary.extracted_events_count ?? null,
    active_groups_sampled: summary.active_groups_sampled ?? null,
  };
}

function buildEvidence(
  primaryId,
  chatId,
  dedupeMap,
  rankedMessageIds,
  maxEvidencePerEvent,
  toEvidenceTrace,
) {
  const evidence = [];
  const limit = Math.max(0, maxEvidencePerEvent);
  let added = 0;
  for (const mid of rankedMessageIds) {
    if (added >= limit) break;
    if (mid === primaryId) continue;
    const msg = dedupeMap.get(mid);
    if (!msg || msg.chat_id !== chatId) continue;
    evidence.push(toEvidenceTrace(msg));
    added += 1;
  }
  return evidence;
}

function resolveGroupSources(llmInput, sourceCoverage) {
  if ((llmInput.active_group_samples || []).length > 0) {
    return llmInput.active_group_samples.map((g) => ({
      chat_id: g.chat_id,
      group_name: g.group_name,
    }));
  }
  return (sourceCoverage?.top_active_groups || []).map((g) => ({
    chat_id: g.chat_id,
    group_name: g.name || g.group_name,
    message_count: g.message_count,
  }));
}

function isTeamMentionMessage(msg) {
  if (msg.has_team_mention) return true;
  return (msg.mentioned_team_members || []).length > 0;
}

function selectImportantCandidates(
  allMessages,
  primaryEventMessageIds,
  groupSources,
  projectRegistry,
  priorityMap,
  recencyBounds,
) {
  const candidates = new Map();

  function addCandidate(msg, tier) {
    if (!msg?.message_id) return;
    if (primaryEventMessageIds.has(msg.message_id)) return;
    const existing = candidates.get(msg.message_id);
    if (existing) {
      existing.tiers.add(tier);
    } else {
      candidates.set(msg.message_id, { msg, tiers: new Set([tier]) });
    }
  }

  for (const msg of allMessages) {
    if ((msg.team_relevance_score ?? 0) >= 3) addCandidate(msg, "team_high");
    if (isP0Matched(msg, projectRegistry)) addCandidate(msg, "p0");
    if (isTeamMentionMessage(msg)) addCandidate(msg, "team_mention");
  }

  for (const g of groupSources) {
    const chatId = g.chat_id;
    const pool = allMessages.filter(
      (m) => (m.chat_id ?? m.channel_id) === chatId && !primaryEventMessageIds.has(m.message_id),
    );
    if (!pool.length) continue;
    pool.sort(
      (a, b) =>
        scoreMessage(b, priorityMap, recencyBounds) -
        scoreMessage(a, priorityMap, recencyBounds),
    );
    addCandidate(pool[0], "group_rep");
  }

  return [...candidates.values()]
    .map(({ msg, tiers }) => {
      let bonus = 0;
      for (const tier of tiers) bonus += TIER_BONUS[tier] ?? 0;
      return {
        msg,
        score: scoreMessage(msg, priorityMap, recencyBounds) + bonus,
      };
    })
    .sort((a, b) => b.score - a.score);
}

function slimRefFromEvent(ev) {
  return {
    event_id: ev.event_id,
    message_id: ev.message_id,
    text_snippet: truncate(ev.text_snippet, 80),
  };
}

function slimRefFromMessage(msg) {
  const ts = msg.timestamp ?? msg.create_time ?? msg.created_at ?? null;
  return {
    event_id: null,
    message_id: msg.message_id,
    text_snippet: truncate(msg.text_snippet ?? msg.text, 80),
    source: msg.source ?? null,
    timestamp: ts,
    channel_name: msg.channel_name ?? msg.group_name ?? null,
  };
}

function emptyTeamSectionsIds() {
  return {
    direct_team: { event_ids: [], message_ids: [] },
    extended_team: { event_ids: [], message_ids: [] },
    unknown_but_project_relevant: { event_ids: [], message_ids: [] },
  };
}

function buildProjectSectionsLevel0(outputEvents, outputImportant) {
  const project_sections = {};
  function ensure(name) {
    if (!project_sections[name]) project_sections[name] = { events: [], messages: [] };
    return project_sections[name];
  }
  for (const ev of outputEvents) {
    for (const project of ev.matched_projects || []) {
      ensure(project).events.push(slimRefFromEvent(ev));
    }
  }
  for (const msg of outputImportant) {
    for (const project of msg.matched_projects || []) {
      ensure(project).messages.push(slimRefFromMessage(msg));
    }
  }
  return project_sections;
}

function buildTeamSectionsLevel0(outputEvents, outputImportant, dedupeMap) {
  const team_sections = {
    direct_team: { events: [], messages: [] },
    extended_team: { events: [], messages: [] },
    unknown_but_project_relevant: { events: [], messages: [] },
  };
  for (const ev of outputEvents) {
    const raw = dedupeMap.get(ev.message_id) || ev;
    const section = classifyTeamSection(raw);
    if (section) team_sections[section].events.push(slimRefFromEvent(ev));
  }
  for (const msg of outputImportant) {
    const raw = dedupeMap.get(msg.message_id) || msg;
    const section = classifyTeamSection(raw);
    if (section) team_sections[section].messages.push(slimRefFromMessage(msg));
  }
  return team_sections;
}

function buildProjectSectionsIdsOnly(outputEvents, outputImportant) {
  const project_sections = {};
  function ensure(name) {
    if (!project_sections[name]) {
      project_sections[name] = { event_ids: [], message_ids: [] };
    }
    return project_sections[name];
  }
  for (const ev of outputEvents) {
    for (const project of ev.matched_projects || []) {
      ensure(project).event_ids.push(ev.event_id);
    }
  }
  for (const msg of outputImportant) {
    for (const project of msg.matched_projects || []) {
      ensure(project).message_ids.push(msg.message_id);
    }
  }
  return project_sections;
}

function buildTeamSectionsIdsOnly(outputEvents, outputImportant, dedupeMap) {
  const team_sections = emptyTeamSectionsIds();
  for (const ev of outputEvents) {
    const raw = dedupeMap.get(ev.message_id) || ev;
    const section = classifyTeamSection(raw);
    if (section) team_sections[section].event_ids.push(ev.event_id);
  }
  for (const msg of outputImportant) {
    const raw = dedupeMap.get(msg.message_id) || msg;
    const section = classifyTeamSection(raw);
    if (section) team_sections[section].message_ids.push(msg.message_id);
  }
  return team_sections;
}

function buildActiveGroupDigestLevel1(
  groupSources,
  allMessages,
  outputEvents,
  outputImportant,
  sourceCoverage,
  digestTopMessages,
) {
  const coverageTop = new Map(
    (sourceCoverage?.top_active_groups || []).map((g) => [g.chat_id, g]),
  );

  return groupSources.map((g) => {
    const chatId = g.chat_id;
    const poolMsgs = allMessages.filter((m) => m.chat_id === chatId);
    const projects = new Set();
    for (const m of poolMsgs) {
      for (const p of m.matched_projects || []) projects.add(p);
    }
    const cov = coverageTop.get(chatId);
    const message_count =
      cov?.message_count ?? g.message_count ?? poolMsgs.length;

    const top_events = outputEvents
      .filter((e) => e.chat_id === chatId)
      .slice(0, 3)
      .map((e) => e.event_id);

    const top_messages = outputImportant
      .filter((m) => m.chat_id === chatId)
      .slice(0, digestTopMessages)
      .map((m) => m.message_id);

    return {
      chat_id: chatId,
      group_name: g.group_name || cov?.name || poolMsgs[0]?.group_name || null,
      message_count,
      matched_projects: [...projects],
      top_events,
      top_messages,
    };
  });
}

function buildActiveGroupDigestLevel2(
  groupSources,
  allMessages,
  outputEvents,
  outputImportant,
  sourceCoverage,
) {
  const coverageTop = new Map(
    (sourceCoverage?.top_active_groups || []).map((g) => [g.chat_id, g]),
  );

  return groupSources.map((g) => {
    const chatId = g.chat_id;
    const poolMsgs = allMessages.filter((m) => m.chat_id === chatId);
    const projects = new Set();
    for (const m of poolMsgs) {
      for (const p of m.matched_projects || []) projects.add(p);
    }
    const cov = coverageTop.get(chatId);
    const message_count =
      cov?.message_count ?? g.message_count ?? poolMsgs.length;

    const top_events = outputEvents
      .filter((e) => e.chat_id === chatId)
      .slice(0, 2)
      .map((e) => e.event_id);

    const top_message_ids = outputImportant
      .filter((m) => m.chat_id === chatId)
      .slice(0, 2)
      .map((m) => m.message_id);

    return {
      chat_id: chatId,
      group_name: g.group_name || cov?.name || poolMsgs[0]?.group_name || null,
      message_count,
      matched_projects: [...projects],
      top_events,
      top_message_ids,
    };
  });
}

function buildSectionsAtLevel(
  level,
  outputEvents,
  outputImportant,
  dedupeMap,
  groupSources,
  allMessages,
  sourceCoverage,
) {
  if (level === 0) {
    return {
      project_sections: buildProjectSectionsLevel0(outputEvents, outputImportant),
      team_sections: buildTeamSectionsLevel0(outputEvents, outputImportant, dedupeMap),
      active_group_digest: buildActiveGroupDigestLevel1(
        groupSources,
        allMessages,
        outputEvents,
        outputImportant,
        sourceCoverage,
        2,
      ),
    };
  }
  if (level === 1) {
    return {
      project_sections: buildProjectSectionsIdsOnly(outputEvents, outputImportant),
      team_sections: buildTeamSectionsIdsOnly(outputEvents, outputImportant, dedupeMap),
      active_group_digest: buildActiveGroupDigestLevel1(
        groupSources,
        allMessages,
        outputEvents,
        outputImportant,
        sourceCoverage,
        3,
      ),
    };
  }
  return {
    project_sections: {},
    team_sections: emptyTeamSectionsIds(),
    active_group_digest: buildActiveGroupDigestLevel2(
      groupSources,
      allMessages,
      outputEvents,
      outputImportant,
      sourceCoverage,
    ),
  };
}

function measureSectionsPayload(payload) {
  return JSON.stringify(payload).length;
}

function buildSectionsWithinBudget(
  outputEvents,
  outputImportant,
  dedupeMap,
  groupSources,
  allMessages,
  sourceCoverage,
  maxCharsSections,
) {
  let level = 1;
  let payload = buildSectionsAtLevel(
    level,
    outputEvents,
    outputImportant,
    dedupeMap,
    groupSources,
    allMessages,
    sourceCoverage,
  );
  let chars_sections = measureSectionsPayload(payload);

  if (chars_sections > maxCharsSections) {
    level = 2;
    payload = buildSectionsAtLevel(
      level,
      outputEvents,
      outputImportant,
      dedupeMap,
      groupSources,
      allMessages,
      sourceCoverage,
    );
    chars_sections = measureSectionsPayload(payload);
  }

  return { ...payload, chars_sections, sections_compaction_level: level };
}

function sumJsonChars(items) {
  let total = 0;
  for (const item of items) total += JSON.stringify(item).length;
  return total;
}

function enforceMaxCharsTotal(
  opts,
  outputEvents,
  outputImportant,
  chars_events,
  dedupeMap,
  groupSources,
  allMessages,
  sourceCoverage,
  auditFlags,
) {
  let chars_important_messages = sumJsonChars(outputImportant);
  let sectionBuild = buildSectionsWithinBudget(
    outputEvents,
    outputImportant,
    dedupeMap,
    groupSources,
    allMessages,
    sourceCoverage,
    opts.max_chars_sections,
  );
  let chars_sections = sectionBuild.chars_sections;
  let estimated_chars = chars_events + chars_important_messages + chars_sections;

  while (estimated_chars > opts.max_chars_total && outputImportant.length > 0) {
    outputImportant.pop();
    chars_important_messages = sumJsonChars(outputImportant);
    auditFlags.importantTruncated = true;
    if (!auditFlags.truncatedReason) {
      auditFlags.truncatedReason = "max_chars_total_exceeded";
    }
    sectionBuild = buildSectionsWithinBudget(
      outputEvents,
      outputImportant,
      dedupeMap,
      groupSources,
      allMessages,
      sourceCoverage,
      opts.max_chars_sections,
    );
    chars_sections = sectionBuild.chars_sections;
    estimated_chars = chars_events + chars_important_messages + chars_sections;
  }

  return {
    outputImportant,
    chars_important_messages,
    sectionBuild,
    chars_sections,
    estimated_chars,
  };
}

export function compactAnalysisInput(llmInput, options = {}, projectRegistry = {}, sourceCoverage) {
  const opts = { ...DEFAULT_COMPACT_OPTIONS, ...options };
  const priorityMap = buildPriorityMap(projectRegistry);
  const dedupeMap = new Map();

  for (const event of llmInput.extracted_events || []) {
    const rec = eventToMessageRecord(event);
    dedupeMap.set(
      event.message_id,
      mergeMessageRecords(dedupeMap.get(event.message_id), rec),
    );
  }

  const activeGroupMessages = (llmInput.active_group_samples || []).flatMap(
    (g) => g.messages || [],
  );
  const messageBuckets = [
    llmInput.unclassified_high_relevance_messages,
    llmInput.project_relevant_messages_sample,
    llmInput.team_mention_messages_sample,
    activeGroupMessages,
  ];
  for (const list of messageBuckets) {
    for (const msg of list || []) {
      if (!msg?.message_id) continue;
      dedupeMap.set(msg.message_id, mergeMessageRecords(dedupeMap.get(msg.message_id), msg));
    }
  }

  const allMessages = [...dedupeMap.values()];
  const recencyBounds = computeRecencyBounds(allMessages);
  const toTrace = (m) => toTraceRecord(m, opts.max_chars_per_message);
  const toEvidenceTrace = (m) => toTraceRecord(m, opts.max_chars_per_evidence);

  const primaryEventMessageIds = new Set(
    (llmInput.extracted_events || []).map((e) => e.message_id),
  );

  const rankedMessageIds = [...dedupeMap.keys()].sort((a, b) => {
    const sa = scoreMessage(dedupeMap.get(a), priorityMap, recencyBounds);
    const sb = scoreMessage(dedupeMap.get(b), priorityMap, recencyBounds);
    return sb - sa;
  });

  const rankedEvents = (llmInput.extracted_events || [])
    .map((event) => {
      const msg = dedupeMap.get(event.message_id) || eventToMessageRecord(event);
      return {
        event,
        msg,
        score: scoreMessage(msg, priorityMap, recencyBounds, event.event_type),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.max_events);

  const groupSources = resolveGroupSources(llmInput, sourceCoverage);

  const rankedImportant = selectImportantCandidates(
    allMessages,
    primaryEventMessageIds,
    groupSources,
    projectRegistry,
    priorityMap,
    recencyBounds,
  );

  let chars_events = 0;
  let truncatedReason = null;
  let eventsTruncated = false;
  let importantTruncated = false;
  const outputEvents = [];
  const outputImportant = [];

  for (const { event, msg } of rankedEvents) {
    const trace = toTrace(msg);
    const evidence = buildEvidence(
      event.message_id,
      msg.chat_id,
      dedupeMap,
      rankedMessageIds,
      opts.max_evidence_per_event,
      toEvidenceTrace,
    );
    const eventOut = {
      event_id: event.event_id,
      event_type: event.event_type,
      confidence: event.confidence,
      ...trace,
      evidence,
    };
    const size = JSON.stringify(eventOut).length;
    if (chars_events + size > opts.max_chars_events) {
      eventsTruncated = true;
      if (!truncatedReason) truncatedReason = "char_budget_exceeded_after_events";
      break;
    }
    chars_events += size;
    outputEvents.push(eventOut);
  }

  const sourceEventCount = (llmInput.extracted_events || []).length;
  if (sourceEventCount > outputEvents.length) {
    eventsTruncated = true;
    if (!truncatedReason) truncatedReason = "max_events_or_char_budget_events";
  }

  for (const { msg } of rankedImportant) {
    if (outputImportant.length >= opts.max_important_messages) {
      importantTruncated = true;
      if (!truncatedReason) truncatedReason = "max_important_messages_reached";
      break;
    }
    const trace = toTrace(msg);
    const size = JSON.stringify(trace).length;
    const chars_important_so_far = sumJsonChars(outputImportant);
    if (chars_important_so_far + size > opts.max_chars_important_messages) {
      importantTruncated = true;
      if (!truncatedReason) truncatedReason = "char_budget_exceeded_after_important_messages";
      break;
    }
    outputImportant.push(trace);
  }

  if (rankedImportant.length > outputImportant.length) {
    importantTruncated = true;
  }

  const auditFlags = { importantTruncated, truncatedReason };
  const totalResult = enforceMaxCharsTotal(
    opts,
    outputEvents,
    outputImportant,
    chars_events,
    dedupeMap,
    groupSources,
    allMessages,
    sourceCoverage,
    auditFlags,
  );

  importantTruncated = auditFlags.importantTruncated;
  truncatedReason = auditFlags.truncatedReason;

  const sectionBuild = totalResult.sectionBuild;
  const chars_important_messages = totalResult.chars_important_messages;
  const chars_sections = totalResult.chars_sections;
  const estimated_chars = totalResult.estimated_chars;

  return {
    window: llmInput.window,
    coverage: sourceCoverage || deriveMinimalCoverage(llmInput),
    events: outputEvents,
    important_messages: totalResult.outputImportant,
    project_sections: sectionBuild.project_sections,
    team_sections: sectionBuild.team_sections,
    active_group_digest: sectionBuild.active_group_digest,
    audit: {
      source_events_count: (llmInput.extracted_events || []).length,
      source_sample_messages_count: collectSourceMessages(llmInput),
      deduped_messages_count: dedupeMap.size,
      output_events_count: outputEvents.length,
      output_important_messages_count: totalResult.outputImportant.length,
      estimated_chars,
      chars_events,
      chars_important_messages,
      chars_sections,
      events_truncated: eventsTruncated,
      important_messages_truncated: importantTruncated,
      truncated_reason: truncatedReason,
      sections_compaction_level: sectionBuild.sections_compaction_level,
    },
  };
}
