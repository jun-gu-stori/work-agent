import {
  compactAnalysisInput,
  toTraceRecord,
  DEFAULT_COMPACT_OPTIONS,
} from "./lib/analysis-compactor.mjs";
import { readJson } from "./lib/paths.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const projectRegistry = readJson("config/project-registry.json");

const sharedId = "dup-msg-1";
const llmInput = {
  window: { start: "2026-06-12", end: "2026-06-13" },
  llm_input_summary: {
    total_messages: 10,
    extracted_events_count: 1,
    active_groups_sampled: 1,
  },
  extracted_events: [
    {
      event_id: "ev-incident-1",
      message_id: sharedId,
      event_type: "incident",
      confidence: "high",
      text_snippet: "生产故障",
      chat_id: "g1",
      group_name: "Ops",
      matched_projects: ["BIPA"],
      team_relevance_score: 4,
      sender_name: "Alice",
    },
  ],
  unclassified_high_relevance_messages: [
    {
      message_id: sharedId,
      create_time: 1000,
      text: "生产故障需要立即处理",
      chat_id: "g1",
      group_name: "Ops",
      sender_name: "Alice",
      sender_team_scope: "direct_team",
      mentioned_team_members: [],
      matched_projects: ["BIPA"],
      team_relevance_score: 4,
    },
    {
      message_id: "msg-low",
      create_time: 900,
      text: "普通消息",
      chat_id: "g1",
      group_name: "Ops",
      sender_name: "Bob",
      sender_team_scope: "unknown",
      mentioned_team_members: [],
      matched_projects: ["Home"],
      team_relevance_score: 3,
    },
  ],
  project_relevant_messages_sample: [
    {
      message_id: sharedId,
      create_time: 1000,
      text: "生产故障需要立即处理",
      chat_id: "g1",
      group_name: "Ops",
      sender_name: "Alice",
      sender_team_scope: "direct_team",
      mentioned_team_members: [],
      matched_projects: ["BIPA"],
      team_relevance_score: 4,
    },
  ],
  team_mention_messages_sample: [],
  active_group_samples: [
    {
      chat_id: "g1",
      group_name: "Ops",
      messages: [
        {
          message_id: "msg-peer",
          create_time: 950,
          text: "同群上下文",
          chat_id: "g1",
          group_name: "Ops",
          sender_name: "Carol",
          sender_team_scope: "extended_team",
          mentioned_team_members: [],
          matched_projects: ["BIPA"],
          team_relevance_score: 3,
        },
      ],
    },
  ],
};

const compact = compactAnalysisInput(llmInput, {}, projectRegistry);
assert(compact.audit.deduped_messages_count === 3, "dedupe by message_id");
assert(compact.audit.source_sample_messages_count >= 4, "source sample count");

const trace = toTraceRecord(
  {
    message_id: "t1",
    text: "hello",
    chat_id: "c",
    group_name: "G",
    sender_name: "S",
    sender_team_scope: "direct_team",
    mentioned_team_members: [],
    matched_projects: ["AI"],
    create_time: 123,
  },
  120,
);
assert(trace.message_id === "t1" && trace.text_snippet === "hello", "trace fields");
assert(trace.created_at === 123, "created_at from create_time");

assert(compact.events.length === 1, "one event");
assert(compact.events[0].event_type === "incident", "incident event");
assert(Array.isArray(compact.events[0].evidence), "evidence array");
assert(compact.important_messages.every((m) => m.message_id !== sharedId), "exclude primary");

assert(compact.project_sections.BIPA?.event_ids.length === 1, "BIPA event section");
assert(
  compact.project_sections.Home?.message_ids.includes("msg-low"),
  "Home message section",
);

assert(compact.team_sections.direct_team.event_ids.length === 1, "direct team event");
assert(
  compact.team_sections.unknown_but_project_relevant.message_ids.includes("msg-low"),
  "unknown project relevant",
);

const huge = [];
for (let i = 0; i < 200; i++) {
  huge.push({
    message_id: "bulk-" + i,
    create_time: 2000 + i,
    text: "X".repeat(500),
    chat_id: "g-bulk",
    group_name: "Bulk",
    sender_name: "Bulk",
    sender_team_scope: "direct_team",
    mentioned_team_members: [],
    matched_projects: ["AI"],
    team_relevance_score: 3,
  });
}

const truncated = compactAnalysisInput(
  {
    window: {},
    extracted_events: [],
    unclassified_high_relevance_messages: huge,
    project_relevant_messages_sample: [],
    team_mention_messages_sample: [],
    active_group_samples: [],
  },
  { max_chars_important_messages: 5000, max_important_messages: 200, max_chars_events: 60000 },
  projectRegistry,
);

assert(truncated.audit.important_messages_truncated === true, "important truncated");
assert(truncated.audit.truncated_reason != null, "char budget truncation");
assert(truncated.important_messages.length < 200, "truncated messages");

const rankInput = {
  window: {},
  extracted_events: [
    {
      event_id: "ev-blocker",
      message_id: "m-blocker",
      event_type: "blocker",
      confidence: "high",
      chat_id: "g2",
      group_name: "G2",
      matched_projects: ["AI"],
      team_relevance_score: 2,
      create_time: 100,
    },
    {
      event_id: "ev-progress",
      message_id: "m-progress",
      event_type: "progress",
      confidence: "medium",
      chat_id: "g2",
      group_name: "G2",
      matched_projects: [],
      team_relevance_score: 3,
      create_time: 200,
    },
  ],
  unclassified_high_relevance_messages: [],
  project_relevant_messages_sample: [],
  team_mention_messages_sample: [],
  active_group_samples: [],
};

const ranked = compactAnalysisInput(rankInput, {}, projectRegistry);
assert(ranked.events[0].event_id === "ev-blocker", "blocker ranks above progress");

assert(DEFAULT_COMPACT_OPTIONS.max_events === 50, "default max_events");

const separateBudgetInput = {
  window: {},
  extracted_events: [
    {
      event_id: "ev-sep-1",
      message_id: "m-ev-1",
      event_type: "incident",
      confidence: "high",
      text: "E".repeat(40),
      chat_id: "g-sep-ev",
      group_name: "SepEv",
      matched_projects: ["BIPA"],
      team_relevance_score: 4,
      create_time: 100,
    },
  ],
  unclassified_high_relevance_messages: [],
  project_relevant_messages_sample: [],
  team_mention_messages_sample: [],
  active_group_samples: [],
};

for (let i = 0; i < 30; i++) {
  separateBudgetInput.unclassified_high_relevance_messages.push({
    message_id: "sep-msg-" + i,
    create_time: 2000 + i,
    text: "context " + i,
    chat_id: "g-sep",
    group_name: "Sep",
    sender_name: "U",
    sender_team_scope: "direct_team",
    mentioned_team_members: [{ name: "T", team_scope: "direct_team" }],
    matched_projects: i % 2 === 0 ? ["BIPA"] : ["Home"],
    team_relevance_score: 3,
  });
}

const separate = compactAnalysisInput(
  separateBudgetInput,
  { max_chars_events: 500, max_chars_important_messages: 5000 },
  projectRegistry,
);
assert(separate.events.length > 0, "events bucket gets items under tiny events budget");
assert(separate.important_messages.length > 0, "important bucket gets items");
assert(separate.audit.chars_events <= 500, "events stay within events char budget");
assert(
  separate.audit.chars_important_messages <= 5000,
  "important messages stay within their char budget",
);

const evidenceInput = {
  window: {},
  extracted_events: [
    {
      event_id: "ev-ev",
      message_id: "m-primary",
      event_type: "blocker",
      confidence: "high",
      text: "primary",
      chat_id: "g-ev",
      group_name: "Ev",
      matched_projects: [],
      team_relevance_score: 1,
      create_time: 1,
    },
  ],
  unclassified_high_relevance_messages: [
    {
      message_id: "m-e1",
      create_time: 2,
      text: "W".repeat(500),
      chat_id: "g-ev",
      group_name: "Ev",
      sender_team_scope: "direct_team",
      mentioned_team_members: [],
      matched_projects: [],
      team_relevance_score: 3,
    },
    {
      message_id: "m-e2",
      create_time: 3,
      text: "V".repeat(500),
      chat_id: "g-ev",
      group_name: "Ev",
      sender_team_scope: "direct_team",
      mentioned_team_members: [],
      matched_projects: [],
      team_relevance_score: 3,
    },
  ],
  project_relevant_messages_sample: [],
  team_mention_messages_sample: [],
  active_group_samples: [],
};

const evCompact = compactAnalysisInput(
  evidenceInput,
  { max_evidence_per_event: 2, max_chars_per_evidence: 220 },
  projectRegistry,
);
assert(evCompact.events[0].evidence.length <= 2, "at most two evidence items");
for (const item of evCompact.events[0].evidence) {
  assert(item.text_snippet.length <= 220, "evidence snippets respect max_chars_per_evidence");
}
assert(
  evCompact.events[0].text_snippet.length <= 350,
  "primary uses max_chars_per_message default",
);



assert(compact.audit.chars_sections <= 20000, "sections within budget");
assert(compact.audit.estimated_chars <= 120000, "total within max_chars_total");

console.log("test:analysis-compactor ok");
