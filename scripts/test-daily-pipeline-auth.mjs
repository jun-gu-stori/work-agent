import { logPipelineStepError } from "./run-daily-pipeline.mjs";
import fs from "fs";
import path from "path";
import { buildPipelineFailureResult } from "./lib/pipeline-failure.mjs";
import {
  createFeishuAuthExpiredError,
  FEISHU_AUTH_EXPIRED_CODE,
  FEISHU_AUTH_EXPIRED_HINT,
} from "./lib/feishu-auth-errors.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const runDate = "2099-01-02";
const startedAt = new Date("2099-01-02T00:00:00.000Z");
const authErr = createFeishuAuthExpiredError("lark-cli exited 1: token expired");

const result = buildPipelineFailureResult({
  runDate,
  startedAt,
  step: "collect",
  err: authErr,
  finishedAt: new Date("2099-01-02T00:00:05.000Z"),
});

assert(result.status === "failed", "status failed");
assert(result.step === "collect", "step collect");
assert(result.error_code === FEISHU_AUTH_EXPIRED_CODE, "error_code");
assert(result.hint === FEISHU_AUTH_EXPIRED_HINT, "hint");
assert(result.collect.success === false, "collect failed");
assert(result.merge.skipped === true, "merge skipped");

const outDir = path.join("output", runDate);
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, "daily-pipeline-result.json");
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + String.fromCharCode(10));

const written = JSON.parse(fs.readFileSync(outPath, "utf8"));
assert(written.error_code === FEISHU_AUTH_EXPIRED_CODE, "written error_code");
assert(written.hint === FEISHU_AUTH_EXPIRED_HINT, "written hint");

logPipelineStepError("test", new Error("pipeline log smoke"));
console.log("test-daily-pipeline-auth: ok");
