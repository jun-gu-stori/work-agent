import path from "path";
import { readJson, writeJson, outputDirForDate } from "./paths.mjs";
import { resolveDailyWindow } from "./daily-window.mjs";
import { parseArgs, getString } from "./parse-args.mjs";
import { buildLlmInput } from "./event-extractor.mjs";
import { compactAnalysisInput } from "./analysis-compactor.mjs";
import {
  loadAnalysisSource,
  buildAnalysisCoverage,
} from "./analysis-source-loader.mjs";
import { writeExtractedEventsJsonl } from "./events-writer.mjs";
import { writeRawAnalysisInputFromMerged } from "./raw-analysis-input-builder.mjs";

export function runBuildAnalysisInput(args = parseArgs()) {
  let runDate = getString(args, "run-date");
  let windowFallback;
  if (!runDate) {
    const resolved = resolveDailyWindow(args);
    runDate = resolved.runDate;
    windowFallback = resolved.window;
  }
  const loaded = loadAnalysisSource(runDate);
  const coverage = buildAnalysisCoverage(loaded);
  const projectRegistry = readJson("config/project-registry.json");
  const llmInput = buildLlmInput(
    {
      messages: loaded.messages,
      groups: loaded.groups,
      coverage,
      window: loaded.window ?? windowFallback,
      runDate,
    },
    projectRegistry,
  );
  const compact = compactAnalysisInput(
    llmInput,
    {},
    projectRegistry,
    coverage,
  );
  const dir = outputDirForDate(runDate);
  const outPath = path.join(dir, "analysis-input.json");
  const llmOutPath = path.join(dir, "feishu-llm-input.json");
  writeJson(outPath, compact);
  writeJson(llmOutPath, llmInput);

  let rawResult = null;
  if (loaded.kind === "merged") {
    rawResult = writeRawAnalysisInputFromMerged(runDate, loaded.data, {
      sourceFile: path.join(dir, "merged-source.json"),
    });
    console.log(
      "  - Raw analysis input written: " +
        rawResult.output_path +
        " messages=" +
        rawResult.messages_count,
    );
  }

  const eventsWrite = writeExtractedEventsJsonl(
    runDate,
    llmInput.extracted_events || [],
  );
  console.log(
    "Extracted events: total=" +
      eventsWrite.counts.total +
      " feishu=" +
      eventsWrite.counts.feishu +
      " slack=" +
      eventsWrite.counts.slack,
  );
  console.log("Events written:");
  for (const p of Object.values(eventsWrite.paths)) {
    console.log("  " + p);
  }

  return {
    output_path: outPath,
    llm_input_path: llmOutPath,
    warnings: loaded.warnings,
    runDate,
    audit: compact.audit,
    source_kind: loaded.kind,
    events_paths: eventsWrite.paths,
    events_counts: eventsWrite.counts,
    raw_output_path: rawResult?.output_path ?? null,
    raw_messages_count: rawResult?.messages_count ?? 0,
  };
}
