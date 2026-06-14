import path from "path";
import { parseArgs, getString } from "./lib/parse-args.mjs";
import { readJson, writeJson, outputDirForDate } from "./lib/paths.mjs";
import { resolveDailyWindow } from "./lib/daily-window.mjs";
import { buildLlmInput } from "./lib/event-extractor.mjs";
import { pathToFileURL } from "url";

export function runExtract(args = parseArgs()) {
  const resolved = resolveDailyWindow(args);
  const runDate = getString(args, "run-date", resolved.runDate);
  const sourcePath = path.join(outputDirForDate(runDate), "feishu-source.json");
  const source = readJson(sourcePath);
  const projectRegistry = readJson("config/project-registry.json");
  const llmInput = buildLlmInput(
    {
      messages: source.messages || [],
      groups: source.groups || [],
      coverage: source.coverage || {},
      window: source.window,
      runDate,
    },
    projectRegistry,
  );
  const outPath = path.join(outputDirForDate(runDate), "feishu-llm-input.json");
  writeJson(outPath, llmInput);
  return { output_path: outPath, runDate, llm_input_summary: llmInput.llm_input_summary };
}

async function main() {
  const result = runExtract();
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
