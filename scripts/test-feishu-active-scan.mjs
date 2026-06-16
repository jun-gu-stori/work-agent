import fs from "fs";
import { runActiveScan } from "./feishu-active-scan.mjs";
function assert(c,m){if(!c)throw new Error(m);}
const runDate="2026-06-11";
const args={mock:true};
args["run-date"]=runDate;
const result=await runActiveScan(args);
assert(result.output_path,"missing output");
assert(fs.existsSync(result.output_path),"output file missing");
const total=result.candidate_groups_count;
const active=result.active_groups_count;
assert(total>=3,"expected manual and keyword candidate groups");
assert(active>0,"mock should activate part of groups");
assert(active<total,"mock should not activate all groups");
assert(result.token_usage&&result.token_usage.model_tokens===0,"token_usage.model_tokens");
assert(result.audit&&typeof result.audit==="object","audit object");
const excludedSkipped=(result.skipped_groups||[]).filter((g)=>g.reason==="excluded"||g.reason==="pattern_excluded");
assert(excludedSkipped.length>0,"expected excluded skipped_groups");
console.log("test:feishu-active-scan ok",{active,total});
