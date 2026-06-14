import fs from "fs";
import path from "path";
import { parseArgs, getString, getBool } from "./lib/parse-args.mjs";
import { outputDirForDate, writeJson } from "./lib/paths.mjs";
import {
  DEFAULT_ROOT_FOLDER_TOKEN,
  publishDailyReport,
} from "./lib/feishu-publisher.mjs";

async function main() {
  const args = parseArgs();
  const runDate = getString(args, "run-date");
  if (!runDate) {
    console.error("missing_run_date: --run-date is required");
    process.exitCode = 1;
    return;
  }

  const rootFolderToken = getString(args, "root-folder-token", DEFAULT_ROOT_FOLDER_TOKEN);
  const dryRun = getBool(args, "dry-run", false);
  const mdPath = path.join(outputDirForDate(runDate), "daily-report.md");

  if (!fs.existsSync(mdPath)) {
    console.error("daily_report_missing: " + mdPath);
    process.exitCode = 1;
    return;
  }

  try {
    const result = await publishDailyReport({
      runDate,
      rootFolderToken,
      markdownPath: mdPath,
      dryRun,
    });
    const fileName = dryRun ? "publish-result.dry-run.json" : "publish-result.json";
    const relOut = path.join("output", runDate, fileName);
    const outPath = writeJson(relOut, result);
    if (dryRun) {
      const action = result.created ? "create" : result.updated ? "update" : "noop";
      console.log("Planned: root folder → doc " + runDate + " (" + action + ")");
    }
    console.log("Wrote " + outPath);
    if (result.document?.url) {
      console.log("Doc URL: " + result.document.url);
    }
  } catch (err) {
    const code = err?.code || "publish_failed";
    console.error(code + ": " + (err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}

main();
