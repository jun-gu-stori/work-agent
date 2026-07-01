import path from "path";
import { pathToFileURL } from "url";
import { parseArgs, getString } from "./lib/parse-args.mjs";
import { projectRoot } from "./lib/paths.mjs";
import { resolveDailyWindow, formatSlackWindowLog } from "./lib/daily-window.mjs";
import { runCollect } from "./collect-feishu.mjs";
import { runSlackCollect } from "./collectors/slack-collector.mjs";
import { runMergeSources } from "./merge-sources.mjs";
import {
  runBuildRawAnalysisInput,
  RAW_ANALYSIS_OUTPUT_FILENAME,
} from "./lib/raw-analysis-input-builder.mjs";
import { runBuildLlmAnalysisInput } from "./lib/llm-analysis-input-builder.mjs";
import { logPipelineStepError } from "./run-daily-pipeline.mjs";

export { RAW_ANALYSIS_OUTPUT_FILENAME };

function toProjectRelative(filePath) {
  if (!filePath) return null;
  const abs = path.isAbsolute(filePath) ? filePath : path.join(projectRoot, filePath);
  const rel = path.relative(projectRoot, abs);
  if (rel.startsWith("..")) return String(filePath).split(path.sep).join("/");
  return rel.split(path.sep).join("/");
}

function isUnsetEnvValue(value) {
  if ([undefined, null].some((v) => Object.is(value, v))) return true;
  return !String(value).trim().length;
}

export function applySaladSlackEnvDefaults(env = process.env) {
  const next = { ...env };
  if (isUnsetEnvValue(next.SLACK_ENABLED)) Object.assign(next,{SLACK_ENABLED:"true"});
  if (isUnsetEnvValue(next.SLACK_CHANNELS)) Object.assign(next,{SLACK_CHANNELS:"auto"});
  return next;
}

export function formatSaladFeishuDone(feishuResult) {
  const groups = feishuResult?.coverage?.groups_collected ?? 0;
  const messages = feishuResult?.token_usage?.messages_read ?? feishuResult?.messages?.length ?? 0;
  const output = toProjectRelative(feishuResult?.output_path) ?? "(none)";
  return ["groups=", groups, " messages=", messages, " output=", output].join("");
}

export function formatSaladMergeDone(mergeResult) {
  const sources = (mergeResult?.merged?.coverage?.sources_present || []).join(",");
  const messages = mergeResult?.merged?.coverage?.total_messages ?? 0;
  const output = toProjectRelative(mergeResult?.output_path) ?? "(none)";
  return ["sources=", sources, " messages=", messages, " output=", output].join("");
}

export function formatSaladRawDone(rawResult) {
  const messages = rawResult?.messages_count ?? 0;
  const output = toProjectRelative(rawResult?.output_path) ?? "(none)";
  return ["messages=", messages, " output=", output].join("");
}

export function formatSaladLlmDone(llmResult) {
  const messages = llmResult?.messages_count ?? 0;
  const ratio = llmResult?.compression_ratio ?? 0;
  const output = toProjectRelative(llmResult?.llm_input_path) ?? "(none)";
  return ["messages=", messages, " ratio=", ratio, " output=", output].join("");
}

export function formatSaladSlackDone(slackResult) {
  return { channels: (slackResult && slackResult.channels_resolved) || 0, messages: (slackResult && slackResult.messages_read) || 0, output: toProjectRelative(slackResult && slackResult.output_path) || "(none)" };
}

export function buildSaladCollectResult({ runDate, feishuResult, slackResult, mergeResult, rawResult, llmResult }) {
  return {
    ok: true,
    run_date: runDate,
    outputs: {
      feishu_source: toProjectRelative(feishuResult && feishuResult.output_path),
      slack_raw: toProjectRelative(slackResult && slackResult.output_path),
      merged_source: toProjectRelative(mergeResult && mergeResult.output_path),
      raw_analysis_input: toProjectRelative(rawResult && rawResult.output_path),
      analysis_input_llm: toProjectRelative(llmResult && llmResult.llm_input_path),
      message_id_map: toProjectRelative(llmResult && llmResult.message_id_map_path),
    },
    stats: {
      feishu_messages: (feishuResult && feishuResult.token_usage && feishuResult.token_usage.messages_read) || (feishuResult && feishuResult.messages && feishuResult.messages.length) || 0,
      slack_messages: (slackResult && slackResult.messages_read) || (slackResult && slackResult.messages_found) || 0,
      merged_messages: (mergeResult && mergeResult.merged && mergeResult.merged.coverage && mergeResult.merged.coverage.total_messages) || 0,
      raw_analysis_messages: (rawResult && rawResult.messages_count) || 0,
      llm_analysis_messages: (llmResult && llmResult.messages_count) || 0,
      llm_compression_ratio: (llmResult && llmResult.compression_ratio) || 0,
    },
  };
}

function applyEnvOverrides(env) {
  const prior = {};
  for (const key of ["SLACK_ENABLED", "SLACK_CHANNELS"]) {
    Object.assign(prior, { [key]: process.env[key] });
    if (Object.hasOwn(env, key)) Object.assign(process.env, { [key]: env[key] });
  }
  return prior;
}

function restoreEnv(prior) {
  for (const key of ["SLACK_ENABLED", "SLACK_CHANNELS"]) {
    if (Object.hasOwn(prior, key)) Object.assign(process.env, { [key]: prior[key] });
    else delete process.env[key];
  }
}

function assertCollectNotSkipped(collectResult) {
  if (collectResult && collectResult.skipped) {
    throw Object.assign(new Error(collectResult.reason || "collect step was skipped"), { code: "collect_skipped" });
  }
}

export async function runSaladCollectPipeline({ args, argv, env, deps } = {}) {
  const effectiveEnv = applySaladSlackEnvDefaults(env || process.env);
  const priorEnv = applyEnvOverrides(effectiveEnv);
  try {
    const resolvedArgs = args || parseArgs(argv || process.argv.slice(2));
    let runDate = getString(resolvedArgs, "run-date");
    if (!runDate) runDate = resolveDailyWindow(resolvedArgs).runDate;
    const pipelineArgs = Object.assign({}, resolvedArgs, { "run-date": runDate, compact: false });
    const runCollectFn = (deps && deps.runCollect) || runCollect;
    const runSlackCollectFn = (deps && deps.runSlackCollect) || runSlackCollect;
    const runMergeSourcesFn = (deps && deps.runMergeSources) || runMergeSources;
    const runBuildRawFn = (deps && deps.runBuildRawAnalysisInput) || runBuildRawAnalysisInput;
    const runBuildLlmFn = (deps && deps.runBuildLlmAnalysisInput) || runBuildLlmAnalysisInput;

    let feishuResult;
    try {
      console.log("[1/5] Collect Feishu...");
      feishuResult = await runCollectFn(pipelineArgs);
      assertCollectNotSkipped(feishuResult);
      console.log("  - done: " + formatSaladFeishuDone(feishuResult));
    } catch (err) {
      logPipelineStepError("collect_feishu", err);
      throw err;
    }

    let slackResult;
    try {
      console.log("[2/5] Collect Slack...");
      const window = resolveDailyWindow(Object.assign({}, resolvedArgs, { "run-date": runDate })).window;
      const windowLog = formatSlackWindowLog(window);
      console.log("  - window: " + windowLog.isoStart + " ~ " + windowLog.isoEnd);
      slackResult = await runSlackCollectFn(Object.assign({}, resolvedArgs, { "run-date": runDate }));
      assertCollectNotSkipped(slackResult);
      const slackDone = formatSaladSlackDone(slackResult);
      console.log("  - active channels=" + slackDone.channels);
      console.log("  - messages=" + slackDone.messages);
      console.log("  - output=" + slackDone.output);
    } catch (err) {
      logPipelineStepError("collect_slack", err);
      throw err;
    }

    let mergeResult;
    try {
      console.log("[3/5] Merge sources...");
      mergeResult = runMergeSourcesFn(Object.assign({}, resolvedArgs, { "run-date": runDate }));
      console.log("  - done: " + formatSaladMergeDone(mergeResult));
    } catch (err) {
      logPipelineStepError("merge_sources", err);
      throw err;
    }

    let rawResult;
    try {
      console.log("[4/5] Build raw analysis input...");
      rawResult = runBuildRawFn(Object.assign({}, resolvedArgs, { "run-date": runDate }));
      console.log("  - done: " + formatSaladRawDone(rawResult));
    } catch (err) {
      logPipelineStepError("build_raw_analysis_input", err);
      throw err;
    }

    let llmResult;
    try {
      console.log("[5/5] Build LLM analysis input...");
      llmResult = runBuildLlmFn(Object.assign({}, resolvedArgs, { "run-date": runDate }));
      console.log("  - done: " + formatSaladLlmDone(llmResult));
    } catch (err) {
      logPipelineStepError("build_llm_analysis_input", err);
      throw err;
    }

    console.log("✅ Salad collect completed");
    return buildSaladCollectResult({ runDate, feishuResult, slackResult, mergeResult, rawResult, llmResult });
  } finally {
    restoreEnv(priorEnv);
  }
}

async function main() {
  try {
    const result = await runSaladCollectPipeline();
    console.log(JSON.stringify(result));
  } catch (err) {
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
