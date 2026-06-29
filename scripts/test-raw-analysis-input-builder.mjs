import fs from "fs";
import path from "path";
import { readJson, writeJson } from "./lib/paths.mjs";
import { mergeSources } from "./lib/source-merger.mjs";
import {
  RAW_ANALYSIS_MESSAGE_FIELDS,
  RAW_ANALYSIS_OUTPUT_FILENAME,
  pickRawAnalysisMessage,
  buildRawAnalysisInput,
  buildRawAnalysisCoverage,
  runBuildRawAnalysisInput,
} from "./lib/raw-analysis-input-builder.mjs";
import { runBuildAnalysisInput } from "./lib/analysis-input-builder.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const runDate = "2099-02-01";
const outRel = path.join("output", runDate);
const outDir = path.join(process.cwd(), outRel);

function assertNoForbiddenFields(obj) {
  assert(!Object.prototype.hasOwnProperty.call(obj, "raw"), "no raw field");
  assert(!Object.prototype.hasOwnProperty.call(obj, "body"), "no body field");
  assert(!Object.prototype.hasOwnProperty.call(obj, "extra"), "no extra field");
  assert(!Object.prototype.hasOwnProperty.call(obj, "has_team_mention"), "no has_team_mention field");
  assert(!Object.prototype.hasOwnProperty.call(obj, "chat_id"), "no chat_id field");
}

const feishuSample = readJson("scripts/test-fixtures/feishu-source.sample.json");
const slackSample = readJson("scripts/test-fixtures/slack-source.sample.json");
const longText = "x".repeat(12000);
feishuSample.messages[0].text = longText;
feishuSample.messages[0].raw = { nested: true };
feishuSample.messages[0].body = { content: "strip me" };

const merged = mergeSources({
  runDate,
  feishuSource: feishuSample,
  slackSource: slackSample,
});
writeJson(path.join(outRel, "merged-source.json"), merged);

try {
  const picked = pickRawAnalysisMessage(merged.messages[0]);
  assert(picked.text === longText, "long text not truncated");
  assertNoForbiddenFields(picked);
  assert(picked.created_at != null, "created_at present on picked");
  assert(picked.timestamp != null, "timestamp present on picked");
  const keyStr = Object.keys(picked).sort().join(",");
  const fieldStr = [...RAW_ANALYSIS_MESSAGE_FIELDS].sort().join(",");
  assert(keyStr === fieldStr, "pick exposes exactly 15 fields");

  const coverage = buildRawAnalysisCoverage(merged);
  assert(coverage.sources_present.includes("feishu"), "coverage feishu");
  assert(coverage.sources_present.includes("slack"), "coverage slack");
  assert(coverage.total_messages === merged.messages.length, "coverage total");
  assert(coverage.messages_by_source.feishu > 0, "feishu count");
  assert(coverage.messages_by_source.slack > 0, "slack count");

  const built = buildRawAnalysisInput({
    runDate,
    mergedData: merged,
    sourceFile: path.join(outDir, "merged-source.json"),
    generatedAt: "2099-02-01T00:00:00.000Z",
  });
  assert(built.window && built.window.start, "window present");
  assert(built.messages.length === merged.messages.length, "all messages");
  const sources = new Set(built.messages.map((m) => m.source));
  assert(sources.has("feishu") && sources.has("slack"), "both sources in raw");

  assert(built.audit && built.audit.source_file, "audit source_file");
  assert(built.audit.messages_count === built.messages.length, "audit messages_count");
  assert(built.audit.generated_at === "2099-02-01T00:00:00.000Z", "audit generated_at");
  assert(!Object.prototype.hasOwnProperty.call(built, "source_file"), "no top-level source_file");
  assert(!Object.prototype.hasOwnProperty.call(built, "generated_at"), "no top-level generated_at");
  for (const msg of built.messages) {
    assert(msg.created_at != null, "message created_at present");
    assert(msg.timestamp != null, "message timestamp present");
  }

  const cli = runBuildRawAnalysisInput({ "run-date": runDate });
  assert(
    cli.output_path.endsWith(RAW_ANALYSIS_OUTPUT_FILENAME),
    "cli output filename",
  );
  assert(fs.existsSync(cli.output_path), "cli wrote file");
  const onDisk = readJson(cli.output_path);
  assert(onDisk.messages[0].text === longText, "on disk long text");

  let missingThrown = false;
  try {
    runBuildRawAnalysisInput({ "run-date": "2099-12-31-missing" });
  } catch (err) {
    missingThrown = err.code === "merged_source_missing";
  }
  assert(missingThrown, "merged_source_missing when no merged file");

  const integrated = runBuildAnalysisInput({ "run-date": runDate });
  assert(integrated.raw_messages_count === merged.messages.length, "builder raw count");
  assert(integrated.raw_output_path === cli.output_path, "builder raw path");

  console.log("test:raw-analysis-input-builder ok", {
    messages: built.messages.length,
    sources: [...sources],
  });
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
