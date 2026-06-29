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
import { reportPipelineFailure } from "./lib/pipeline-failure.mjs";
import { resolveDailyWindow } from "./lib/daily-window.mjs";
import { checkFeishuUserAuth } from "./lib/feishu-auth-check.mjs";
import { checkSlackAuth } from "./lib/slack-auth-check.mjs";
import { runSlackCollect } from "./collectors/slack-collector.mjs";
import { isSlackEnabled, getSlackConfig } from "./lib/slack-config.mjs";
import { readJsonl } from "./lib/raw-jsonl.mjs";

function logPipelineStepError(step, err) {
  const e = err instanceof Error ? err : new Error(String(err ?? "unknown error"));
  console.error("pipeline step failed: step=" + step);
  console.error("  err.name: " + (e.name || "(none)"));
  console.error("  err.message: " + (e.message || "(none)"));
  console.error("  err.code: " + (e.code || "(none)"));
  if (e.stack) console.error("  err.stack:\n" + e.stack);
  const cause = e.cause;
  if (cause != null) {
    const c = cause instanceof Error ? cause : new Error(String(cause));
    console.error("  err.cause.name: " + (c.name || "(none)"));
    console.error("  err.cause.message: " + (c.message || "(none)"));
    console.error("  err.cause.code: " + (c.code || "(none)"));
    if (c.stack) console.error("  err.cause.stack:\n" + c.stack);
  }
}

export { logPipelineStepError };

export function formatFeishuCollectProgressDone(collectResult) {
  const groups = collectResult?.coverage?.groups_collected ?? 0;
  const messages = collectResult?.token_usage?.messages_read ?? 0;
  const output = collectResult?.output_path ?? "(none)";
  return "groups=" + groups + " messages=" + messages + " output=" + output;
}
export function formatSlackCollectProgressDone(slackResult) {
  const channels = slackResult?.channels_resolved ?? 0;
  const messages = slackResult?.messages_read ?? slackResult?.messages_found ?? 0;
  const output = slackResult?.output_path ?? ("none");
  return "channels=" + channels + " messages=" + messages + " output=" + output;
}
export function formatMergeProgressDone(mergeResult) {
  const sources = (mergeResult?.merged?.coverage?.sources_present || []).join(",");
  const messages = mergeResult?.merged?.coverage?.total_messages ?? 0;
  return "sources=" + sources + " messages=" + messages;
}

export function formatBuildProgressDone(buildResult) {
  const counts = buildResult?.events_counts || {};
  return "total=" + (counts.total ?? 0) + " feishu=" + (counts.feishu ?? 0) + " slack=" + (counts.slack ?? 0);
}

function plannedNpmCommands(runDate, rootFolderToken) {
  const commands = [
    "npm run check:auth",
    "npm run collect -- --run-date " + runDate + " --compact",
  ];
  if (isSlackEnabled()) {
    commands.push("npm run collect:slack -- --run-date " + runDate);
  }
  commands.push(
    "npm run merge:sources -- --run-date " + runDate,
    "npm run build:analysis-input -- --run-date " + runDate,
    "npm run analyze:daily -- --run-date " + runDate,
  );
  let publishCmd = "npm run publish:daily -- --run-date " + runDate;
  if (rootFolderToken && rootFolderToken !== DEFAULT_ROOT_FOLDER_TOKEN) {
    publishCmd += " --root-folder-token " + rootFolderToken;
  }
  commands.push(publishCmd);
  return commands;
}

function collectPartialFromResult(collectResult, slackMessagesRead = 0) {
  if (!collectResult) return { success: false };
  const feishuMessagesRead =
    collectResult.token_usage?.messages_read ??
    collectResult.messages?.length ??
    0;
  const messagesRead = feishuMessagesRead + slackMessagesRead;
  const activeGroupsCount = collectResult.coverage?.active_groups_count ?? 0;
  return {
    success: true,
    active_groups_count: activeGroupsCount,
    messages_read: messagesRead,
  };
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
  feishuMessagesRead,
  slackMessagesRead,
  slackEnabled = false,
  eventsExtracted,
  coverageScore,
  tokenUsage,
  docUrl,
}) {
  console.log("");
  console.log("Run date: " + runDate);
  console.log("Duration: " + formatDuration(durationSeconds));
  console.log("Messages read: " + messagesRead);
  console.log("  - Feishu: " + feishuMessagesRead);
  if (slackEnabled) {
    console.log("  - Slack: " + slackMessagesRead);
  }
  console.log("Events extracted: " + eventsExtracted);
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
  const mergeIdx = isSlackEnabled() ? 3 : 2;
  const buildIdx = mergeIdx + 1;
  const analyzeIdx = buildIdx + 1;
  const publishIdx = analyzeIdx + 1;
  console.log("[1/6] Auth check...");
  console.log(commands[0]);
  console.log("[2/6] Collect...");
  console.log(commands[1]);
  if (isSlackEnabled()) {
    console.log(commands[2]);
  }
  console.log("[3/6] Merge...");
  console.log(commands[mergeIdx]);
  console.log("[4/6] Build analysis input...");
  console.log(commands[buildIdx]);
  console.log("[5/6] Analyze...");
  console.log(commands[analyzeIdx]);
  console.log("[6/6] Publish...");
  console.log(commands[publishIdx]);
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
  console.log("Auth check...");
  try {
    checkFeishuUserAuth();
    await checkSlackAuth();
  } catch (err) {
    logPipelineStepError("auth", err);
    reportPipelineFailure({ runDate, startedAt, step: "auth", err });
  }
  console.log("[1/5] Collect...");
  const collectArgs = { ...args, compact: true };
  let collectResult;
  try {
    console.log("  - Collect Feishu start");
    collectResult = await runCollect(collectArgs);
    console.log("  - Collect Feishu done: " + formatFeishuCollectProgressDone(collectResult));
  } catch (err) {
    logPipelineStepError("collect", err);
    reportPipelineFailure({ runDate, startedAt, step: "collect", err });
  }
  let slackMessagesRead = 0;
  if (isSlackEnabled()) {
    try {
      console.log("  - Collect Slack start");
      const slackResult = await runSlackCollect({ ...collectArgs, "run-date": runDate });
      if (!slackResult.skipped) {
        slackMessagesRead = slackResult.messages_read ?? slackResult.messages_found ?? 0;
        console.log("  - Collect Slack done: " + formatSlackCollectProgressDone(slackResult));
      }
    } catch (err) {
      logPipelineStepError("collect_slack", err);
      reportPipelineFailure({ runDate, startedAt, step: "collect_slack", err, partial: { collect: collectPartialFromResult(collectResult, slackMessagesRead) } });
    }
  }

  if (collectResult.skipped) {
    const collectSkippedErr = Object.assign(new Error(collectResult.reason || "collect step was skipped"), {
      code: "collect_skipped",
    });
    logPipelineStepError("collect", collectSkippedErr);
    reportPipelineFailure({
      runDate,
      startedAt,
      step: "collect",
      err: collectSkippedErr,
      partial: {
        collect: {
          success: false,
          skipped: true,
          reason: collectResult.reason || null,
        },
      },
    });
  }

  console.log("[2/5] Merge sources...");
  let mergeResult;
  try {
    mergeResult = runMergeSources({ "run-date": runDate });
    console.log("  - Merge done: " + formatMergeProgressDone(mergeResult));
  } catch (err) {
    logPipelineStepError("merge", err);
    reportPipelineFailure({
      runDate,
      startedAt,
      step: "merge",
      err,
      partial: {
        collect: collectPartialFromResult(collectResult, slackMessagesRead),
        merge: { success: false, skipped: false },
      },
    });
  }

  console.log("[3/5] Build analysis input...");
  let buildResult;
  try {
    buildResult = runBuildAnalysisInput({ "run-date": runDate });
    console.log("  - Extracted events: " + formatBuildProgressDone(buildResult));
  } catch (err) {
    logPipelineStepError("build_analysis_input", err);
    reportPipelineFailure({
      runDate,
      startedAt,
      step: "build_analysis_input",
      err,
      partial: {
        collect: collectPartialFromResult(collectResult, slackMessagesRead),
        merge: { success: true, skipped: false },
      },
    });
  }

  console.log("[4/5] Analyze daily...");
  let analyzeResult;
  try {
    analyzeResult = await runAnalyzeDailyReport(args);
  } catch (err) {
    logPipelineStepError("analyze", err);
    reportPipelineFailure({
      runDate,
      startedAt,
      step: "analyze",
      err,
      partial: {
        collect: collectPartialFromResult(collectResult, slackMessagesRead),
        merge: { success: true, skipped: false },
        analyze: { success: false, skipped: false },
      },
    });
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
    logPipelineStepError("publish", err);
    reportPipelineFailure({
      runDate,
      startedAt,
      step: "publish",
      err,
      partial: {
        collect: collectPartialFromResult(collectResult, slackMessagesRead),
        merge: { success: true, skipped: false },
        analyze: { success: true, skipped: false },
      },
    });
  }

  writeJson(path.join("output", runDate, "publish-result.json"), publishResult);

  const finishedAt = new Date();
  const durationSeconds = (finishedAt.getTime() - startedAt.getTime()) / 1000;
  const feishuMessagesRead =
    collectResult.token_usage?.messages_read ??
    collectResult.messages?.length ??
    0;
  const messagesRead = feishuMessagesRead + (slackMessagesRead || 0);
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
  const eventsExtracted = dailyReport.report_quality?.events_used ?? "(none)";
  printSummary({
    runDate,
    durationSeconds,
    messagesRead,
    feishuMessagesRead,
    slackEnabled: isSlackEnabled(),
    slackMessagesRead: isSlackEnabled() ? slackMessagesRead || 0 : 0,
    eventsExtracted,
    coverageScore: coverageScore ?? "(none)",
    tokenUsage: totalTokens,
    docUrl,
  });
}

export function resolvePipelineRunDate(args) {
  const resolved = resolveDailyWindow(args);
  args["run-date"] = resolved.runDate;
  return resolved;
}

export async function runDailyPipeline(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const startedAt = new Date();
  let resolved;
  try {
    resolved = resolvePipelineRunDate(args);
  } catch (err) {
    throw err;
  }
  const runDate = resolved.runDate;
  if (resolved.skip) {
    const scheduleErr = Object.assign(new Error(resolved.reason || "no_report_day"), {
      code: "no_report_day",
    });
    logPipelineStepError("schedule", scheduleErr);
    reportPipelineFailure({
      runDate,
      startedAt,
      step: "schedule",
      err: scheduleErr,
    });
  }
  const dryRun = getBool(args, "dry-run", false);
  const rootFolderToken = getString(args, "root-folder-token", DEFAULT_ROOT_FOLDER_TOKEN);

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
    logPipelineStepError("main", err);
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}
