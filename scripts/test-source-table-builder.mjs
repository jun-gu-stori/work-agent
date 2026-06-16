import { readJson } from "./lib/paths.mjs";
import {
  loadSourceMessagesForTable,
  buildSourceTable,
  renderSourceTableMd,
  appendSourceTableToMarkdown,
} from "./lib/source-table-builder.mjs";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const sample = readJson("scripts/test-fixtures/feishu-source.sample.json");
const table = buildSourceTable({
  messages: sample.messages.map((m) => ({ ...m, source: "feishu" })),
  groups: sample.groups,
});
assert(table.rows.length >= 1, "expected rows");
assert(table.rows[0].messages >= table.rows[table.rows.length - 1].messages, "sorted desc");
assert(table.totals.messages === sample.messages.length, "total messages");

const md = renderSourceTableMd(table);
assert(md.includes("## 10."), "section header");
assert(md.includes("| feishu |"), "table row");

const appended = appendSourceTableToMarkdown("# Report\n\n## 1. x\n", table);
assert(appended.includes("## 10."), "append includes section");

const loaded = loadSourceMessagesForTable("2026-06-16");
const live = buildSourceTable({ messages: loaded.messages, groups: loaded.groups });
assert(live.totals.messages > 0, "live messages");

console.log("test:source-table-builder ok", {
  sample_rows: table.rows.length,
  live_rows: live.rows.length,
  top: live.rows[0],
});
