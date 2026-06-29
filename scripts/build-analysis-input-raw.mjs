import { pathToFileURL } from "url";
import { parseArgs } from "./lib/parse-args.mjs";
import { runBuildRawAnalysisInput } from "./lib/raw-analysis-input-builder.mjs";

export function runBuildAnalysisInputRaw(args = parseArgs()) {
  return runBuildRawAnalysisInput(args);
}

async function main() {
  const result = runBuildAnalysisInputRaw();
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
