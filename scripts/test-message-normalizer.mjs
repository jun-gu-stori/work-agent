import { readJson } from "./lib/paths.mjs";
import { normalizeFeishuSource, normalizeSlackRecords, toUnifiedMessage, isUnifiedMessage, slackJsonlRecordToInternal } from "./lib/message-normalizer.mjs";
import { mergeSources } from "./lib/source-merger.mjs";
import { loadProjectMatcher } from "./lib/project-matcher.mjs";
import { loadTeamRegistry, buildTeamLookup } from "./lib/team-attribution.mjs";
function assert(c,m){if(!c)throw new Error(m);}
const feishuSample=readJson("scripts/test-fixtures/feishu-source.sample.json");
const feishuNorm=normalizeFeishuSource(feishuSample);
assert(feishuNorm.messages.length===3,"feishu normalize count");
assert(feishuNorm.messages.every((m)=>isUnifiedMessage(m)),"feishu unified");
assert(toUnifiedMessage(feishuSample.messages[0],"feishu").source==="feishu","toUnified feishu");
const slackJsonl=[{source:"slack",message_id:"m1",channel_id:"C1",channel_name:"chan",timestamp:"2026-06-11T08:00:00.000Z",sender_id:"U1",sender_name:"Sam",text:"hello",thread_id:"123.456"}];
const slackNorm=normalizeSlackRecords(slackJsonl,{matcherState:loadProjectMatcher(),teamLookup:buildTeamLookup(loadTeamRegistry()),projectRegistry:readJson("config/project-registry.json")});
assert(slackNorm.messages[0].sender_user_id==="U1","slack sender_user_id");
assert(slackNorm.messages[0].thread_ts==="123.456","slack thread_ts");
assert(mergeSources({runDate:"2026-06-12",feishuSource:Object.assign({},feishuSample,{messages:feishuNorm.messages}),slackSource:null,preNormalized:true}).messages.length===3,"preNormalized merge");
console.log("test:message-normalizer ok");
