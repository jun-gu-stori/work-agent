import { readJson } from "./lib/paths.mjs";
import { exportFeishuJsonlFromSource, buildFeishuSourceFromJsonl } from "./lib/raw-jsonl.mjs";
function assert(c,m){if(!c)throw new Error(m);}
const sample=readJson("scripts/test-fixtures/feishu-source.sample.json");
const records=exportFeishuJsonlFromSource(sample);
assert(records[0].source==="feishu","source");
const src=buildFeishuSourceFromJsonl(records,sample);
assert(src.messages.length===3,"msg");
console.log("test:raw-jsonl ok");
