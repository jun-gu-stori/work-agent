import path from 'path';
import fs from 'fs';
import { pathToFileURL } from 'url';
import { parseArgs, getString, getBool } from './lib/parse-args.mjs';
import { readJson, writeJson, outputDirForDate, projectRoot, ensureDir } from './lib/paths.mjs';
import { chatCompletion, DEFAULT_OPENROUTER_MODEL } from './lib/openrouter-client.mjs';
import { computeReportQuality } from './lib/report-quality.mjs';
import { validateDailyReport, looksLikeSchemaEcho } from './lib/report-schema-validator.mjs';
import { normalizeReport, collectInputMessageIds } from './lib/report-normalizer.mjs';
import { loadSourceMessagesForTable, buildSourceTable, appendSourceTableToMarkdown } from './lib/source-table-builder.mjs';

const SECTION = {
  summary: String.fromCharCode(0x4eca,0x65e5,0x6458,0x8981),
  projects: String.fromCharCode(0x91cd,0x70b9,0x9879,0x76ee,0x8fdb,0x5c55),
  direct: String.fromCharCode(0x76f4,0x5c5e,0x56e2,0x961f,0x52a8,0x6001),
  extended: String.fromCharCode(0x4e8c,0x7ea7,0x56e2,0x961f,0x52a8,0x6001),
  risks: String.fromCharCode(0x98ce,0x9669,0x20,0x2f,0x42,0x6c,0x6f,0x63,0x6b,0x65,0x72),
  decisions: String.fromCharCode(0x51b3,0x7b56,0x4e0e,0x7ed3,0x8bba),
  actions: String.fromCharCode(0x41,0x63,0x74,0x69,0x6f,0x6e,0x20,0x49,0x74,0x65,0x6d,0x73),
  attention: String.fromCharCode(0x9700,0x8981,0x6211,0x4ecb,0x5165,0x7684,0x4e8b,0x9879),
  coverage: String.fromCharCode(0x4fe1,0x606f,0x8986,0x76d6,0x60c5,0x51b5),
};

function loadText(relPath) {
  return fs.readFileSync(path.join(projectRoot, relPath), 'utf8');
}

function parsePromptTemplate(text) {
  const markerUser = '<!-- role: user -->';
  const markerSystem = '<!-- role: system -->';
  const userIdx = text.indexOf(markerUser);
  const sysIdx = text.indexOf(markerSystem);
  let system = '';
  let user = text.trim();
  if (sysIdx !== -1) {
    const start = sysIdx + markerSystem.length;
    const end = userIdx === -1 ? text.length : userIdx;
    system = text.slice(start, end).trim();
  }
  if (userIdx !== -1) {
    user = text.slice(userIdx + markerUser.length).trim();
  }
  return { system, user };
}

function fillTemplate(template, vars) {
  let out = template;
  for (const [key, value] of Object.entries(vars)) {
    out = out.split('{{' + key + '}}').join(value);
  }
  return out;
}

function stripMarkdownFence(s) {
  let t = String(s ?? '').trim();
  if (!t.startsWith('```')) return t;
  const firstNl = t.indexOf('\n');
  if (firstNl === -1) return t;
  t = t.slice(firstNl + 1);
  const lastFence = t.lastIndexOf('```');
  if (lastFence !== -1) t = t.slice(0, lastFence);
  return t.trim();
}

function extractJsonObjectText(content) {
  const t = stripMarkdownFence(content);
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('No JSON object found in model content');
  }
  return t.slice(start, end + 1);
}

function parseJsonFromModelContent(content) {
  const jsonText = extractJsonObjectText(content);
  const parsed = JSON.parse(jsonText);
  if (looksLikeSchemaEcho(parsed)) {
    const err = new Error('Model returned JSON Schema echo instead of daily report');
    err.code = 'SCHEMA_ECHO';
    throw err;
  }
  return parsed;
}

function printDebugStdout(rawContent, parseStatus, validationStatus) {
  console.log('--- debug: raw response (first 2000 chars) ---');
  console.log(String(rawContent ?? '').slice(0, 2000));
  console.log('--- debug: parse status ---');
  console.log(JSON.stringify(parseStatus, null, 2));
  console.log('--- debug: validation status ---');
  console.log(JSON.stringify(validationStatus, null, 2));
}

function formatMsgRefs(messageIds) {
  const ids = (messageIds || []).filter(Boolean);
  if (!ids.length) return '';
  return ' ' + ids.map((id) => '(msg: ' + id + ')').join(' ');
}

function renderDailyReportMd(report) {
  const s = report.sections || {};
  const lines = [];
  const pushSection = (title, bodyLines) => {
    lines.push('## ' + title);
    lines.push('');
    lines.push(...bodyLines);
    lines.push('');
  };
  const summaryLines = [s.summary?.content || ''];
  const summaryRefs = formatMsgRefs(s.summary?.message_ids);
  if (summaryRefs) summaryLines.push(summaryRefs.trim());
  pushSection('1. ' + SECTION.summary, summaryLines);
  const projLines = [];
  for (const p of s.project_progress || []) {
    projLines.push('- **' + (p.project || '') + '** (' + (p.priority || '') + '): ' + (p.status_note || ''));
    for (const h of p.highlights || []) projLines.push('  - ' + h + formatMsgRefs(p.message_ids));
    if (!(p.highlights || []).length) projLines.push('  - (无要点)' + formatMsgRefs(p.message_ids));
  }
  if (!projLines.length) projLines.push('- 无');
  pushSection('2. ' + SECTION.projects, projLines);
  const teamBlock = (items) => {
    const out = [];
    for (const m of items || []) {
      out.push('- **' + (m.member_name || '') + '**' + formatMsgRefs(m.message_ids));
      for (const h of m.highlights || []) out.push('  - ' + h);
      if (!(m.highlights || []).length) out.push('  - 无要点');
    }
    if (!out.length) out.push('- 无');
    return out;
  };
  pushSection('3. ' + SECTION.direct, teamBlock(s.direct_team_activity));
  pushSection('4. ' + SECTION.extended, teamBlock(s.extended_team_activity));
  const riskLines = [];
  for (const r of s.risks_blockers || []) {
    riskLines.push('- **' + (r.title || '') + '** [' + (r.severity || '') + '] (' + (r.project || '') + '): ' + (r.detail || '') + formatMsgRefs(r.message_ids));
  }
  if (!riskLines.length) riskLines.push('- 无');
  pushSection('5. ' + SECTION.risks, riskLines);
  const decLines = [];
  for (const d of s.decisions || []) {
    decLines.push('- ' + (d.decision || '') + ' — ' + (d.context || '') + formatMsgRefs(d.message_ids));
  }
  if (!decLines.length) decLines.push('- 无');
  pushSection('6. ' + SECTION.decisions, decLines);
  const actLines = [];
  for (const a of s.action_items || []) {
    actLines.push('- ' + (a.item || '') + ' | owner: ' + (a.owner || '') + ' | due: ' + (a.due_hint || '') + formatMsgRefs(a.message_ids));
  }
  if (!actLines.length) actLines.push('- 无');
  pushSection('7. ' + SECTION.actions, actLines);
  const attLines = [];
  for (const n of s.needs_my_attention || []) {
    attLines.push('- ' + (n.item || '') + ' — ' + (n.reason || '') + formatMsgRefs(n.message_ids));
  }
  if (!attLines.length) attLines.push('- 无');
  pushSection('8. ' + SECTION.attention, attLines);
  const cov = s.coverage_notes || {};
  const covLines = [cov.content || ''];
  if (cov.stats && Object.keys(cov.stats).length) {
    covLines.push('');
    covLines.push('Stats: ' + JSON.stringify(cov.stats));
  }
  pushSection('9. ' + SECTION.coverage, covLines);
  if (report.meta?.disclaimer) {
    lines.push('---');
    lines.push(report.meta.disclaimer);
  }
  return lines.join('\n').trim() + '\n';
}

export async function runAnalyzeDailyReport(args = parseArgs()) {
  const runDate = getString(args, 'run-date');
  if (!runDate) throw new Error('--run-date is required');
  const dryRun = getBool(args, 'dry-run', false);
  const modelOverride = getString(args, 'model');
  const dir = outputDirForDate(runDate);
  const inputPath = path.join(dir, 'analysis-input.json');
  const analysisInput = readJson(inputPath);
  const schema = readJson('templates/daily-report.schema.json');
  const promptTemplate = loadText('templates/daily-report.prompt.md');
  const { system: systemTemplate, user: userTemplate } = parsePromptTemplate(promptTemplate);
  const windowJson = JSON.stringify(analysisInput.window ?? {}, null, 2);
  const analysisInputJson = JSON.stringify(analysisInput);
  const systemPrompt = fillTemplate(systemTemplate, {});
  const userPrompt = fillTemplate(userTemplate, {
    RUN_DATE: runDate,
    WINDOW: windowJson,
    ANALYSIS_INPUT_JSON: analysisInputJson,
  });
  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userPrompt });
  const promptChars = messages.reduce((n, m) => n + (m.content?.length || 0), 0);
  const resolvedModel = modelOverride || process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;
  if (dryRun) {
    return {
      ok: true,
      dry_run: true,
      runDate,
      prompt_chars: promptChars,
      model: resolvedModel,
      input_path: inputPath,
    };
  }
  if (!process.env.OPENROUTER_API_KEY || !String(process.env.OPENROUTER_API_KEY).trim()) {
    throw new Error(
      'OPENROUTER_API_KEY is not set. Export OPENROUTER_API_KEY or use --dry-run to inspect prompt size without calling the API.',
    );
  }
  const debug = getBool(args, 'debug', false);
  const completion = await chatCompletion({
    model: modelOverride,
    messages,
    responseFormat: { type: 'json_object' },
    temperature: 0.2,
  });
  const rawContent = completion.content;
  ensureDir(dir);
  if (debug) {
    fs.writeFileSync(path.join(dir, 'debug-model-response.txt'), String(rawContent ?? ''), 'utf8');
  }

  let report;
  let parseStatus;
  try {
    report = parseJsonFromModelContent(rawContent);
    parseStatus = { ok: true };
  } catch (parseErr) {
    parseStatus = { ok: false, error: parseErr.message || String(parseErr) };
    if (debug) {
      fs.writeFileSync(
        path.join(dir, 'debug-json-parse-error.txt'),
        parseStatus.error + '\n',
        'utf8',
      );
      printDebugStdout(rawContent, parseStatus, { ok: false, skipped: true, reason: 'parse failed' });
    }
    const err = new Error(parseStatus.error);
    err.report_files_updated = false;
    throw err;
  }

  if (debug) {
    writeJson(path.join(dir, 'debug-parsed-json.json'), report);
  }

  const inputMessageIds = collectInputMessageIds(analysisInput);
  const normalized = normalizeReport(report, { inputMessageIds });
  const normalizationWarnings = normalized.warnings;
  if (normalized.hardErrors.length) {
    const err = new Error('Daily report normalization failed: ' + normalized.hardErrors.join('; '));
    err.report_files_updated = false;
    if (debug) {
      printDebugStdout(rawContent, parseStatus, {
        ok: false,
        skipped: true,
        reason: 'normalization failed',
        hard_errors: normalized.hardErrors,
      });
    }
    throw err;
  }
  report = normalized.report;
  report._normalization_warnings = normalizationWarnings;

  const sourceLoaded = loadSourceMessagesForTable(runDate);
  report.source_table = buildSourceTable({
    messages: sourceLoaded.messages,
    groups: sourceLoaded.groups,
  });
  if (sourceLoaded.warnings?.length) {
    report._normalization_warnings = [
      ...report._normalization_warnings,
      ...sourceLoaded.warnings.map((w) => 'source_table:' + w),
    ];
  }

  if (debug) {
    writeJson(path.join(dir, 'debug-normalized-json.json'), report);
  }

  const validation = validateDailyReport(report, schema);
  const validationStatus = { ok: validation.valid, errors: validation.errors };
  if (debug) {
    printDebugStdout(rawContent, parseStatus, validationStatus);
  }
  if (!validation.valid) {
    const err = new Error('Daily report validation failed: ' + validation.errors.join('; '));
    err.report_files_updated = false;
    throw err;
  }

  report.meta = report.meta || {};
  if (!report.meta.disclaimer) {
    report.meta.disclaimer = 'Generated from Feishu message summaries; may omit context.';
  }

  report.generation = {
    model_used: completion.model,
    prompt_chars: promptChars,
    usage: completion.usage,
    normalization_warnings_count: normalizationWarnings.length,
    validation_status: validationStatus,
    generated_at: new Date().toISOString(),
  };
  report.report_quality = computeReportQuality(analysisInput, report);
  if (!report.run_date) report.run_date = runDate;
  if (!report.window) report.window = analysisInput.window ?? {};
  const jsonPath = path.join(dir, 'daily-report.json');
  writeJson(jsonPath, report);
  const mdPath = path.join(dir, 'daily-report.md');
  fs.writeFileSync(mdPath, appendSourceTableToMarkdown(renderDailyReportMd(report), report.source_table), 'utf8');
  return {
    ok: true,
    runDate,
    model: completion.model,
    usage: completion.usage,
    prompt_chars: promptChars,
    json_path: jsonPath,
    md_path: mdPath,
    report_files_updated: true,
    parse_status: parseStatus,
    validation_status: validationStatus,
    normalization_warnings_count: normalizationWarnings.length,
  };
}

async function main() {
  try {
    const result = await runAnalyzeDailyReport();
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
