import { resolveDailyWindow } from "./lib/daily-window.mjs";
import { resolvePipelineRunDate } from "./run-daily-pipeline.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const args = {};
const resolved = resolvePipelineRunDate(args);
assert(args["run-date"] === resolved.runDate, "sets run-date on args");
assert(Boolean(resolved.runDate), "run-date present");

const sun = resolveDailyWindow({ "run-date": "2026-06-14" });
assert(sun.skip && sun.reason === "no_report_day", "sunday skip direct");

console.log("test-daily-pipeline-run-date: ok");
