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
  return {
    output_path: outPath,
    llm_input_path: llmOutPath,
    warnings: loaded.warnings,
    runDate,
    audit: compact.audit,
    source_kind: loaded.kind,
  };
}
