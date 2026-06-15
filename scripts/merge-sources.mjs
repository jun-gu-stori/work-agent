import path from "path";
import fs from "fs";
import { pathToFileURL } from "url";
import { parseArgs, getString } from "./lib/parse-args.mjs";
import { readJson, writeJson, outputDirForDate } from "./lib/paths.mjs";
import { mergeSources } from "./lib/source-merger.mjs";

export function runMergeSources(args = parseArgs()) {
  const runDate = getString(args, "run-date");
  if (!runDate) {
    throw new Error("--run-date is required");
  }
  const dir = outputDirForDate(runDate);
  const feishuPath = path.join(dir, "feishu-source.json");
  const slackPath = path.join(dir, "slack-source.json");

  let feishuSource = null;
  let slackSource = null;
  if (fs.existsSync(feishuPath)) {
    feishuSource = readJson(feishuPath);
  }
  if (fs.existsSync(slackPath)) {
    slackSource = readJson(slackPath);
  }

  const merged = mergeSources({ runDate, feishuSource, slackSource });
  const outPath = path.join(dir, "merged-source.json");
  writeJson(outPath, merged);
  return { output_path: outPath, runDate, merged };
}

async function main() {
  const result = runMergeSources();
  const { merged } = result;
  console.log(
    JSON.stringify({
      ok: true,
      output_path: result.output_path,
      run_date: merged.run_date,
      warnings: merged.warnings,
      coverage: merged.coverage,
      messages: merged.messages.length,
    }),
  );
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
