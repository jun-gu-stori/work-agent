import path from "path";
import { writeJsonl } from "./raw-jsonl.mjs";
import { ensureDir, outputDirForDate } from "./paths.mjs";

export const EXTRACTED_EVENT_FIELDS = [
  "event_id",
  "message_id",
  "event_type",
  "confidence",
  "text_snippet",
  "chat_id",
  "group_name",
  "channel_name",
  "source",
  "timestamp",
  "create_time",
  "matched_projects",
  "team_relevance_score",
  "sender_name",
];

export function pickExtractedEventFields(event) {
  const out = {};
  for (const key of EXTRACTED_EVENT_FIELDS) {
    out[key] = event?.[key] ?? null;
  }
  return out;
}

export function countEventsBySource(events) {
  const counts = { feishu: 0, slack: 0, total: 0 };
  for (const ev of events || []) {
    counts.total += 1;
    if (ev?.source === "feishu") counts.feishu += 1;
    else if (ev?.source === "slack") counts.slack += 1;
  }
  return counts;
}

export function writeExtractedEventsJsonl(runDate, extractedEvents) {
  const eventsDir = path.join(outputDirForDate(runDate), "events");
  ensureDir(eventsDir);
  const all = (extractedEvents || []).map(pickExtractedEventFields);
  const feishu = all.filter((e) => e.source === "feishu");
  const slack = all.filter((e) => e.source === "slack");
  const paths = {
    feishu: writeJsonl(path.join(eventsDir, "feishu-events.jsonl"), feishu),
    slack: writeJsonl(path.join(eventsDir, "slack-events.jsonl"), slack),
    all: writeJsonl(path.join(eventsDir, "all-events.jsonl"), all),
  };
  return {
    paths,
    counts: { total: all.length, feishu: feishu.length, slack: slack.length },
  };
}
