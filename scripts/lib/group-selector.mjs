import fs from "fs";
import path from "path";
import { projectRoot, readJson } from "./paths.mjs";
import { loadProjectMatcher, matchProjects } from "./project-matcher.mjs";
import { listAllChats } from "./lark-cli.mjs";

function isEnabled(flag) {
  if (flag === false) return false;
  return true;
}

export function loadManualEnabledGroups() {
  const raw = readJson("config/feishu-allowed-groups.json");
  const list = Array.isArray(raw) ? raw : raw.groups || [];
  return list
    .map((g) => ({
      chat_id: g.chat_id || g.group_id || g.chatId,
      name: g.name || g.group_name || g.title,
      enabled: isEnabled(g.enabled),
      project: g.project,
      priority: g.priority,
    }))
    .filter((g) => g.chat_id && g.enabled);
}


export function loadExactExcludes() {
  const pth = path.join(projectRoot, "config", "feishu-exclude-exact.txt");
  const rows = fs.readFileSync(pth, "utf8").split(String.fromCharCode(10));
  const set = new Set();
  for (const line of rows) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    set.add(t.toLowerCase());
  }
  return set;
}

export function loadExcludePatterns() {
  let cfg = {};
  try {
    cfg = readJson("config/feishu-collector.json");
  } catch {
    cfg = {};
  }
  return cfg.exclude?.patterns || [];
}

export function loadMaxGroupsScanned() {
  let cfg = {};
  try {
    cfg = readJson("config/feishu-collector.json");
  } catch {
    cfg = {};
  }
  return cfg.max_groups_scanned ?? cfg.budget?.maxProbeConversations ?? 150;
}

export function getExclusionReason(name, exactExcludes, excludePatterns) {
  const nameKey = String(name || "").toLowerCase();
  if (exactExcludes.has(nameKey)) return "excluded";
  for (const entry of excludePatterns) {
    const pattern = entry?.pattern;
    if (!pattern) continue;
    try {
      if (new RegExp(pattern, "i").test(String(name || ""))) {
        return entry.reason || "pattern_excluded";
      }
    } catch (err) {
      void err;
    }
  }
  return null;
}

const MOCK_EXACT_EXCLUDED_NAME = "Productless Home项目群";
const MOCK_WELFARE_NAME = "福利团建小群";

export function getMockDiscoveredGroups(manualGroups) {
  const synthetic = [
    { chat_id: "mock_wallet_home_standup", name: "Wallet " + String.fromCharCode(72,111,109,101) + " daily standup" },
    { chat_id: "mock_welfare_group", name: MOCK_WELFARE_NAME },
    { chat_id: "mock_random_infra", name: "Random infrastructure chat" },
    { chat_id: "mock_marketing_push", name: "Marketing Push campaign" },
    { chat_id: "mock_productless_home", name: MOCK_EXACT_EXCLUDED_NAME },
  ];
  const byId = new Map();
  for (const g of synthetic) byId.set(g.chat_id, { chat_id: g.chat_id, name: g.name });
  for (const g of manualGroups) {
    byId.set(g.chat_id, { chat_id: g.chat_id, name: g.name });
  }
  return [...byId.values()];
}

function mapDiscoveredChat(item) {
  return {
    chat_id: item.chat_id || item.id || item.open_chat_id || item.chatId,
    name: item.name || item.title || item.chat_name || item.group_name || "",
  };
}

export async function discoverVisibleGroups({ mock = false, manualGroups } = {}) {
  const manual = manualGroups ?? loadManualEnabledGroups();
  if (mock) return getMockDiscoveredGroups(manual);
  const items = await listAllChats({ types: "group" });
  return items.map(mapDiscoveredChat).filter((g) => g.chat_id);
}

export function selectCandidateGroups({
  discoveredGroups,
  manualGroups,
  exactExcludes,
  excludePatterns,
  matcherState,
}) {
  const { matchers, caseSensitive } = matcherState ?? loadProjectMatcher();
  const excluded = [];
  const excludedIds = new Set();
  const keywordMatched = [];

  for (const group of discoveredGroups) {
    if (!group?.chat_id) continue;
    const exclusionReason = getExclusionReason(group.name, exactExcludes, excludePatterns);
    if (exclusionReason) {
      if (!excludedIds.has(group.chat_id)) {
        excluded.push({ chat_id: group.chat_id, name: group.name, reason: exclusionReason });
        excludedIds.add(group.chat_id);
      }
      continue;
    }
    const projects = matchProjects(String(group.name || ""), matchers, caseSensitive);
    if (projects.length > 0) {
      keywordMatched.push({
        chat_id: group.chat_id,
        name: group.name,
        project: projects[0],
        priority: null,
        matched_projects: projects,
        source: "keyword",
      });
    }
  }

  let manualIncluded = 0;
  const candidatesById = new Map();

  for (const group of manualGroups) {
    if (!group?.chat_id) continue;
    const exclusionReason = getExclusionReason(group.name, exactExcludes, excludePatterns);
    if (exclusionReason) {
      if (!excludedIds.has(group.chat_id)) {
        excluded.push({ chat_id: group.chat_id, name: group.name, reason: exclusionReason });
        excludedIds.add(group.chat_id);
      }
      continue;
    }
    manualIncluded += 1;
    candidatesById.set(group.chat_id, {
      chat_id: group.chat_id,
      name: group.name,
      project: group.project,
      priority: group.priority,
      source: "manual",
    });
  }

  let keywordNew = 0;
  for (const group of keywordMatched) {
    if (candidatesById.has(group.chat_id)) continue;
    keywordNew += 1;
    candidatesById.set(group.chat_id, group);
  }

  return {
    candidates: [...candidatesById.values()],
    excluded,
    counts: {
      discovered: discoveredGroups.length,
      excluded: excluded.length,
      manual_included: manualIncluded,
      keyword_matched: keywordNew,
    },
  };
}

export async function resolveCandidateGroups({ mock = false } = {}) {
  const exactExcludes = loadExactExcludes();
  const excludePatterns = loadExcludePatterns();
  const matcherState = loadProjectMatcher();
  const manualGroups = loadManualEnabledGroups();
  const discoveredGroups = await discoverVisibleGroups({ mock, manualGroups });
  const selection = selectCandidateGroups({
    discoveredGroups,
    manualGroups,
    exactExcludes,
    excludePatterns,
    matcherState,
  });
  const maxGroups = loadMaxGroupsScanned();
  const candidates = selection.candidates.slice(0, maxGroups);
  return {
    candidates,
    excluded: selection.excluded,
    counts: selection.counts,
    max_groups_scanned: maxGroups,
  };
}
