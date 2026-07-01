import fs from "fs";
import path from "path";
import { readJson, writeJson } from "./lib/paths.mjs";
import { mergeSources } from "./lib/source-merger.mjs";
import { runBuildRawAnalysisInput } from "./lib/raw-analysis-input-builder.mjs";
import { LLM_ANALYSIS_TXT_FILENAME, MESSAGE_ID_MAP_FILENAME, buildLlmAnalysisTxt, writeLlmAnalysisInputFromRaw, runBuildLlmAnalysisInput, parseLlmMessageLine, sanitizeMessageText, sanitizeForLLM, formatMentionPrefix, formatShortTime } from "./lib/llm-analysis-input-builder.mjs";

function assert(c, m) { if (!c) throw new Error(m); }
const NL = String.fromCharCode(10); const MSG_HDR = "# MESSAGES" + NL;
function msgLine(txt) { return txt.split(MSG_HDR)[1].trim().split(NL)[0]; }

const runDate = "2099-04-01"; const outRel = path.join("output", runDate); const outDir = path.join(process.cwd(), outRel);
writeJson(path.join(outRel, "merged-source.json"), mergeSources({ runDate, feishuSource: readJson("scripts/test-fixtures/feishu-source.sample.json"), slackSource: readJson("scripts/test-fixtures/slack-source.sample.json") }));

try {
  const rawBefore = runBuildRawAnalysisInput({ "run-date": runDate }); const rawPath = rawBefore.output_path; const rawStatBefore = fs.statSync(rawPath); const rawData = readJson(rawPath);
  const llmResult = writeLlmAnalysisInputFromRaw(runDate, rawData, { sourceFile: rawPath });
  assert(fs.existsSync(llmResult.llm_input_path), "t1"); assert(llmResult.llm_input_path.endsWith(LLM_ANALYSIS_TXT_FILENAME), "t1b");
  assert(fs.existsSync(llmResult.message_id_map_path), "t2"); assert(llmResult.message_id_map_path.endsWith(MESSAGE_ID_MAP_FILENAME), "t2b");
  const rawStatAfter = fs.statSync(rawPath); assert(rawStatBefore.mtimeMs === rawStatAfter.mtimeMs, "t3a"); assert(rawStatBefore.size === rawStatAfter.size, "t3b");
  const txt = fs.readFileSync(llmResult.llm_input_path, "utf8"); const messageLines = (txt.split(MSG_HDR)[1] || "").trim().split(NL).filter(Boolean);
  for (const line of messageLines) { const parsed = parseLlmMessageLine(line); assert(parsed.time.length > 0, "t4"); }
  assert(txt.includes("# CHANNELS"), "t5"); assert(txt.includes("# USERS"), "t6");
  assert(txt.indexOf("# USERS") < txt.indexOf(MSG_HDR.trim()), "t_users_before_messages");
  const fp = parseLlmMessageLine(messageLines[0]); assert(fp.channel.startsWith("c"), "t7a"); assert(fp.sender.startsWith("u"), "t7b");
  const ns = buildLlmAnalysisTxt(Object.assign({}, rawData, { messages: [{ source: "slack", message_id: "ns", channel_id: "C_X", channel_name: "x", created_at: "2026-06-11T08:00:00.000Z", text: "anon", matched_projects: [], team_relevance_score: 0, mentioned_team_members: [] }] })); assert(parseLlmMessageLine(msgLine(ns.txt)).sender === "-", "t8");
  const np = buildLlmAnalysisTxt(Object.assign({}, rawData, { messages: [{ source: "feishu", message_id: "np", channel_id: "oc_x", channel_name: "g", sender_user_id: "ou_x", sender_name: "X", created_at: "2026-06-11T08:00:00.000Z", text: "plain", matched_projects: [], team_relevance_score: 0, mentioned_team_members: [] }] })); assert(parseLlmMessageLine(msgLine(np.txt)).projects === "-", "t9");
  const nsc = buildLlmAnalysisTxt(Object.assign({}, rawData, { messages: [{ source: "feishu", message_id: "nsc", channel_id: "oc_x", channel_name: "g", sender_user_id: "ou_x", sender_name: "X", created_at: "2026-06-11T08:00:00.000Z", text: "plain", matched_projects: ["AI"], mentioned_team_members: [] }] })); assert(parseLlmMessageLine(msgLine(nsc.txt)).score === "0", "t10");
  const mm = buildLlmAnalysisTxt(Object.assign({}, rawData, { messages: [{ source: "feishu", message_id: "mm", channel_id: "oc_x", channel_name: "g", sender_user_id: "ou_x", sender_name: "X", created_at: "2026-06-11T08:00:00.000Z", text: "hello", matched_projects: [], team_relevance_score: 0, mentioned_team_members: [{ name: "Alice", scope: "direct_team" }, { name: "Bob", scope: "unknown" }] }] }));
  const mt = parseLlmMessageLine(msgLine(mm.txt)).text; assert(mt.charAt(0) === "[" && mt.includes("Alice") && mt.includes("Bob"), "t11");
  assert(formatMentionPrefix([{ name: "A", scope: "direct_team" }]).length > 0, "t11b");
  const pl = buildLlmAnalysisTxt(Object.assign({}, rawData, { messages: [{ source: "slack", message_id: "pl", channel_id: "C_X", channel_name: "x", sender_user_id: "U1", sender_name: "U", created_at: "2026-06-11T08:00:00.000Z", text: "a|b|c", matched_projects: [], team_relevance_score: 0, mentioned_team_members: [] }] })); assert(parseLlmMessageLine(msgLine(pl.txt)).text === "a|b|c", "t12");
  const nlMsg = buildLlmAnalysisTxt(Object.assign({}, rawData, { messages: [{ source: "slack", message_id: "nl", channel_id: "C_X", channel_name: "x", sender_user_id: "U1", sender_name: "U", created_at: "2026-06-11T08:00:00.000Z", text: "line1" + NL + "line2", matched_projects: [], team_relevance_score: 0, mentioned_team_members: [] }] }));
  assert(parseLlmMessageLine(msgLine(nlMsg.txt)).text === "line1\\nline2", "t13"); assert(sanitizeMessageText("a\t" + "b" + NL + "c") === "a b\\n" + "c", "t13b");
  const map = readJson(llmResult.message_id_map_path); assert(map["1"] === rawData.messages[0].message_id, "t14"); assert(Object.keys(map).length === rawData.messages.length, "t14b");
  const cli = runBuildLlmAnalysisInput({ "run-date": runDate }); assert(cli.messages_count === rawData.messages.length, "cli");
  let miss = false; try { runBuildLlmAnalysisInput({ "run-date": "2099-12-31-missing" }); } catch (e) { miss = e.code === "raw_analysis_input_missing"; } assert(miss, "missing");
  assert(sanitizeForLLM(String.fromCharCode(60)+"file key=\"x\" name=\"demo.html\"/"+String.fromCharCode(62)) === "[FILE] demo.html", "s1");
  assert(sanitizeForLLM("![Image](img.png)") === "[IMAGE]", "s2");
  assert(sanitizeForLLM("<p>Hello</p><p>World</p>") === "Hello"+String.fromCharCode(10)+"World", "s3");
  assert(sanitizeForLLM("visit "+String.fromCharCode(104,116,116,112,58,47,47,97,46,99,111,109,47,120)) === "visit [LINK]", "s4");
  assert(sanitizeForLLM("**bold** __x__ ## H and ---") === "bold x H and ---", "s5");
  assert(sanitizeForLLM(String.fromCharCode(96,96,96)+"js"+String.fromCharCode(10)+"code"+String.fromCharCode(96,96,96)) === "code", "s6");
  assert(sanitizeForLLM("<card title=\"T\">body</card>") === "[CARD] title=T"+String.fromCharCode(10)+"body", "s7");
  assert(sanitizeForLLM("|a|b|"+String.fromCharCode(10)+"|---|---|"+String.fromCharCode(10)+"|1|2|") === "|a|b|"+String.fromCharCode(10)+"|1|2|", "s8");
  assert(sanitizeForLLM("done 🎉 ok") === "done ok", "s9");
  assert(sanitizeForLLM("  many   spaces"+String.fromCharCode(10)+String.fromCharCode(10)+String.fromCharCode(10)+String.fromCharCode(10)+"lines  ") === "many spaces"+String.fromCharCode(10)+String.fromCharCode(10)+"lines", "s10");
  assert(sanitizeForLLM("工单#12345 PR-88 Campaign-7 Requirement-9 @alice 42") === "工单#12345 PR-88 Campaign-7 Requirement-9 @alice 42", "s11");
  const pipe = buildLlmAnalysisTxt(Object.assign({}, rawData, { messages: [{ source: "slack", message_id: "san", channel_id: "C_X", channel_name: "x", sender_user_id: "U1", sender_name: "U", created_at: "2026-06-11T08:00:00.000Z", text: "**hi** "+String.fromCharCode(104,116,116,112,58,47,47,120,46,99,111,109), matched_projects: [], team_relevance_score: 0, mentioned_team_members: [] }] }));
  assert(parseLlmMessageLine(msgLine(pipe.txt)).text === "hi [LINK]", "s12");
  assert(formatShortTime("not-a-date") === "not-a-date", "time");
  console.log("test:llm-analysis-input-builder pass", { messages: llmResult.messages_count, channels: llmResult.channels_count, users: llmResult.users_count, compression_ratio: llmResult.compression_ratio });
} finally { fs.rmSync(outDir, { recursive: true, force: true }); }
