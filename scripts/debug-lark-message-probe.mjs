import { spawnSync } from "child_process";
import { parseArgs, getString } from "./lib/parse-args.mjs";
import { resolveDailyWindow } from "./lib/daily-window.mjs";
import { countMessagesFromPayload } from "./lib/lark-cli.mjs";

const LARK_BIN = process.env.LARK_CLI_BIN || "lark-cli";
const TRUNC = 1000;

function truncate(s) {
  const t = String(s ?? "");
  return t.length <= TRUNC ? t : t.slice(0, TRUNC);
}

function datePart(iso) {
  return String(iso).slice(0, 10);
}

function toUtcZ(iso) {
  return new Date(iso).toISOString();
}

function runVariant(name, baseArgs, range) {
  const args = [...baseArgs];
  if (range && range.start !== undefined && range.end !== undefined) {
    args.push("--start", String(range.start), "--end", String(range.end));
  }
  const result = spawnSync(LARK_BIN, args, {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  const exitCode = result.error ? (result.status ?? 1) : (result.status ?? 0);
  const stdout = result.stdout || "";
  const stderr = result.stderr || (result.error ? result.error.message : "");
  const cmd = [LARK_BIN, ...args].join(" ");

  console.log("---");
  console.log("variant:", name);
  console.log("command:", cmd);
  console.log("exit_code:", exitCode);
  console.log("stdout (first 1000):", truncate(stdout));
  console.log("stderr (first 1000):", truncate(stderr));
  let count = null;
  const out = (stdout || "").trim();
  if (out) {
    try {
      count = countMessagesFromPayload(JSON.parse(out));
    } catch {
      count = null;
    }
  }
  console.log("parsed_message_count:", count);
  return { name, parsed: count };
}

function main() {
  const args = parseArgs();
  const chatId = getString(args, "chat-id");
  if (!chatId) {
    console.error("Missing required --chat-id");
    process.exit(1);
  }

  const limit = Number(getString(args, "limit", "50")) || 50;
  const runDate = getString(args, "run-date");
  const windowStart = getString(args, "window-start");
  const windowEnd = getString(args, "window-end");

  const resolved = resolveDailyWindow({
    "run-date": runDate,
    "window-start": windowStart,
    "window-end": windowEnd,
  });

  if (resolved.skip) {
    console.log("skip:", resolved.reason);
    console.log("run_date:", resolved.runDate);
    process.exit(0);
  }

  const window = resolved.window;
  const startMs = new Date(window.start).getTime();
  const endMs = new Date(window.end).getTime();
  const startSec = Math.floor(startMs / 1000);
  const endSec = Math.floor(endMs / 1000);

  console.log("chat_id:", chatId);
  console.log("window_start:", window.start);
  console.log("window_end:", window.end);
  console.log("unix_seconds start/end:", startSec, endSec);
  console.log("unix_milliseconds start/end:", startMs, endMs);

  const baseArgs = [
    "im",
    "+chat-messages-list",
    "--chat-id",
    chatId,
    "--format",
    "json",
    "--page-size",
    String(limit),
  ];

  const results = [];

  results.push(runVariant("iso_strings", baseArgs, { start: window.start, end: window.end }));
  results.push(runVariant("date_only", baseArgs, { start: datePart(window.start), end: datePart(window.end) }));
  results.push(runVariant("unix_seconds", baseArgs, { start: startSec, end: endSec }));
  results.push(runVariant("unix_milliseconds", baseArgs, { start: startMs, end: endMs }));
  results.push(runVariant("no_time_range", baseArgs, null));

  const startZ = toUtcZ(window.start);
  const endZ = toUtcZ(window.end);
  if (window.start !== startZ || window.end !== endZ) {
    results.push(runVariant("iso_utc_z", baseArgs, { start: startZ, end: endZ }));
  } else {
    console.log("---");
    console.log("variant: iso_utc_z (skipped, same as window ISO)");
    results.push({ name: "iso_utc_z", parsed: null });
  }

  let winner = "NONE";
  let best = 0;
  for (const r of results) {
    const c = r.parsed;
    if (c != null && c > 0 && c > best) {
      best = c;
      winner = r.name;
    }
  }
  console.log("---");
  console.log("WINNER:", winner);
}

main();
