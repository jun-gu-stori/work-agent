import fs from "fs";
import path from "path";
import { parseArgs, getString } from "./lib/parse-args.mjs";
import { readJson, outputDirForDate } from "./lib/paths.mjs";
import { resolveDailyWindow } from "./lib/daily-window.mjs";
import {
  listChatMessages,
  extractMessagesFromPayload,
} from "./lib/lark-cli.mjs";
import {
  loadTeamRegistry,
  buildTeamLookup,
  attachTeamAttribution,
  extractMentionsFromMessage,
} from "./lib/team-attribution.mjs";
import { pathToFileURL } from "url";

function snippet(text, n = 50) {
  const s = String(text ?? "");
  return s.length <= n ? s : s.slice(0, n);
}

function contentMentionsSubset(raw) {
  if (!raw || typeof raw !== "object") return null;
  const content = raw.content;
  if (content && typeof content === "object" && Array.isArray(content.mentions)) {
    return { mentions: content.mentions };
  }
  if (typeof content === "string" && content.trim()) {
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.mentions)) {
        return { mentions: parsed.mentions };
      }
    } catch (_err) {
      return null;
    }
  }
  return null;
}

function rawMentionShape(raw) {
  if (!raw || typeof raw !== "object") return {};
  const shape = {};
  if (raw.mentions !== undefined) shape.mentions = raw.mentions;
  if (raw.mention_users !== undefined) shape.mention_users = raw.mention_users;
  const contentPart = contentMentionsSubset(raw);
  if (contentPart) shape.content = contentPart;
  if (raw.body?.mentions !== undefined) shape.body = { mentions: raw.body.mentions };
  if (raw.data?.mentions !== undefined) shape.data = { mentions: raw.data.mentions };
  return shape;
}

function loadMessages(runDate, args) {
  const messagesPath = path.join(outputDirForDate(runDate), "feishu-messages.json");
  if (fs.existsSync(messagesPath)) {
    const payload = readJson(messagesPath);
    return { messages: payload.messages || [], source: messagesPath };
  }

  const scanPath = path.join(outputDirForDate(runDate), "feishu-active-scan.json");
  if (!fs.existsSync(scanPath)) {
    throw new Error("Missing feishu-messages.json and feishu-active-scan.json for " + runDate);
  }
  const scan = readJson(scanPath);
  const first = (scan.active_groups || [])[0];
  if (!first?.chat_id) {
    throw new Error("No active group in scan for " + runDate);
  }
  const resolved = resolveDailyWindow({ "run-date": runDate });
  if (resolved.skip) throw new Error(resolved.reason || "window skip");
  const payload = listChatMessages({
    chatId: first.chat_id,
    start: resolved.window.start,
    end: resolved.window.end,
    pageSize: 50,
  });
  const rawMessages = extractMessagesFromPayload(payload);
  const messages = rawMessages.map((m) => ({
    message_id: m.message_id || m.id || m.msg_id || "",
    text: m.text || m.body?.text || m.body?.content || m.content || "",
    raw: m,
  }));
  return { messages, source: "live:" + first.chat_id };
}

function main() {
  const args = parseArgs();
  const runDate = getString(args, "run-date");
  if (!runDate) {
    console.error("Missing required --run-date");
    process.exit(1);
  }
  const limit = Number(getString(args, "limit", "10")) || 10;
  const { messages, source } = loadMessages(runDate, args);
  const lookup = buildTeamLookup(loadTeamRegistry());

  console.log(JSON.stringify({ run_date: runDate, source, total_messages: messages.length, showing: Math.min(limit, messages.length) }));

  for (const message of messages.slice(0, limit)) {
    const raw = message.raw || message;
    const enriched = attachTeamAttribution(
      {
        ...message,
        sender: message.sender || raw.sender || raw.from,
        text: message.text ?? "",
        raw,
      },
      lookup,
    );
    console.log(JSON.stringify({
      message_id: message.message_id || raw.message_id || raw.id,
      raw_mention_fields: rawMentionShape(raw),
      extracted_mention_candidates: extractMentionsFromMessage(raw, message.text ?? ""),
      text_snippet: snippet(message.text ?? raw.text ?? ""),
      mentioned_team_members: enriched.mentioned_team_members,
    }));
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}
