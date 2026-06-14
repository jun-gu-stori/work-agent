import { looksLikeSchemaEcho } from './report-schema-validator.mjs';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const EVIDENCE_VALUES = new Set(['strong', 'medium', 'weak', 'none']);

const SECTION_ALIASES = {
  projects: 'project_progress',
  risks: 'risks_blockers',
  direct_team: 'direct_team_activity',
  extended_team: 'extended_team_activity',
  actions: 'action_items',
  attention: 'needs_my_attention',
  coverage: 'coverage_notes',
};

const LIST_SECTIONS = [
  'project_progress',
  'direct_team_activity',
  'extended_team_activity',
  'risks_blockers',
  'decisions',
  'action_items',
  'needs_my_attention',
];

const MEANINGFUL_LIST_SECTIONS = LIST_SECTIONS;

const DEFAULT_MEMBER_NAME = '未从消息中确认';
const DEFAULT_DISCLAIMER =
  'Generated from Feishu message summaries; may omit context.';

function warn(warnings, message) {
  warnings.push(message);
}

function firstSentence(text) {
  const t = String(text ?? '').trim();
  if (!t) return '';
  const newline = t.indexOf('\n');
  let end = newline === -1 ? t.length : newline;
  for (const ch of ['。', '！', '？', '.', '!', '?']) {
    const i = t.indexOf(ch);
    if (i !== -1 && i < end) end = i + 1;
  }
  return t.slice(0, end).trim();
}

function truncate(text, maxLen) {
  const t = String(text ?? '').trim();
  if (t.length <= maxLen) return t;
  return t.slice(0, maxLen - 1).trimEnd() + '…';
}

function coerceString(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function coerceStringArray(value, warnings, path) {
  if (value === undefined || value === null) return [];
  if (typeof value === 'string') {
    warn(warnings, `${path}: coerced string to string[]`);
    return value.trim() ? [value.trim()] : [];
  }
  if (Array.isArray(value)) {
    return value.map((x) => coerceString(x)).filter((x) => x.length > 0);
  }
  warn(warnings, `${path}: expected string[]; defaulting to []`);
  return [];
}

function coerceArraySection(value, warnings, path) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value;
  if (isPlainObject(value)) {
    warn(warnings, `${path}: coerced single object to array`);
    return [value];
  }
  warn(warnings, `${path}: expected array; defaulting to []`);
  return [];
}

function normalizeEvidenceStrength(item, warnings, path) {
  const raw = item.evidence_strength;
  if (raw === undefined || raw === null || raw === '') {
    warn(warnings, `${path}.evidence_strength: defaulting to medium`);
    item.evidence_strength = 'medium';
    return;
  }
  const s = coerceString(raw);
  if (EVIDENCE_VALUES.has(s)) {
    item.evidence_strength = s;
    return;
  }
  warn(warnings, `${path}.evidence_strength: invalid value; defaulting to medium`);
  item.evidence_strength = 'medium';
}

function normalizeHighlights(item, warnings, path, deriveFrom) {
  if (typeof item.highlights === 'string') {
    warn(warnings, `${path}.highlights: coerced string to string[]`);
    item.highlights = item.highlights.trim() ? [item.highlights.trim()] : [];
  } else if (item.highlights === undefined || item.highlights === null) {
    const derived = firstSentence(deriveFrom());
    item.highlights = derived ? [derived] : [];
    if (derived) warn(warnings, `${path}.highlights: derived from text field`);
  } else if (Array.isArray(item.highlights)) {
    item.highlights = item.highlights.map((h) => coerceString(h)).filter(Boolean);
  } else {
    warn(warnings, `${path}.highlights: expected string or array; defaulting to []`);
    item.highlights = [];
  }
}

function normalizeMessageIds(item, warnings, path) {
  if (item.message_ids === undefined || item.message_ids === null) {
    item.message_ids = [];
    return;
  }
  if (!Array.isArray(item.message_ids)) {
    warn(warnings, `${path}.message_ids: coerced to string[]`);
    item.message_ids = coerceStringArray(item.message_ids, warnings, `${path}.message_ids`);
    return;
  }
  item.message_ids = item.message_ids.map((id) => coerceString(id)).filter(Boolean);
}

function mapSectionAliases(sections, warnings) {
  for (const [alias, canonical] of Object.entries(SECTION_ALIASES)) {
    if (!Object.prototype.hasOwnProperty.call(sections, alias)) continue;
    const aliasValue = sections[alias];
    delete sections[alias];
    warn(warnings, `sections: mapped alias "${alias}" -> "${canonical}"`);
    if (!Object.prototype.hasOwnProperty.call(sections, canonical)) {
      sections[canonical] = aliasValue;
    } else {
      const existing = sections[canonical];
      if (Array.isArray(existing) && Array.isArray(aliasValue)) {
        sections[canonical] = existing.concat(aliasValue);
        warn(warnings, `sections.${canonical}: merged alias array values`);
      } else if (isPlainObject(existing) && isPlainObject(aliasValue)) {
        sections[canonical] = { ...aliasValue, ...existing };
        warn(warnings, `sections.${canonical}: merged alias object values`);
      }
    }
  }
}

function ensureSectionsDefaults(sections, warnings) {
  if (!Object.prototype.hasOwnProperty.call(sections, 'summary')) {
    sections.summary = {};
    warn(warnings, 'sections.summary: created empty object');
  }
  for (const key of LIST_SECTIONS) {
    if (!Object.prototype.hasOwnProperty.call(sections, key)) {
      sections[key] = [];
      warn(warnings, `sections.${key}: created empty array`);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(sections, 'coverage_notes')) {
    sections.coverage_notes = {};
    warn(warnings, 'sections.coverage_notes: created empty object');
  }
}

function normalizeSummary(summary, warnings) {
  if (!isPlainObject(summary)) {
    warn(warnings, 'sections.summary: expected object; resetting');
    summary = {};
  }
  let content = summary.content;
  if ((content === undefined || content === null || content === '') && summary.text !== undefined) {
    content = summary.text;
    warn(warnings, 'sections.summary.content: copied from summary.text');
  }
  summary.content = coerceString(content);
  if (summary.text !== undefined) delete summary.text;
  normalizeMessageIds(summary, warnings, 'sections.summary');
  return summary;
}

function normalizeProjectItem(item, warnings, path) {
  if (!isPlainObject(item)) return null;
  if (!coerceString(item.project)) {
    item.project = '未从消息中确认';
    warn(warnings, `${path}.project: defaulting to placeholder`);
  } else {
    item.project = coerceString(item.project);
  }
  if (!coerceString(item.priority)) {
    item.priority = 'P1';
    warn(warnings, `${path}.priority: defaulting to P1`);
  } else {
    item.priority = coerceString(item.priority);
  }
  normalizeHighlights(item, warnings, path, () => item.status_note || item.project);
  if (!coerceString(item.status_note)) {
    const fromHighlights = (item.highlights || []).join('；');
    item.status_note = fromHighlights || '';
    if (fromHighlights) warn(warnings, `${path}.status_note: derived from highlights`);
  } else {
    item.status_note = coerceString(item.status_note);
  }
  normalizeMessageIds(item, warnings, path);
  normalizeEvidenceStrength(item, warnings, path);
  return item;
}

function normalizeTeamItem(item, warnings, path) {
  if (!isPlainObject(item)) return null;
  if (!coerceString(item.member_name)) {
    item.member_name = DEFAULT_MEMBER_NAME;
    warn(warnings, `${path}.member_name: defaulting to placeholder`);
  } else {
    item.member_name = coerceString(item.member_name);
  }
  normalizeHighlights(item, warnings, path, () => item.member_name);
  normalizeMessageIds(item, warnings, path);
  normalizeEvidenceStrength(item, warnings, path);
  return item;
}

function normalizeRiskItem(item, warnings, path) {
  if (!isPlainObject(item)) return null;
  item['detail'] = coerceString(item['detail']);
  const alt = coerceString(item.summary);
  if (item.summary !== undefined) delete item.summary;
  if (!coerceString(item.title)) {
    const source = item['detail'] || alt;
    if (source) {
      item.title = truncate(source, 80);
      warn(warnings, path + '.title: derived from detail');
    } else item.title = '';
  } else item.title = coerceString(item.title);
  item.severity = coerceString(item.severity);
  item.project = coerceString(item.project);
  normalizeHighlights(item, warnings, path, () => item['detail'] || item.title);
  normalizeMessageIds(item, warnings, path);
  normalizeEvidenceStrength(item, warnings, path);
  return item;
}

function normalizeDecisionItem(item, warnings, path) {
  if (!isPlainObject(item)) return null;
  item.decision = coerceString(item.decision);
  item.context = coerceString(item.context);
  normalizeHighlights(item, warnings, path, () => item.decision || item.context);
  normalizeMessageIds(item, warnings, path);
  normalizeEvidenceStrength(item, warnings, path);
  return item;
}

function normalizeActionItem(item, warnings, path) {
  if (!isPlainObject(item)) return null;
  if (!coerceString(item.item)) {
    const derived = coerceString(item.summary) || coerceString(item['content']);
    if (derived) {
      item.item = derived;
      warn(warnings, path + '.item: derived from alternate fields');
    } else item.item = '';
  } else item.item = coerceString(item.item);
  if (item.summary !== undefined) delete item.summary;
  if (item['content'] !== undefined) delete item['content'];
  item.owner = coerceString(item.owner);
  item.due_hint = coerceString(item.due_hint);
  normalizeHighlights(item, warnings, path, () => item.item);
  normalizeMessageIds(item, warnings, path);
  normalizeEvidenceStrength(item, warnings, path);
  return item;
}

function normalizeAttentionItem(item, warnings, path) {
  if (!isPlainObject(item)) return null;
  item.item = coerceString(item.item);
  item.reason = coerceString(item.reason);
  normalizeHighlights(item, warnings, path, () => item.item || item.reason);
  normalizeMessageIds(item, warnings, path);
  normalizeEvidenceStrength(item, warnings, path);
  return item;
}

function normalizeCoverageNotes(cov, warnings) {
  if (!isPlainObject(cov)) {
    warn(warnings, 'sections.coverage_notes: expected object; resetting');
    cov = {};
  }
  if (typeof cov['content'] !== 'string') {
    cov['content'] = coerceString(cov['content']);
    warn(warnings, 'sections.coverage_notes text: defaulting to empty string');
  }
  if (!isPlainObject(cov.stats)) {
    cov.stats = {};
    warn(warnings, 'sections.coverage_notes.stats: defaulting to {}');
  }
  return cov;
}

function collectReportMessageIds(report) {
  const ids = new Set();
  const sections = report?.sections;
  if (!isPlainObject(sections)) return ids;
  const summary = sections.summary;
  if (isPlainObject(summary) && Array.isArray(summary.message_ids)) {
    for (const id of summary.message_ids) if (id) ids.add(String(id));
  }
  for (const key of LIST_SECTIONS) {
    const arr = sections[key];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!isPlainObject(item) || !Array.isArray(item.message_ids)) continue;
      for (const id of item.message_ids) if (id) ids.add(String(id));
    }
  }
  return ids;
}

export function collectInputMessageIds(analysisInput) {
  const ids = new Set();
  if (!isPlainObject(analysisInput)) return ids;
  for (const key of ['events', 'important_messages']) {
    const list = analysisInput[key];
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      if (!isPlainObject(row)) continue;
      const mid = row.message_id;
      if (mid !== undefined && mid !== null && String(mid).trim()) {
        ids.add(String(mid).trim());
      }
    }
  }
  return ids;
}

export function normalizeReport(parsed, options) {
  const opts = options || {};
  const inputMessageIds = opts.inputMessageIds;
  const warnings = [];
  const hardErrors = [];

  if (!isPlainObject(parsed)) {
    hardErrors.push('root: expected object');
    return { report: parsed, warnings, hardErrors };
  }

  if (looksLikeSchemaEcho(parsed)) {
    hardErrors.push(
      'root: response looks like JSON Schema echo instead of a daily report (missing sections)',
    );
    return { report: parsed, warnings, hardErrors };
  }

  const report = structuredClone(parsed);

  if (!isPlainObject(report.sections)) {
    if (isPlainObject(report.section)) {
      report.sections = report.section;
      delete report.section;
      warn(warnings, 'root: mapped section -> sections');
    } else {
      report.sections = {};
      warn(warnings, 'root: created empty sections object');
    }
  }

  mapSectionAliases(report.sections, warnings);
  ensureSectionsDefaults(report.sections, warnings);

  report.sections.summary = normalizeSummary(report.sections.summary, warnings);

  const listNormalizers = {
    project_progress: normalizeProjectItem,
    direct_team_activity: normalizeTeamItem,
    extended_team_activity: normalizeTeamItem,
    risks_blockers: normalizeRiskItem,
    decisions: normalizeDecisionItem,
    action_items: normalizeActionItem,
    needs_my_attention: normalizeAttentionItem,
  };

  for (const key of LIST_SECTIONS) {
    const raw = report.sections[key];
    const arr = coerceArraySection(raw, warnings, 'sections.' + key);
    const normalizer = listNormalizers[key];
    report.sections[key] = arr
      .map((item, i) => normalizer(item, warnings, 'sections.' + key + '[' + i + ']'))
      .filter(Boolean);
  }

  report.sections.coverage_notes = normalizeCoverageNotes(
    report.sections.coverage_notes,
    warnings,
  );

  if (!isPlainObject(report.meta)) {
    report.meta = {};
    warn(warnings, 'meta: created empty object');
  }
  if (!coerceString(report.meta.disclaimer)) {
    report.meta.disclaimer = DEFAULT_DISCLAIMER;
    warn(warnings, 'meta.disclaimer: defaulting to standard disclaimer');
  }

  if (!isPlainObject(report.sections)) {
    hardErrors.push('sections: missing or invalid after normalization');
  }

  const summaryContent = coerceString(report.sections?.summary?.content).trim();
  if (!summaryContent) {
    hardErrors.push('sections.summary.content: empty after normalization');
  }

  const allMeaningfulEmpty = MEANINGFUL_LIST_SECTIONS.every((key) => {
    const arr = report.sections?.[key];
    return !Array.isArray(arr) || arr.length === 0;
  });
  if (allMeaningfulEmpty) {
    hardErrors.push(
      'sections: all meaningful list sections are empty after normalization',
    );
  }

  let inputIds;
  if (inputMessageIds instanceof Set) {
    inputIds = inputMessageIds;
  } else if (Array.isArray(inputMessageIds)) {
    inputIds = new Set(inputMessageIds);
  } else if (inputMessageIds && typeof inputMessageIds[Symbol.iterator] === 'function') {
    inputIds = new Set(inputMessageIds);
  } else {
    inputIds = new Set();
  }

  if (inputIds.size > 0) {
    const reportIds = collectReportMessageIds(report);
    if (reportIds.size === 0) {
      hardErrors.push(
        'message_ids: report contains no message_ids while analysis input has messages',
      );
    }
  }

  return { report, warnings, hardErrors };
}
