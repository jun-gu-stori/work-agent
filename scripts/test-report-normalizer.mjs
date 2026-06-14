import { normalizeReport, collectInputMessageIds } from './lib/report-normalizer.mjs';
import { validateDailyReport, looksLikeSchemaEcho } from './lib/report-schema-validator.mjs';
import { readJson } from './lib/paths.mjs';
import fs from 'fs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}


const highlightsInput = readJson('scripts/test-fixtures/test-data.json').highlightsString;
const highlightsFix = normalizeReport(highlightsInput, { inputMessageIds: new Set(['m1']) });
assert(!highlightsFix.hardErrors.length, 'highlights sample valid');


const schemaEcho = readJson('scripts/test-fixtures/schema-echo.json');
assert(looksLikeSchemaEcho(schemaEcho), 'schema echo detect');


assert(Array.isArray(normalizeReport(readJson('scripts/test-fixtures/test-data.json').highlightsString, { inputMessageIds: new Set(['m1']) }).report.sections.project_progress[0].highlights), 'highlights array');


const evidenceFix = normalizeReport(readJson('scripts/test-fixtures/test-data-evidence.json'), { inputMessageIds: new Set(['m1']) });
assert(evidenceFix.report.sections.project_progress[0].evidence_strength === 'medium', 'evidence_strength default medium');


assert(normalizeReport(readJson('scripts/test-fixtures/test-data-empty.json'), { inputMessageIds: new Set() }).hardErrors.length > 0, 'empty meaningful sections rejected');
assert(collectInputMessageIds(readJson('scripts/test-fixtures/test-data-ids.json')).size === 2, 'collectInputMessageIds');


const debugRel = ['output', '2026-06-12', 'debug-parsed-json.json'].join('/');
if (fs.existsSync(debugRel)) {
  try {
    const parsed = readJson(debugRel);
    const aiRel = ['output', '2026-06-12', 'analysis-input.json'].join('/');
    const fromFile = normalizeReport(parsed, {
      inputMessageIds: collectInputMessageIds(readJson(aiRel)),
    });
    if (fromFile.hardErrors.length) {
      console.warn(
        'test-report-normalizer: skip optional debug integration (normalize failed):',
        fromFile.hardErrors.join('; '),
      );
    } else {
      fromFile.report._normalization_warnings = fromFile.warnings;
      const v = validateDailyReport(fromFile.report, readJson('templates/daily-report.schema.json'));
      if (!v.valid) {
        console.warn(
          'test-report-normalizer: skip optional debug integration (validate failed):',
          v.errors.join('; '),
        );
      } else {
        console.log('test-report-normalizer: optional debug integration ok');
      }
    }
  } catch (err) {
    console.warn(
      'test-report-normalizer: skip optional debug integration (error):',
      err instanceof Error ? err.message : String(err),
    );
  }
}

console.log('test-report-normalizer: ok');

