import path from "path";
import { pathToFileURL } from "url";
import { parseArgs, getString, getBool } from "./lib/parse-args.mjs";
import { readJson, writeJson, outputDirForDate } from "./lib/paths.mjs";
import { runCollect } from "./collect-feishu.mjs";
import { runMergeSources } from "./merge-sources.mjs";
import { runBuildAnalysisInput } from "./lib/analysis-input-builder.mjs";
import { runAnalyzeDailyReport } from "./analyze-daily-report.mjs";
import {
  DEFAULT_ROOT_FOLDER_TOKEN,
  publishDailyReport,
} from "./lib/feishu-publisher.mjs";

function plannedNpmCommands(runDate, rootFolderToken) {
  const commands = [
    "npm run collect -- --run-date " + runDate + " --compact",
    "npm run merge:sources -- --run-date " + runDate,
    "npm run build:analysis-input -- --run-date " + runDate,
    "npm run analyze:daily -- --run-date " + runDate,
  ];
  let publishCmd = "npm run publish:daily -- --run-date " + runDate;
  if (rootFolderToken && rootFolderToken !== DEFAULT_ROOT_FOLDER_TOKEN) {
    publishCmd += " --root-folder-token " + rootFolderToken;
  }
  commands.push(publishCmd);
  return commands;
}

function formatDuration(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  if (s < 60) return s.toFixed(1) + "s";
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return m + "m " + rem.toFixed(0) + "s";
}

function printSummary({
  runDate,
  durationSeconds,
  messagesRead,
  coverageScore,
  tokenUsage,
  docUrl,
}) {
  console.log("");
  console.log("Run date: " + runDate);
  console.log("Duration: " + formatDuration(durationSeconds));
  console.log("Messages read: " + messagesRead);
  console.log("Coverage score: " + coverageScore);
  console.log("Token usage: " + tokenUsage);
  console.log("Document URL: " + (docUrl || "(none)"));
}

function buildDryRunResult(runDate, rootFolderToken, startedAt, finishedAt) {
  const commands = plannedNpmCommands(runDate, rootFolderToken);
  return {
    run_date: runDate,
    status: "dry_run",
    dry_run: true,
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    duration_seconds: (finishedAt.getTime() - startedAt.getTime()) / 1000,
    planned_commands: commands,
    collect: { success: null, active_groups_count: null, messages_read: null, planned: true },
    analyze: {
      success: null,
      model_used: null,
      total_tokens: null,
      coverage_score: null,
      planned: true,
    },
    publish: {
      success: null,
      doc_token: null,
      doc_url: null,
      planned: true,
      root_folder_token: rootFolderToken,
    },
  };
}

async function runDryRunPipeline({ runDate, rootFolderToken, startedAt }) {
  const commands = plannedNpmCommands(runDate, rootFolderToken);
  console.log("[1/5] Collect...");
  console.log(commands[0]);
  console.log("[2/5] Merge...");
  console.log(commands[1]);
  console.log("[3/5] Build analysis input...");
  console.log(commands[2]);
  console.log("[4/5] Analyze...");
  console.log(commands[3]);
  console.log("[5/5] Publish...");
  console.log(commands[4]);
  const finishedAt = new Date();
  const result = buildDryRunResult(runDate, rootFolderToken, startedAt, finishedAt);
  const relOut = path.join("output", runDate, "daily-pipeline-result.dry-run.json");
  writeJson(relOut, result);
  console.log("Done.");
  printSummary({
    runDate,
    durationSeconds: result.duration_seconds,
    messagesRead: "(dry run)",
    coverageScore: "(dry run)",
    tokenUsage: "(dry run)",
    docUrl: "(dry run)",
  });
}

async function runLivePipeline({ args, runDate, rootFolderToken, startedAt }) {
  console.log("[1/5] Collect...");
  const collectArgs = { ...args, compact: true };
  let collectResult;
  try {
    collectResult = await runCollect(collectArgs);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  if (collectResult.skipped) {
    console.error(
      "collect_skipped: " + (collectResult.reason || "collect step was skipped"),
    );
    process.exit(1);
  }

  console.log("[2/5] Merge...");
  try {
    runMergeSources({ "run-date": runDate });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  console.log("[3/5] Build analysis input...");
  try {
    runBuildAnalysisInput({ "run-date": runDate });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  console.log("[4/5] Analyze...");
  let analyzeResult;
  try {
    analyzeResult = await runAnalyzeDailyReport(args);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const dailyReportPath = path.join("output", runDate, "daily-report.json");
  const dailyReport = readJson(dailyReportPath);
  const coverageScore = dailyReport.report_quality?.coverage_score ?? null;
  const modelUsed =
    dailyReport.generation?.model_used ?? analyzeResult.model ?? null;
  const totalTokens =
    dailyReport.generation?.usage?.total_tokens ??
    analyzeResult.usage?.total_tokens ??
    0;

  console.log("[5/5] Publish...");
  const mdPath = path.join(outputDirForDate(runDate), "daily-report.md");
  let publishResult;
  try {
    publishResult = await publishDailyReport({
      runDate,
      rootFolderToken,
      markdownPath: mdPath,
      dryRun: false,
    });
  } catch (err) {
    const code = err?.code || "publish_failed";
    console.error(code + ": " + (err instanceof Error ? err.message : String(err)));
    process.exit(1);
  }

  writeJson(path.join("output", runDate, "publish-result.json"), publishResult);

  const finishedAt = new Date();
  const durationSeconds = (finishedAt.getTime() - startedAt.getTime()) / 1000;
  const messagesRead =
    collectResult.token_usage?.messages_read ??
    collectResult.messages?.length ??
    0;
  const activeGroupsCount = collectResult.coverage?.active_groups_count ?? 0;
  const docUrl = publishResult.document?.url ?? null;

  const pipelineResult = {
    run_date: runDate,
    status: "success",
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    duration_seconds: durationSeconds,
    collect: {
      success: true,
      active_groups_count: activeGroupsCount,
      messages_read: messagesRead,
    },
    analyze: {
      success: true,
      model_used: modelUsed,
      total_tokens: totalTokens,
      coverage_score: coverageScore,
    },
    publish: {
      success: true,
      doc_token: publishResult.document?.token ?? null,
      doc_url: docUrl,
      doc_title: publishResult.document?.title ?? null,
      title_verified: publishResult.title_verified ?? null,
    },
  };
  writeJson(path.join("output", runDate, "daily-pipeline-result.json"), pipelineResult);

  console.log("Done.");
  printSummary({
    runDate,
    durationSeconds,
    messagesRead,
    coverageScore: coverageScore ?? "(none)",
    tokenUsage: totalTokens,
    docUrl,
  });
}

export async function runDailyPipeline(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const runDate = getString(args, "run-date");
  if (!runDate) {
    throw Object.assign(new Error("missing_run_date: --run-date is required"), {
      code: "missing_run_date",
    });
  }
  const dryRun = getBool(args, "dry-run", false);
  const rootFolderToken = getString(args, "root-folder-token", DEFAULT_ROOT_FOLDER_TOKEN);
  const startedAt = new Date();

  if (dryRun) {
    await runDryRunPipeline({ runDate, rootFolderToken, startedAt });
    return { dry_run: true, runDate };
  }

  await runLivePipeline({ args, runDate, rootFolderToken, startedAt });
  return { dry_run: false, runDate };
}

async function main() {
  try {
    await runDailyPipeline();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}
