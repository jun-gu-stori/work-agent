import { readJson } from "./lib/paths.mjs";
import {
  mergeSources,
  feishuCreateTimeToIso,
  normalizeFeishuMessage,
} from "./lib/source-merger.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const feishuSample = readJson("scripts/test-fixtures/feishu-source.sample.json");
const slackSample = readJson("scripts/test-fixtures/slack-source.sample.json");
const runDate = "2026-06-12";

const feishuOnly = mergeSources({
  runDate,
  feishuSource: feishuSample,
  slackSource: null,
});
assert(feishuOnly.sources.feishu.present === true, "feishu present");
assert(feishuOnly.sources.slack.present === false, "slack absent");
assert(feishuOnly.sources.slack.warning === "slack_source_missing", "slack warning meta");
assert(feishuOnly.warnings.includes("slack_source_missing"), "slack warning list");
assert(feishuOnly.messages.length === 3, "feishu only message count");
assert(feishuOnly.coverage.sources_present.join(",") === "feishu", "sources_present feishu");

const both = mergeSources({
  runDate,
  feishuSource: feishuSample,
  slackSource: slackSample,
});
assert(both.warnings.length === 0, "no warnings when both present");
assert(both.sources.feishu.present && both.sources.slack.present, "both sources present");
assert(both.coverage.sources_present.length === 2, "two sources in coverage");

assert(
  feishuOnly.sources.slack.messages_count === 0,
  "slack messages_count zero when missing",
);

const dup = both.messages.find((m) => m.message_id === "om_feishu_dup");
const dupSlack=both.messages.find((m)=>m.message_id==="om_feishu_dup" && m.source==="slack"); assert(dup && dup.source === "feishu" && dup.text === "Feishu wins dedup", "dedup feishu kept"); assert(dupSlack && dupSlack.text === "Slack loses dedup", "dedup slack kept");
assert(both.messages.length === 5, "deduped total five messages with source key");

const ids = both.messages.map((m) => m.message_id);
assert(ids[0] === "om_feishu_only", "earliest feishu first");
const last=both.messages[both.messages.length-1]; assert(last.source==="slack" && last.message_id==="om_feishu_dup", "latest slack dup last");
const iso = feishuCreateTimeToIso("2026-06-11 20:43");
assert(iso === "2026-06-11T20:43:00+08:00", "feishu create_time iso");
assert(normalizeFeishuMessage(feishuSample.messages[0]).source === "feishu", "normalized source");
assert(both.coverage.total_messages === 5, "coverage total_messages");
assert(both.coverage.messages_by_source.feishu === 3, "feishu by source after dedup");
assert(both.coverage.messages_by_source.slack === 2, "slack by source after dedup");
assert(both.coverage.matched_project_messages_count === 3, "matched project count");
assert(both.coverage.team_relevant_messages_count === 3, "team relevant count");
assert(both.coverage.active_groups_count === 1, "active_groups_count");
assert(both.coverage.active_channels_count === 1, "active_channels_count");
const slackOnly = mergeSources({ runDate, feishuSource: null, slackSource: slackSample });
assert(slackOnly.warnings.includes("feishu_source_missing"), "feishu missing warning");
assert(slackOnly.messages.length === 2, "slack only messages");
let threw = false;
try {
  mergeSources({ runDate, feishuSource: null, slackSource: null });
} catch (err) {
  threw = true;
  assert(err.code === "no_sources_present" || err.message === "no_sources_present", "no sources");
}
assert(threw, "both missing throws");
console.log("test:source-merger ok", { feishu_only: feishuOnly.messages.length, both: both.messages.length, coverage: both.coverage });
