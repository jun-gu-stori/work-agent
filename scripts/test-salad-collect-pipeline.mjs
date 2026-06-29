import {
  applySaladSlackEnvDefaults,
  buildSaladCollectResult,
  runSaladCollectPipeline,
} from "./run-salad-collect-pipeline.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message || "assertion failed");
}

function mockFeishuResult(runDate) {
  return {
    output_path: "output/" + runDate + "/feishu-source.json",
    coverage: { groups_collected: 5 },
    token_usage: { messages_read: 43 },
  };
}

function mockSlackResult(runDate) {
  return {
    output_path: "output/" + runDate + "/raw/slack.jsonl",
    channels_resolved: 16,
    messages_read: 253,
  };
}

function mockMergeResult(runDate) {
  return {
    output_path: "output/" + runDate + "/merged-source.json",
    merged: {
      coverage: {
        sources_present: ["feishu", "slack"],
        total_messages: 296,
      },
    },
  };
}

function mockRawResult(runDate) {
  return {
    output_path: "output/" + runDate + "/analysis-input-raw-data.json",
    messages_count: 296,
  };
}

{
  const runDate="2026-06-29";
  const calls=[];
  const result=await runSaladCollectPipeline({
    args:{"run-date":runDate},
    env:{SLACK_ENABLED:"true",SLACK_CHANNELS:"auto"},
    deps:{
      runCollect:async(args)=>{calls.push("feishu");assert(args.compact!==true,"feishu compact false");return mockFeishuResult(args["run-date"]);},
      runSlackCollect:async(args)=>{calls.push("slack");return mockSlackResult(args["run-date"]);},
      runMergeSources:(args)=>{calls.push("merge");return mockMergeResult(args["run-date"]);},
      runBuildRawAnalysisInput:(args)=>{calls.push("raw");return mockRawResult(args["run-date"]);},
    },
  });
  assert(calls.join(",")==="feishu,slack,merge,raw","four steps in order");
  assert(result.ok,"result ok");
  assert(Object.is(result.run_date,runDate),"run_date");
  assert(Object.is(result.outputs.feishu_source,"output/2026-06-29/feishu-source.json"),"feishu output path");
  assert(Object.is(result.outputs.slack_raw,"output/2026-06-29/raw/slack.jsonl"),"slack output path");
  assert(Object.is(result.outputs.merged_source,"output/2026-06-29/merged-source.json"),"merged output path");
  assert(Object.is(result.outputs.raw_analysis_input,"output/2026-06-29/analysis-input-raw-data.json"),"raw output path");
  assert(Object.is(result.stats.feishu_messages,43),"feishu stats");
  assert(Object.is(result.stats.slack_messages,253),"slack stats");
  assert(Object.is(result.stats.merged_messages,296),"merged stats");
  assert(Object.is(result.stats.raw_analysis_messages,296),"raw stats");
}

{
  const runDate="2026-06-29";
  const built=buildSaladCollectResult({
    runDate,
    feishuResult:mockFeishuResult(runDate),
    slackResult:mockSlackResult(runDate),
    mergeResult:mockMergeResult(runDate),
    rawResult:mockRawResult(runDate),
  });
  assert(built.outputs.raw_analysis_input.endsWith("analysis-input-raw-data.json"),"built raw path");
  assert(Object.is(built.stats.merged_messages,296),"built merged stats");
}

{
  const runDate="2026-06-29";
  const calls=[];
  let threw=false;
  try{
    await runSaladCollectPipeline({
      args:{"run-date":runDate},
      deps:{
        runCollect:async()=>{calls.push("feishu");return mockFeishuResult(runDate);},
        runSlackCollect:async()=>{calls.push("slack");return mockSlackResult(runDate);},
        runMergeSources:()=>{calls.push("merge");throw new Error("merge failed");},
        runBuildRawAnalysisInput:()=>{calls.push("raw");return mockRawResult(runDate);},
      },
    });
  }catch{threw=true;}
  assert(threw,"merge failure throws");
  assert(calls.join(",")==="feishu,slack,merge","stops after merge failure");
  assert(!calls.includes("raw"),"raw not called after merge failure");
}

{
  const defaults=applySaladSlackEnvDefaults({});
  assert(Object.is(defaults.SLACK_ENABLED,"true"),"default slack enabled");
  assert(Object.is(defaults.SLACK_CHANNELS,"auto"),"default slack channels");
  const preserved=applySaladSlackEnvDefaults({SLACK_ENABLED:"false",SLACK_CHANNELS:"C123"});
  assert(Object.is(preserved.SLACK_ENABLED,"false"),"preserve slack enabled");
  assert(Object.is(preserved.SLACK_CHANNELS,"C123"),"preserve slack channels");
}

console.log("test:salad-collect-pipeline ok");
