function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function pushType(errors, path, expected, actual) {
  errors.push(`${path}: expected ${expected}, got ${actual}`);
}

function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

const EVIDENCE = new Set(["strong", "medium", "weak", "none"]);

function looksLikeSchemaEcho(parsed) {
  if (!isPlainObject(parsed)) return false;
  const hasSchemaKeys =
    Object.prototype.hasOwnProperty.call(parsed, "$schema") ||
    Object.prototype.hasOwnProperty.call(parsed, "properties");
  const hasSections = Object.prototype.hasOwnProperty.call(parsed, "sections");
  return hasSchemaKeys && !hasSections;
}

export function validateDailyReport(parsed, _schema) {
  const errors = [];


  if (!isPlainObject(parsed)) {
    errors.push('root: expected object');
    return { valid: false, errors };
  }

  if (looksLikeSchemaEcho(parsed)) {
    errors.push(
      'root: response looks like JSON Schema echo instead of a daily report (missing sections)',
    );
    return { valid: false, errors };
  }


  const allowedRoot = new Set(['run_date', 'window', 'sections', 'meta', '_normalization_warnings', 'generation', 'report_quality', 'source_table']);
  for (const key of Object.keys(parsed)) {
    if (!allowedRoot.has(key)) {
      errors.push('root: unexpected field "' + key + '"');
    }
  }

  if (Object.prototype.hasOwnProperty.call(parsed, '_normalization_warnings')) {
    const nw = parsed._normalization_warnings;
    if (!Array.isArray(nw) || !nw.every((x) => typeof x === 'string')) {
      errors.push('root._normalization_warnings: expected string[]');
    }
  }


  if (Object.prototype.hasOwnProperty.call(parsed, 'generation')) {
    const gen = parsed.generation;
    if (!isPlainObject(gen)) {
      pushType(errors, 'generation', 'object', Array.isArray(gen) ? 'array' : typeof gen);
    } else {
      if (typeof gen.model_used !== 'string') pushType(errors, 'generation.model_used', 'string', typeof gen.model_used);
      if (typeof gen.prompt_chars !== 'number') pushType(errors, 'generation.prompt_chars', 'number', typeof gen.prompt_chars);
      if (!isPlainObject(gen.usage)) pushType(errors, 'generation.usage', 'object', typeof gen.usage);
      if (typeof gen.normalization_warnings_count !== 'number') {
        pushType(errors, 'generation.normalization_warnings_count', 'number', typeof gen.normalization_warnings_count);
      }
      if (!isPlainObject(gen.validation_status)) {
        pushType(errors, 'generation.validation_status', 'object', typeof gen.validation_status);
      }
      if (typeof gen.generated_at !== 'string') pushType(errors, 'generation.generated_at', 'string', typeof gen.generated_at);
    }
  }

  if (Object.prototype.hasOwnProperty.call(parsed, 'report_quality')) {
    const rq = parsed.report_quality;
    if (!isPlainObject(rq)) {
      pushType(errors, 'report_quality', 'object', Array.isArray(rq) ? 'array' : typeof rq);
    } else {
      const rqNumericFields = [
        'active_groups_count',
        'messages_read',
        'events_used',
        'important_messages_used',
        'coverage_score',
      ];
      for (const field of rqNumericFields) {
        if (typeof rq[field] !== 'number') {
          pushType(errors, 'report_quality.' + field, 'number', typeof rq[field]);
        }
      }
      if (!Array.isArray(rq.projects_detected) || !rq.projects_detected.every((x) => typeof x === 'string')) {
        errors.push('report_quality.projects_detected: expected string[]');
      }
      if (!Array.isArray(rq.team_members_detected) || !rq.team_members_detected.every((x) => typeof x === 'string')) {
        errors.push('report_quality.team_members_detected: expected string[]');
      }
    }
  }

  if (Object.prototype.hasOwnProperty.call(parsed, 'source_table')) {
    const st = parsed.source_table;
    if (!isPlainObject(st)) {
      pushType(errors, 'source_table', 'object', Array.isArray(st) ? 'array' : typeof st);
    } else {
      if (!Array.isArray(st.rows)) errors.push('source_table.rows: expected array');
      if (!isPlainObject(st.totals)) pushType(errors, 'source_table.totals', 'object', typeof st.totals);
    }
  }

  for (const key of ['run_date', 'window', 'sections', 'meta']) {
    if (!Object.prototype.hasOwnProperty.call(parsed, key)) {
      errors.push('root: missing required field "' + key + '"');
    }
  }

  if (typeof parsed.run_date !== 'string' || !parsed.run_date.trim()) {
    pushType(errors, 'run_date', 'non-empty string', typeof parsed.run_date);
  }

  if (!isPlainObject(parsed.window)) {
    pushType(errors, 'window', 'object', Array.isArray(parsed.window) ? 'array' : typeof parsed.window);
  }

  if (!isPlainObject(parsed.meta)) {
    pushType(errors, 'meta', 'object', Array.isArray(parsed.meta) ? 'array' : typeof parsed.meta);
  }

  const sections = parsed.sections;
  if (!isPlainObject(sections)) {
    pushType(errors, 'sections', 'object', Array.isArray(sections) ? 'array' : typeof sections);
    return { valid: errors.length === 0, errors };
  }

  const sectionKeys = [
    'summary',
    'project_progress',
    'direct_team_activity',
    'extended_team_activity',
    'risks_blockers',
    'decisions',
    'action_items',
    'needs_my_attention',
    'coverage_notes',
  ];

  for (const key of sectionKeys) {
    if (!Object.prototype.hasOwnProperty.call(sections, key)) {
      errors.push('sections: missing required field "' + key + '"');
    }
  }

  const summary = sections.summary;
  if (summary !== undefined) {
    if (!isPlainObject(summary)) {
      pushType(errors, 'sections.summary', 'object', typeof summary);
    } else {
      if (typeof summary.content !== 'string') pushType(errors, 'sections.summary.content', 'string', typeof summary.content);
      if (!isStringArray(summary.message_ids)) errors.push('sections.summary.message_ids: expected string[]');
    }
  }

  function checkArray(path, value, checkItem) {
    if (!Array.isArray(value)) {
      pushType(errors, path, 'array', typeof value);
      return;
    }
    value.forEach((item, i) => checkItem(path + '[' + i + ']', item));
  }

  checkArray('sections.project_progress', sections.project_progress, (p, item) => {
    if (!isPlainObject(item)) {
      pushType(errors, p, 'object', typeof item);
      return;
    }
    for (const f of ['project', 'priority', 'status_note', 'evidence_strength']) {
      if (typeof item[f] !== 'string') pushType(errors, p + '.' + f, 'string', typeof item[f]);
    }
    if (!Array.isArray(item.highlights) || !item.highlights.every((h) => typeof h === 'string')) {
      errors.push(p + '.highlights: expected string[]');
    }
    if (!isStringArray(item.message_ids)) errors.push(p + '.message_ids: expected string[]');
    if (item.evidence_strength !== undefined && !EVIDENCE.has(item.evidence_strength)) {
      errors.push(p + '.evidence_strength: invalid value');
    }
  });

  function checkTeamArray(path, value) {
    checkArray(path, value, (p, item) => {
      if (!isPlainObject(item)) {
        pushType(errors, p, 'object', typeof item);
        return;
      }
      if (typeof item.member_name !== 'string') pushType(errors, p + '.member_name', 'string', typeof item.member_name);
      if (!Array.isArray(item.highlights) || !item.highlights.every((h) => typeof h === 'string')) {
        errors.push(p + '.highlights: expected string[]');
      }
      if (!isStringArray(item.message_ids)) errors.push(p + '.message_ids: expected string[]');
      if (item.evidence_strength !== undefined && !EVIDENCE.has(item.evidence_strength)) {
        errors.push(p + '.evidence_strength: invalid value');
      }
    });
  }

  checkTeamArray('sections.direct_team_activity', sections.direct_team_activity);
  checkTeamArray('sections.extended_team_activity', sections.extended_team_activity);

  checkArray('sections.risks_blockers', sections.risks_blockers, (p, item) => {
    if (!isPlainObject(item)) {
      pushType(errors, p, 'object', typeof item);
      return;
    }
    for (const f of ['title', 'detail', 'severity', 'project', 'evidence_strength']) {
      if (typeof item[f] !== 'string') pushType(errors, p + '.' + f, 'string', typeof item[f]);
    }
    if (!isStringArray(item.message_ids)) errors.push(p + '.message_ids: expected string[]');
  });

  checkArray('sections.decisions', sections.decisions, (p, item) => {
    if (!isPlainObject(item)) {
      pushType(errors, p, 'object', typeof item);
      return;
    }
    for (const f of ['decision', 'context', 'evidence_strength']) {
      if (typeof item[f] !== 'string') pushType(errors, p + '.' + f, 'string', typeof item[f]);
    }
    if (!isStringArray(item.message_ids)) errors.push(p + '.message_ids: expected string[]');
  });

  checkArray('sections.action_items', sections.action_items, (p, item) => {
    if (!isPlainObject(item)) {
      pushType(errors, p, 'object', typeof item);
      return;
    }
    for (const f of ['item', 'owner', 'due_hint', 'evidence_strength']) {
      if (typeof item[f] !== 'string') pushType(errors, p + '.' + f, 'string', typeof item[f]);
    }
    if (!isStringArray(item.message_ids)) errors.push(p + '.message_ids: expected string[]');
  });

  checkArray('sections.needs_my_attention', sections.needs_my_attention, (p, item) => {
    if (!isPlainObject(item)) {
      pushType(errors, p, 'object', typeof item);
      return;
    }
    for (const f of ['item', 'reason', 'evidence_strength']) {
      if (typeof item[f] !== 'string') pushType(errors, p + '.' + f, 'string', typeof item[f]);
    }
    if (!isStringArray(item.message_ids)) errors.push(p + '.message_ids: expected string[]');
  });

  const cov = sections.coverage_notes;
  if (cov !== undefined) {
    if (!isPlainObject(cov)) {
      pushType(errors, 'sections.coverage_notes', 'object', typeof cov);
    } else {
      if (typeof cov.content !== 'string') pushType(errors, 'sections.coverage_notes.content', 'string', typeof cov.content);
      if (!isPlainObject(cov.stats)) pushType(errors, 'sections.coverage_notes.stats', 'object', typeof cov.stats);
    }
  }

  return { valid: errors.length === 0, errors };
}

export { looksLikeSchemaEcho };
