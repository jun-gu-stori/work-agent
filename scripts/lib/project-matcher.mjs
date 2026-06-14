import { readJson } from "./paths.mjs";

function isTokenChar(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return true;
  if (code >= 65 && code <= 90) return true;
  if (code >= 97 && code <= 122) return true;
  if (code >= 0x4e00 && code <= 0x9fff) return true;
  return ch === "_";
}

function buildMatchers(keywordsConfig, registry) {
  const deniedList=[...(keywordsConfig?.matching?.globalSearchDeniedAliases||[]),...(registry?.matching?.globalSearchDeniedAliases||[])]; const denied=new Set(deniedList);
  const caseSensitive = keywordsConfig?.matching?.caseSensitive ?? registry?.matching?.caseSensitive ?? false;
  const entries = [];
  const fromKeywords = keywordsConfig && typeof keywordsConfig === "object" && !Array.isArray(keywordsConfig)
    ? Object.entries(keywordsConfig).filter(([k]) => k !== "matching") : [];
  if (fromKeywords.length) {
    for (const [project, aliases] of fromKeywords) {
      for (const alias of aliases) entries.push({ project, alias: String(alias), denied: denied.has(alias) }); }
  } else if (registry?.projects) {
    for (const [project, meta] of Object.entries(registry.projects)) {
      for (const alias of meta.aliases || []) entries.push({ project, alias: String(alias), denied: denied.has(alias) }); }
  }
  entries.sort((a, b) => b.alias.length - a.alias.length);
  return entries.map((e) => ({ ...e, needle: caseSensitive ? e.alias : e.alias.toLowerCase() }));
}

export function loadProjectMatcher() {
  const registry = readJson("config/project-registry.json");
  let keywords = null; try { keywords = readJson("config/project-keywords.json"); } catch (err) { keywords = null; }
  const matchers = buildMatchers(keywords, registry);
  const caseSensitive = keywords?.matching?.caseSensitive ?? registry?.matching?.caseSensitive ?? false;
  return { registry, keywords, matchers, caseSensitive };
}

export function matchProjects(text, matchers, caseSensitive = false) {
  if (!text) return [];
  const hay = caseSensitive ? String(text) : String(text).toLowerCase();
  const hits = new Set();
  for (const { project, needle, denied } of matchers) {
    let idx = 0;
    while ((idx = hay.indexOf(needle, idx)) !== -1) {
      if (denied) {
        const before = idx > 0 ? hay[idx - 1] : "";
        const after = idx + needle.length < hay.length ? hay[idx + needle.length] : "";
        if (!isTokenChar(before) && !isTokenChar(after)) hits.add(project);
      } else { hits.add(project); break; }
      idx += needle.length || 1;
    }
  }
  return [...hits].sort();
}

export function attachMatchedProjects(messagesPayload, matcherState) {
  const { matchers, caseSensitive } = matcherState;
  for (const group of messagesPayload.groups || []) {
    for (const msg of group.messages || []) {
      const text = msg.text ?? msg.body ?? msg.content ?? "";
      msg.matched_projects = matchProjects(String(text), matchers, caseSensitive);
    }
  }
  return messagesPayload;
}
