import { pathToFileURL } from "url";
import { parseArgs } from "./lib/parse-args.mjs";
import { runBuildAnalysisInput } from "./lib/analysis-input-builder.mjs";

export function runCompactAnalysisInput(args = parseArgs()) {
  return runBuildAnalysisInput(args);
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
