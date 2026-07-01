import path from "path";
import fs from "fs";
import { readJson, writeJson, outputDirForDate } from "./paths.mjs";
import { resolveDailyWindow } from "./daily-window.mjs";
import { parseArgs, getString } from "./parse-args.mjs";
import { RAW_ANALYSIS_OUTPUT_FILENAME } from "./raw-analysis-input-builder.mjs";

export const LLM_ANALYSIS_TXT_FILENAME = "analysis-input-llm.txt";
export const MESSAGE_ID_MAP_FILENAME = "message-id-map.json";

const SRC_SHORT = { slack: "s", feishu: "f" };

const FORMAT_BLOCK = [
  "# FORMAT", "channel line: channel_id|source|name", "user line: user_id|name|scope",
  "message line: id|src|time|channel|sender|projects|score|text", "", "src:", "f=feishu", "s=slack", "", "sender:", "- means unknown sender", "",
  "projects:", "- means no matched projects", "", "score:", "team_relevance_score", "", "text:", "text is always the last field.",
  "When parsing message lines, split only the first 7 \"|\" separators.", "Everything after the 7th separator is text.",
].join("\n");

function channelDedupeKey(msg) { const source = msg.source ?? ""; const channelId = msg.channel_id ?? msg.channel_name ?? ""; if (!source && !channelId) return null; return source + ":" + channelId; }

function userDedupeKey(msg) { if (msg.sender_user_id) return msg.sender_user_id; if (msg.sender_name) return "name:" + msg.sender_name; return null; }

export function formatShortTime(raw, timezone = "Asia/Shanghai") {
  if (raw == null || raw === "") return "";
  const d = new Date(raw); if (Number.isNaN(d.getTime())) return String(raw);
  try {
    const fmtParts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
    const month = fmtParts.find((p) => p.type === "month")?.value ?? "00";
    const day = fmtParts.find((p) => p.type === "day")?.value ?? "00";
    const hour = fmtParts.find((p) => p.type === "hour")?.value ?? "00";
    const minute = fmtParts.find((p) => p.type === "minute")?.value ?? "00";
    return month + "-" + day + " " + hour + ":" + minute;
  } catch { return String(raw); }
}

export function sanitizeForLLM(text) {
  let t = String(text ?? "");

  t = t.replace(/<file\b[^>]*\bname="([^"]*)"[^>]*\/?>/gi, "[FILE] $1");

  t = t.replace(/<card\b[^>]*\btitle="([^"]*)"[^>]*>([\s\S]*?)<\/card>/gi, "[CARD] title=$1\n$2");

  t = t.replace(/<br\s*\/?>/gi, "\n");

  t = t.replace(/<\/p>/gi, "\n");


  t = t.replace(/<[^>]+>/g, "");

  t = t.replace(new RegExp("!\\[[^\\]]*\\]\\([^)]*\\)", "g"), "[IMAGE]");

  t = t.replace(new RegExp(String.fromCharCode(96,96,96)+"[\\s\\S]*?"+String.fromCharCode(96,96,96), "g"), (block) => block.replace(new RegExp("^"+String.fromCharCode(96,96,96)+"[^\\n]*\\n?"), "").replace(new RegExp("\\n?"+String.fromCharCode(96,96,96)+"$"), ""));

  t = t.replace(new RegExp(String.fromCharCode(96)+"([^"+String.fromCharCode(96)+"]+)"+String.fromCharCode(96), "g"), "$1");

  t = t.replace(new RegExp("\\*\\*([^*]+)\\*\\*", "g"), "$1");

  t = t.replace(new RegExp("__([^_]+)__", "g"), "$1");

  t = t.replace(new RegExp("#{1,6}\\s+", "g"), "");

  t = t.replace(new RegExp("^-{3,}\\s*$", "gm"), "");

  t = t.replace(new RegExp("https?:\\/\\/[^\\s\\])<>\"]+", "gi"), "[LINK]");

  t = t.replace(new RegExp("^\\s*\\|[\\s\\-:|]+\\|\\s*\\n", "gm"), "");

  t = t.replace(new RegExp("[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}\\u{FE00}-\\u{FE0F}\\u{200D}\\u{1F1E6}-\\u{1F1FF}]", "gu"), "");

  t = t.replace(new RegExp("[\u{1F44D}\u{1F44E}\u{1F64F}\u{1F4AA}\u{1F525}\u2705\u274C\u26A0\uFE0F\u{1F4CC}\u{1F389}]", "gu"), "");

  t = t.replace(new RegExp("[ \\t\\f\\v]+", "g"), " ");

  t = t.replace(new RegExp("\\n{3,}", "g"), "\n\n");

  return t.trim();
}

export function sanitizeMessageText(text) { let t = String(text ?? ""); t = t.split("\r\n").join("\n"); t = t.split("\r").join("\n"); t = t.split("\t").join(" "); t = t.split("\n").join("\\n"); return t; }

export function formatMentionPrefix(mentionedTeamMembers) {
  const members = mentionedTeamMembers || []; if (!members.length) return "";
  const mentionParts = members.filter((m) => m?.name).map((m) => { const scope = (s => s && s != "unknown" ? s : "unknown")(m.team_scope ?? m.scope); return m.name + "/" + scope; });
  if (!mentionParts.length) return ""; return "[Mention: " + mentionParts.join(", ") + "] ";
}

export function parseLlmMessageLine(line) {
  const fields = []; let start = 0;
  for (let i = 0; i < 7; i++) { const idx = line.indexOf("|", start); if (idx === -1) { fields.push(line.slice(start)); start = line.length; break; } fields.push(line.slice(start, idx)); start = idx + 1; }
  while (fields.length < 8) fields.push(""); if (start <= line.length) fields[7] = line.slice(start);
  return { id: fields[0], src: fields[1], time: fields[2], channel: fields[3], sender: fields[4], projects: fields[5], score: fields[6], text: fields[7] };
}

function sourceCode(source) { if (SRC_SHORT[source]) return SRC_SHORT[source]; const s=String(source||"").slice(0,1); return s||"?"; }
function formatProjects(projects) { if (!projects?.length) return "-"; return projects.join(","); }
function formatScore(score) { if (score == null || score === "") return "0"; return String(score); }
function formatUserScope(scope) { if (!scope || scope === "unknown") return "unknown"; return scope; }

function buildChannelRegistry(rawMessages) { const channelKeyToRef = {}; const channels = []; let counter = 0; for (const msg of rawMessages) { const key = channelDedupeKey(msg); if (!key || channelKeyToRef[key]) continue; counter++; const ref = "c" + counter; channelKeyToRef[key] = ref; channels.push({ ref, source: msg.source ?? "", name: msg.channel_name ?? msg.channel_id ?? "" }); } return { channelKeyToRef, channels }; }

function buildUserRegistry(rawMessages) { const userKeyToRef = {}; const users = []; let counter = 0; for (const msg of rawMessages) { const key = userDedupeKey(msg); if (!key) continue; if (!userKeyToRef[key]) { counter++; const ref = "u" + counter; userKeyToRef[key] = ref; users.push({ ref, name: msg.sender_name ?? msg.sender_user_id ?? "", scope: formatUserScope(msg.sender_team_scope) }); } } return { userKeyToRef, users }; }

function formatSourcesLine(coverage) { const bySource = coverage?.messages_by_source || {}; const entries = Object.entries(bySource); if (!entries.length) return ""; return entries.map(([source, count]) => source + ":" + count).join(","); }

export function buildLlmAnalysisTxt(rawData) {
  const rawMessages = rawData?.messages || []; const timezone = rawData?.window?.timezone || "Asia/Shanghai";
  const chReg = buildChannelRegistry(rawMessages); const channelKeyToRef = chReg.channelKeyToRef; const channels = chReg.channels;
  const uReg = buildUserRegistry(rawMessages); const userKeyToRef = uReg.userKeyToRef; const users = uReg.users;
  const messageIdMap = {}; const messageLines = [];
  for (let index = 0; index < rawMessages.length; index++) {
    const msg = rawMessages[index]; const shortId = index + 1; if (msg.message_id != null) messageIdMap[String(shortId)] = msg.message_id;
    const src = sourceCode(msg.source); const time = formatShortTime(msg.created_at ?? msg.timestamp, timezone);
    const cKey = channelDedupeKey(msg); const channelRef = cKey && channelKeyToRef[cKey] ? channelKeyToRef[cKey] : "-";
    const uKey = userDedupeKey(msg); const senderRef = uKey && userKeyToRef[uKey] ? userKeyToRef[uKey] : "-";
    const projects = formatProjects(msg.matched_projects); const score = formatScore(msg.team_relevance_score);
    const text = formatMentionPrefix(msg.mentioned_team_members) + sanitizeMessageText(sanitizeForLLM(msg.text)); messageLines.push([shortId, src, time, channelRef, senderRef, projects, score, text].join("|"));
  }
  const window = rawData?.window || {}; const windowLine = window.start && window.end ? window.start + "~" + window.end : "";
  const metaLines = ["# META", "run_date" + String.fromCharCode(61) + (rawData?.run_date ?? ""), "window" + String.fromCharCode(61) + windowLine, "timezone" + String.fromCharCode(61) + timezone, "messages" + String.fromCharCode(61) + rawMessages.length];
  const sourcesLine = formatSourcesLine(rawData?.coverage); if (sourcesLine) metaLines.push("sources" + String.fromCharCode(61) + sourcesLine);
  const channelLines = channels.map((ch) => ch.ref + "|" + ch.source + "|" + ch.name); const userLines = users.map((u) => u.ref + "|" + u.name + "|" + u.scope);
  const txt = metaLines.concat(["", FORMAT_BLOCK, "", "# CHANNELS"], channelLines, ["", "# USERS"], userLines, ["", "# MESSAGES"], messageLines, [""]).join("\n");
  return { txt, messageIdMap, messages_count: rawMessages.length, channels_count: channels.length, users_count: users.length };
}

export function writeLlmAnalysisInputFromRaw(runDate, rawData, options) {
  if (!options) options = {}; const dir = outputDirForDate(runDate); const rawPath = options.sourceFile ?? path.join(dir, RAW_ANALYSIS_OUTPUT_FILENAME); const built = buildLlmAnalysisTxt(rawData);
  const llmPath = path.join(dir, LLM_ANALYSIS_TXT_FILENAME); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(llmPath, built.txt, "utf8"); const mapPath = path.join(dir, MESSAGE_ID_MAP_FILENAME); writeJson(mapPath, built.messageIdMap);
  const rawSizeBytes = fs.existsSync(rawPath) ? fs.statSync(rawPath).size : Buffer.byteLength(JSON.stringify(rawData), "utf8"); const llmSizeBytes = Buffer.byteLength(built.txt, "utf8"); const compression_ratio = rawSizeBytes > 0 ? Number((llmSizeBytes / rawSizeBytes).toFixed(4)) : 0;
  return { llm_input_path: llmPath, message_id_map_path: mapPath, messages_count: built.messages_count, channels_count: built.channels_count, users_count: built.users_count, raw_size_bytes: rawSizeBytes, llm_size_bytes: llmSizeBytes, compression_ratio };
}

export function runBuildLlmAnalysisInput(args) {
  if (!args) args = parseArgs(); let runDate = getString(args, "run-date"); if (!runDate) runDate = resolveDailyWindow(args).runDate;
  const rawPath = path.join(outputDirForDate(runDate), RAW_ANALYSIS_OUTPUT_FILENAME); if (!fs.existsSync(rawPath)) { const err = new Error("raw_analysis_input_missing"); err.code = "raw_analysis_input_missing"; throw err; }
  const result = writeLlmAnalysisInputFromRaw(runDate, readJson(rawPath), { sourceFile: rawPath }); return Object.assign({ runDate }, result);
}
