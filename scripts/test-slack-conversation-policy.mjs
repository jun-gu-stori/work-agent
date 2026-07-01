import path from "path";
import { fileURLToPath } from "url";
import {
  normalizePolicy,
  applyConversationPolicy,
  shouldExcludeByPolicy,
  isForceIncluded,
  loadSlackConversationPolicy,
  applyHistoryProbeTypePolicy,
} from "./lib/slack-conversation-policy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}


function convChannel(name, extra = {}) {
  return { id: "C" + name, name, is_im: false, is_mpim: false, is_private: false, ...extra };
}
function convIm(user) {
  return { id: "D" + user, user, is_im: true, is_mpim: false };
}
function convMpim(name) {
  return { id: "G" + name, name, is_im: false, is_mpim: true };
}

{
  const policy = normalizePolicy({});
  const conv = convChannel("tmp-urgent-channel");
  assert(!shouldExcludeByPolicy(conv, policy), "tmp-urgent-channel should not be excluded by default");
  const applied = applyConversationPolicy([conv], policy);
  assert(applied.kept.length === 1, "tmp-urgent-channel kept");
  assert(applied.excludedByPolicy.channels === 0, "no channel exclusions");
}

{
  const policy = loadSlackConversationPolicy({});
  const conv = convChannel("team-stori");
  assert(shouldExcludeByPolicy(conv, policy), "team-stori excluded");
  const applied = applyConversationPolicy([conv], policy);
  assert(applied.kept.length === 0, "team-stori not kept");
  assert(applied.excludedByPolicy.channels === 1, "one channel excluded");
}

{
  const policy = normalizePolicy({
    exclude: { channels: ["dogfooding-stori"], dm_users: [], mpim: [] },
    include: { channels: ["dogfooding-stori"], dm_users: [], mpim: [] },
  });
  const conv = convChannel("dogfooding-stori");
  assert(isForceIncluded(conv, policy), "force included");
  const applied = applyConversationPolicy([conv], policy);
  assert(applied.kept.length === 1, "dogfooding-stori kept via include");
  assert(applied.excludedByPolicy.channels === 0, "not counted excluded");
}

{
  const policy = loadSlackConversationPolicy({});
  const conv = convIm("USLACK");
  assert(shouldExcludeByPolicy(conv, policy), "USLACK im excluded");
  const applied = applyConversationPolicy([conv], policy);
  assert(applied.excludedByPolicy.im === 1, "im exclusion count");
  assert(applied.kept.length === 0, "USLACK not kept");
}

{
  const noPrefix = normalizePolicy({});
  assert(noPrefix.dangerous_channel_prefixes.length === 0, "default empty prefixes");
  assert(!shouldExcludeByPolicy(convChannel("status-alerts"), noPrefix), "status-alerts not excluded without opt-in");
  const withPrefix = normalizePolicy({
    dangerous_channel_prefixes: ["status-"],
    exclude: { channels: [], dm_users: [], mpim: [] },
    include: { channels: [], dm_users: [], mpim: [] },
  });
  assert(shouldExcludeByPolicy(convChannel("status-alerts"), withPrefix), "status- prefix when configured");
  assert(!shouldExcludeByPolicy(convChannel("alerts-general"), withPrefix), "non-matching name kept");
}

{
  const policy = normalizePolicy({
    exclude: {
      channels: ["help-slack", "private-x"],
      dm_users: ["USLACK"],
      mpim: ["mpdm-old-group-name-1"],
    },
    include: { channels: [], dm_users: [], mpim: [] },
  });
  const conversations = [
    convChannel("help-slack"),
    convChannel("private-x", { is_private: true }),
    convIm("USLACK"),
    convMpim("mpdm-old-group-name-1"),
    convChannel("other"),
  ];
  const applied = applyConversationPolicy(conversations, policy);
  assert(applied.kept.length === 1 && applied.kept[0].name === "other", "only other kept");
  assert(applied.excludedByPolicy.channels === 2, "public+private channel exclusions");
  assert(applied.excludedByPolicy.im === 1, "im exclusion");
  assert(applied.excludedByPolicy.mpim === 1, "mpim exclusion");
}

{
  const policy = loadSlackConversationPolicy({
    slackConversationPolicyPath: path.join(projectRoot, ".tmp", "missing-slack-policy-test.json"),
  });
  assert(!shouldExcludeByPolicy(convChannel("help-slack"), policy), "missing file gives empty policy");
}


{
  const policy = normalizePolicy({
    exclude: { channels: [], dm_users: [], mpim: [] },
    include: { channels: [], dm_users: [], mpim: [] },
  });
  const mpim = convMpim("some-mpim-group");
  const mpimFiltered = applyHistoryProbeTypePolicy([mpim], policy);
  assert(mpimFiltered.kept.length === 0, "mpim not in include excluded from history probe");
  assert(mpimFiltered.excludedByType.mpim === 1, "mpim type exclusion count");
}

{
  const policy = normalizePolicy({
    exclude: { channels: [], dm_users: [], mpim: [] },
    include: { channels: [], dm_users: ["U1"], mpim: [] },
  });
  const im = convIm("U1");
  const imFiltered = applyHistoryProbeTypePolicy([im], policy);
  assert(imFiltered.kept.length === 1, "im in include.dm_users allowed for history probe");
  assert(imFiltered.excludedByType.im === 0, "no im type exclusion");
}


{
  const policy = loadSlackConversationPolicy({});
  const conv = convChannel("cx-voc-stori-green");
  assert(shouldExcludeByPolicy(conv, policy), "cx-voc-stori-green excluded");
  const applied = applyConversationPolicy([conv], policy);
  assert(applied.kept.length === 0, "cx-voc-stori-green not kept");
}

{
  const policy = loadSlackConversationPolicy({});
  for (const name of [
    "temp--interest-calculation-change-request",
    "proj--migration-storicore-indra",
    "tmp-missing-mps",
  ]) {
    const conv = convChannel(name);
    assert(shouldExcludeByPolicy(conv, policy), name + " excluded");
    const applied = applyConversationPolicy([conv], policy);
    assert(applied.kept.length === 0, name + " not kept");
  }
}

{
  const policy = loadSlackConversationPolicy({});
  const conv = convChannel("status-firebase-prod");
  assert(shouldExcludeByPolicy(conv, policy), "status-firebase-prod excluded");
  const applied = applyConversationPolicy([conv], policy);
  assert(applied.kept.length === 0, "status-firebase-prod not kept");
}

console.log("test-slack-conversation-policy: ok");
