import fs from "fs";
import { runSlackCollect } from "./slack-collect.mjs";
import { parseReadChannelResponse } from "./lib/slack-mcp-client.mjs";

function assert(c, m) {
  if (!c) throw new Error(m);
}

const sample = [
  "Timestamp: 1781150400.000101",
  "User: 林小勉 (U_MOCK_LIN)",
  "Message:",
  "StoriClaw AI agent update",
].join(String.fromCharCode(10));
const parsed = parseReadChannelResponse(sample);
assert(parsed.length === 1, "parseReadChannelResponse sample");
assert(parsed[0].user_id === "U_MOCK_LIN", "parsed user_id");

const runDate = "2026-06-12";
const args = { mock: true };
args["run-date"] = runDate;
const result = await runSlackCollect(args);
assert(result.output_path, "missing output_path");
assert(fs.existsSync(result.output_path), "output file missing");
assert(result.window, "window required");
assert(Array.isArray(result.messages), "messages");
assert(result.coverage, "coverage");

const withMatch = result.messages.filter((m) => Array.isArray(m.matched_projects) && m.matched_projects.length > 0);
assert(withMatch.length > 0, "expected matched_projects on mock messages");

const directMsgs = result.messages.filter((m) => m.sender_team_scope === "direct_team");
const extendedMsgs = result.messages.filter((m) => m.sender_team_scope === "extended_team");
const unknownMsgs = result.messages.filter((m) => m.sender_team_scope === "unknown");
assert(directMsgs.length >= 1, "expected direct_team mock message");
assert(extendedMsgs.length >= 1, "expected extended_team mock message");
assert(unknownMsgs.length >= 1, "expected unknown mock message");

assert(result.coverage.channels_scanned_count >= 1, "channels_scanned_count");
assert(result.coverage.messages_read >= 4, "messages_read");
assert(result.coverage.matched_project_messages_count >= 2, "matched_project_messages_count");

const withMention = result.messages.filter((m) => (m.mentioned_team_members || []).length > 0);
assert(withMention.length >= 1, "expected mentioned_team_members");

console.log("test:slack-collect-mock ok", {
  messages: result.messages.length,
  matched: withMatch.length,
  output_path: result.output_path,
});
