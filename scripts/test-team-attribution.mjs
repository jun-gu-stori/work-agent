import {
  buildTeamLookup,
  loadTeamRegistry,
  matchTeamMember,
  normalizeSender,
  attachTeamAttribution,
  summarizeTeamCoverage,
  extractMentionsFromMessage,
} from "./lib/team-attribution.mjs";
import { TEST_TEAM_REGISTRY } from "./lib/mock-fixtures.mjs";
import { readJson } from "./lib/paths.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const lookup = buildTeamLookup(TEST_TEAM_REGISTRY);
const projectRegistry = readJson("config/project-registry.json");

assert(normalizeSender("ou_test_direct").user_id === "ou_test_direct");
assert(normalizeSender({ open_id: "ou_test_extended", display_name: "Extended" }).user_id === "ou_test_extended");
assert(normalizeSender({ id: "ou_unknown_external", name: "Guest" }).user_id === "ou_unknown_external");

const directMsg = attachTeamAttribution(
  { sender: { id: "ou_test_direct", name: "Test Direct" } },
  lookup,
  { projectRegistry },
);
assert(directMsg.sender_team_scope === "direct_team");
assert(directMsg.sender_team_member_name === "Test Direct");

const extendedMsg = attachTeamAttribution(
  { sender: { id: "ou_test_extended", name: "Test Extended" } },
  lookup,
  { projectRegistry },
);
assert(extendedMsg.sender_team_scope === "extended_team");
assert(extendedMsg.sender_team_member_name === "Test Extended");

const nameFallbackMsg = attachTeamAttribution(
  { sender: { id: "ou_wrong_id", name: "Test Direct" } },
  lookup,
  { projectRegistry },
);
assert(nameFallbackMsg.sender_team_scope === "direct_team");
assert(nameFallbackMsg.sender_team_member_name === "Test Direct");

const mentionDirectMsg = attachTeamAttribution(
  {
    sender: { id: "ou_unknown_external", name: "External Guest" },
    raw: {
      mentions: [{ user_id: "ou_test_direct", name: "Test Direct" }],
    },
    text: "please review",
  },
  lookup,
  { projectRegistry },
);
assert(mentionDirectMsg.has_team_mention === true);
assert(mentionDirectMsg.mentioned_direct_team_members.length === 1);

const mentionExtendedMsg = attachTeamAttribution(
  {
    sender: { id: "ou_unknown_external", name: "External Guest" },
    raw: {
      mentions: [{ user_id: "ou_test_extended", name: "Test Extended" }],
    },
    text: "ping",
  },
  lookup,
  { projectRegistry },
);
assert(mentionExtendedMsg.mentioned_extended_team_members.length === 1);

const textMentionMsg = attachTeamAttribution(
  {
    sender: { id: "ou_unknown_external", name: "External Guest" },
    text: "please loop in @Test Direct on this",
  },
  lookup,
  { projectRegistry },
);
assert(textMentionMsg.has_team_mention === true);
assert(textMentionMsg.mentioned_team_members[0].name === "Test Direct");

const cnTextMentionMsg = attachTeamAttribution(
  {
    sender: { id: "ou_unknown_external", name: "External Guest" },
    text: "请 @测试姓名 看一下",
  },
  lookup,
  { projectRegistry },
);
assert(cnTextMentionMsg.mentioned_team_members.some((m) => m.name === "测试姓名"));

const structured = extractMentionsFromMessage({
  mentions: [{ id: "ou_test_direct", name: "Test Direct" }],
  content: JSON.stringify({ mentions: [{ user_id: "ou_test_extended", name: "Test Extended" }] }),
});
assert(structured.length >= 2);

const unknownMsg = attachTeamAttribution(
  { sender: { id: "ou_unknown_external", name: "External Guest" } },
  lookup,
  { projectRegistry },
);
assert(unknownMsg.sender_team_scope === "unknown");
assert(unknownMsg.sender_team_member_name === null);

const summary = summarizeTeamCoverage([
  directMsg,
  extendedMsg,
  unknownMsg,
  directMsg,
  mentionDirectMsg,
]);
assert(summary.direct_team_messages_count === 2);
assert(summary.sender_direct_team_messages_count === 2);
assert(summary.extended_team_messages_count === 1);
assert(summary.unknown_sender_messages_count === 2);
assert(summary.mentioned_direct_team_messages_count >= 1);
assert(summary.team_relevant_messages_count >= 1);
assert(summary.active_team_members.length === 2);
assert(summary.top_team_members_by_message_count[0].message_count === 2);

const realLookup = buildTeamLookup(loadTeamRegistry());

function assertMatch(name, expectedName, expectedScope) {
  const m = matchTeamMember(null, name, realLookup);
  if (expectedName === null) {
    assert(m === null, `expected null for ${name}, got ${JSON.stringify(m)}`);
    return;
  }
  assert(m !== null, `expected match for ${name}`);
  assert(m.name === expectedName, `name for ${name}: expected ${expectedName}, got ${m.name}`);
  assert(m.team_scope === expectedScope, `scope for ${name}: expected ${expectedScope}, got ${m.team_scope}`);
}

assertMatch("shawn.zhang", "张鑫", "direct_team");
assertMatch("Shawn Zhang", "张鑫", "direct_team");
assertMatch("wei.peng", "彭帷", "extended_team");
assertMatch("Wei Peng", "彭帷", "extended_team");
assertMatch("leonardo.gonzalez", null);

const aliasMentionMsg = attachTeamAttribution(
  {
    sender: { id: "ou_unknown_external", name: "External Guest" },
    text: "cc @Shawn Zhang @Wei Peng",
  },
  realLookup,
  { projectRegistry },
);
assert(aliasMentionMsg.mentioned_team_members.some((m) => m.name === "张鑫"));
assert(aliasMentionMsg.mentioned_team_members.some((m) => m.name === "彭帷"));

const noIanMsg = attachTeamAttribution(
  {
    sender: { id: "ou_unknown_external", name: "External Guest" },
    text: "Storians confirmation policy",
  },
  realLookup,
  { projectRegistry },
);
assert(!noIanMsg.mentioned_team_members.some((m) => m.name === "陈超帆"));


console.log("test:team-attribution ok");
