import {
  formatFeishuCollectProgressDone,
  formatSlackCollectProgressDone,
  formatMergeProgressDone,
  formatBuildProgressDone,
} from "./run-daily-pipeline.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

{
  assert(
    formatFeishuCollectProgressDone({
      coverage: { groups_collected: 9 },
      token_usage: { messages_read: 58 },
      output_path: "output/2026-06-29/raw/feishu.jsonl",
    }) === "groups=9 messages=58 output=output/2026-06-29/raw/feishu.jsonl",
    "feishu format",
  );
}

{
  assert(
    formatSlackCollectProgressDone({
      channels_resolved: 19,
      messages_read: 197,
      output_path: "output/2026-06-29/raw/slack.jsonl",
    }) === "channels=19 messages=197 output=output/2026-06-29/raw/slack.jsonl",
    "slack format",
  );
}

{
  assert(
    formatMergeProgressDone({
      merged: {
        coverage: {
          sources_present: ["feishu", "slack"],
          total_messages: 255,
        },
      },
    }) === "sources=feishu,slack messages=255",
    "merge format",
  );
}

{const out = formatBuildProgressDone({
  events_counts: { total: 12, feishu: 8, slack: 4 },
});
assert(out === "total=12 feishu=8 slack=4", "build format");}

console.log("test-daily-pipeline-progress: ok");
