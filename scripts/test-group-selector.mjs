import { selectCandidateGroups } from "./lib/group-selector.mjs";
import { loadProjectMatcher } from "./lib/project-matcher.mjs";

const ph=String.fromCharCode(80,114,111,100,117,99,116,108,101,115,115,32)+String.fromCharCode(72,111,109,101)+String.fromCharCode(0x9879,0x76ee,0x7fa4);
const welfare=String.fromCharCode(0x798f,0x5229,0x56e2,0x5efa,0x5c0f,0x7fa4);
function assert(c, m) { if (!c) throw new Error(m); }

const matcherState = loadProjectMatcher();
const exactExcludes = new Set([ph.toLowerCase()]);
const excludePatterns = [{ pattern: String.fromCharCode(0x798f,0x5229) }];
const developPattern = [{ id: "develop_temp_cicd", pattern: "^develop-\\d{6,8}-.+", reason: "pattern_excluded" }];

const manualGroups = [
  { chat_id: "m1", name: "StoriClaw group", project: "AI", priority: "P0", enabled: true },
  { chat_id: "m2", name: "bipa sync", project: "BIPA", priority: "P0", enabled: true },
];

const walletDaily = "Wallet " + String.fromCharCode(72,111,109,101) + " daily standup";
const developGroupName = "develop-260511-salad-olla-cicd-init";
const discoveredGroups = [
  { chat_id: "mock_wallet_home_standup", name: walletDaily },
  { chat_id: "mock_welfare_group", name: welfare },
  { chat_id: "mock_random_infra", name: "Random infrastructure chat" },
  { chat_id: "mock_marketing_push", name: "Marketing Push campaign" },
  { chat_id: "mock_productless_home", name: ph },
  { chat_id: "mock_develop_cicd", name: developGroupName },
  ...manualGroups.map((g) => ({ chat_id: g.chat_id, name: g.name })),
];

const result = selectCandidateGroups({
  discoveredGroups,
  manualGroups,
  exactExcludes,
  excludePatterns,
  matcherState,
});

assert(result.candidates.length >= 4, "expected manual plus keyword candidates");
assert(result.excluded.length >= 2, "expected welfare and exact excluded");
const welfareExcluded = result.excluded.find((g) => g.chat_id === "mock_welfare_group");
assert(welfareExcluded && welfareExcluded.reason === "pattern_excluded", "welfare pattern_excluded");

const exactExcluded = result.excluded.find((g) => g.chat_id === "mock_productless_home");
assert(exactExcluded && exactExcluded.reason === "excluded", "exact excluded reason");

const developResult = selectCandidateGroups({
  discoveredGroups: [{ chat_id: "mock_develop_cicd", name: developGroupName }],
  manualGroups: [],
  exactExcludes: new Set(),
  excludePatterns: developPattern,
  matcherState,
});
const developExcluded = developResult.excluded.find((g) => g.chat_id === "mock_develop_cicd");
assert(developExcluded && developExcluded.reason === "pattern_excluded", "develop pattern_excluded");
assert(!developResult.candidates.some((g) => g.chat_id === "mock_develop_cicd"), "develop not in candidates");
const ids = new Set(result.candidates.map((g) => g.chat_id));
assert(ids.has("m1") && ids.has("m2"), "manual includes");
assert(ids.has("mock_wallet_home_standup"), "wallet keyword match");
assert(ids.has("mock_marketing_push"), "marketing keyword match");
assert(!ids.has("mock_welfare_group"), "welfare excluded");
assert(!ids.has("mock_productless_home"), "exact excluded");
assert(!ids.has("mock_random_infra"), "no keyword match");

console.log("test:group-selector ok", { candidates: result.candidates.length, excluded: result.excluded.length });
