import {
  isLowValueAck,
  extractEventsConservative,
  buildLlmInput,
  slimMessage,
} from "./lib/event-extractor.mjs";
import { readJson } from "./lib/paths.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const projectRegistry = readJson("config/project-registry.json");

assert(
  isLowValueAck({
    text: "稍等",
    team_relevance_score: 0,
    matched_projects: [],
    has_team_mention: false,
  }),
  "score 0 ack",
);

assert(
  !isLowValueAck({
    text: "稍等",
    team_relevance_score: 3,
    matched_projects: [],
    has_team_mention: false,
    sender_team_scope: "direct_team",
  }),
  "score 3 not ack",
);

const blockerMsg = {
  message_id: "m-blocker-1",
  text: "当前发布被数据库迁移阻塞，需要 DBA 今天处理完才能继续上线",
  chat_id: "oc_test",
  group_name: "Test Group",
  sender_team_scope: "direct_team",
  has_team_mention: false,
  matched_projects: [],
  team_relevance_score: 3,
  sender_name: "Alice",
};

const events = extractEventsConservative([blockerMsg], projectRegistry);
assert(events.length === 1, "blocker event");
assert(events[0].event_type === "blocker", "blocker type");

const ackTeamSender = {
  message_id: "m-ack-1",
  text: "ok",
  sender_team_scope: "direct_team",
  team_relevance_score: 0,
  matched_projects: [],
  has_team_mention: false,
};
assert(extractEventsConservative([ackTeamSender], projectRegistry).length === 0, "no ack event");

const eventMsg = {
  message_id: "m-event-1",
  text: "生产环境故障，服务异常需要立即处理",
  chat_id: "g1",
  group_name: "G1",
  sender_team_scope: "direct_team",
  team_relevance_score: 3,
  matched_projects: [],
  has_team_mention: false,
  sender_name: "Bob",
};

function filler(id, score, extra) {
  const e = extra || {};
  return {
    message_id: id,
    text: e.text || "这是一条用于填充采样的普通团队相关消息内容",
    chat_id: e.chat_id || "g-fill",
    group_name: e.group_name || "Fill",
    sender_team_scope: "direct_team",
    team_relevance_score: score,
    matched_projects: e.matched_projects || [],
    has_team_mention: Boolean(e.has_team_mention),
    mentioned_team_members: e.mentioned_team_members || [],
  };
}

const manyHigh = [];
for (let i = 0; i < 120; i++) {
  manyHigh.push(filler("high-" + i, 3 + (i % 3), { text: "高相关消息 " + i }));
}
const p0Msgs = [];
for (let i = 0; i < 90; i++) {
  p0Msgs.push(filler("p0-" + i, 1, { matched_projects: ["AI"], text: "AI 讨论 " + i }));
}
const mentionMsgs = [];
for (let i = 0; i < 90; i++) {
  mentionMsgs.push(
    filler("tm-" + i, 1, {
      has_team_mention: true,
      mentioned_team_members: [{ name: "Test Direct" }],
    }),
  );
}

const payload = buildLlmInput(
  {
    messages: [eventMsg, ...manyHigh, ...p0Msgs, ...mentionMsgs],
    groups: [],
    coverage: {
      top_active_groups: [{ chat_id: "g-active", name: "Active", message_count: 50 }],
    },
    window: { start: "2026-06-12", end: "2026-06-13" },
    runDate: "2026-06-12",
  },
  projectRegistry,
);

assert(payload.unclassified_high_relevance_messages.length <= 100, "cap 100");
assert(payload.project_relevant_messages_sample.length <= 80, "cap 80");
assert(payload.team_mention_messages_sample.length <= 80, "cap tm 80");

const eventIds = new Set(payload.extracted_events.map((e) => e.message_id));
for (const bucket of [
  payload.unclassified_high_relevance_messages,
  payload.project_relevant_messages_sample,
  payload.team_mention_messages_sample,
]) {
  for (const m of bucket) {
    assert(!eventIds.has(m.message_id), "exclude events");
  }
}

const activeMsgs = [];
for (let i = 0; i < 10; i++) {
  activeMsgs.push(
    filler("act-" + i, i, {
      chat_id: "g-active",
      group_name: "Active",
      text: "Active group message number " + i,
    }),
  );
}

const activePayload = buildLlmInput(
  {
    messages: activeMsgs,
    groups: [],
    coverage: {
      top_active_groups: [{ chat_id: "g-active", name: "Active", message_count: 10 }],
    },
    window: {},
    runDate: "2026-06-12",
  },
  projectRegistry,
);

assert(activePayload.active_group_samples.length === 1, "one group");
assert(activePayload.active_group_samples[0].messages.length === 3, "top 3");
assert(typeof slimMessage(activeMsgs[0]).message_id === "string", "slim");

console.log("test:event-extractor ok");

