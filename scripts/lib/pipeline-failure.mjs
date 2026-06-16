import path from "path";
import { writeJson } from "./paths.mjs";
import {
  enrichFeishuAuthError,
  FEISHU_AUTH_EXPIRED_CODE,
} from "./feishu-auth-errors.mjs";

export function buildPipelineFailureResult({
  runDate,
  startedAt,
  step,
  err,
  partial = {},
  finishedAt = new Date(),
}) {
  const enriched = enrichFeishuAuthError(err);
  const errorCode = enriched?.code || err?.code || "pipeline_step_failed";
  const hint = enriched?.hint || err?.hint || null;
  const errorMessage =
    enriched instanceof Error ? enriched.message : String(err ?? "unknown error");
  return {
    run_date: runDate,
    status: "failed",
    step,
    error_code: errorCode,
    hint,
    error_message: errorMessage,
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    duration_seconds: (finishedAt.getTime() - startedAt.getTime()) / 1000,
    collect: { success: false, ...(partial.collect || {}) },
    merge: partial.merge ?? { success: false, skipped: true },
    analyze: partial.analyze ?? { success: false, skipped: true },
    publish: partial.publish ?? { success: false, skipped: true },
  };
}

export function reportPipelineFailure({ runDate, startedAt, step, err, partial = {} }) {
  const result = buildPipelineFailureResult({ runDate, startedAt, step, err, partial });
  writeJson(path.join("output", runDate, "daily-pipeline-result.json"), result);
  const { error_code: errorCode, hint, error_message: errorMessage } = result;
  if (errorCode === FEISHU_AUTH_EXPIRED_CODE) {
    console.error(errorCode);
    if (hint) console.error(hint);
  } else {
    console.error(errorCode + ": " + errorMessage);
  }
  process.exit(1);
}
