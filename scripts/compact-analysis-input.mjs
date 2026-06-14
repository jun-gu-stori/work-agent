import path from "path";
import fs from "fs";
import { pathToFileURL } from "url";
import { parseArgs, getString } from "./lib/parse-args.mjs";
import { readJson, writeJson, outputDirForDate } from "./lib/paths.mjs";
import { resolveDailyWindow } from "./lib/daily-window.mjs";
import { compactAnalysisInput } from "./lib/analysis-compactor.mjs";

export function runCompactAnalysisInput(args = parseArgs()) {
  const resolved = resolveDailyWindow(args);
  const runDate = getString(args, "run-date", resolved.runDate);
  const dir = outputDirForDate(runDate);
  const llmPath = path.join(dir, "feishu-llm-input.json");
  const sourcePath = path.join(dir, "feishu-source.json");
  const llmInput = readJson(llmPath);
  let sourceCoverage;
  if (fs.existsSync(sourcePath)) {
    const source = readJson(sourcePath);
    sourceCoverage = source.coverage;
  }
  const projectRegistry = readJson("config/project-registry.json");
  const compact = compactAnalysisInput(
    llmInput,
    {},
    projectRegistry,
    sourceCoverage,
  );
  const outPath = path.join(dir, "analysis-input.json");
  writeJson(outPath, compact);
  return { output_path: outPath, runDate, audit: compact.audit };
}

async function main() {
  const result = runCompactAnalysisInput();
  console.log(JSON.stringify({ ok: true, ...result }));
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
