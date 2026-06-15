import path from "path";
import { pathToFileURL } from "url";
import { parseArgs, getBool, getString } from "./lib/parse-args.mjs";
import { readJson, writeJson, outputDirForDate } from "./lib/paths.mjs";
import { resolveDailyWindow, windowToUnixSeconds } from "./lib/daily-window.mjs";
import { loadProjectMatcher, matchProjects } from "./lib/project-matcher.mjs";
import {
  loadTeamRegistry,
  buildTeamLookup,
  attachTeamAttribution,
  summarizeTeamCoverage,
} from "./lib/team-attribution.mjs";
import { createSlackMcpClient } from "./lib/slack-mcp-client.mjs";

function normalizeSlackMessage(raw, channel, matcherState, teamLookup, projectRegistry) {
  const ts = String(raw.ts);
  const draft = {
    sender: { user_id: raw.user_id, name: raw.user_name },
    text: raw.text || "",
  };
  attachTeamAttribution(draft, teamLookup, { projectRegistry });
  const { matchers, caseSensitive } = matcherState;
  const matched_projects = matchProjects(draft.text, matchers, caseSensitive);
  draft.matched_projects = matched_projects;
  return {
    source: "slack",
    channel_id: channel.channel_id,
    channel_name: channel.name,
    message_id: "slack:" + channel.channel_id + ":" + ts,
    created_at: raw.created_at_iso || null,
    sender_user_id: draft.sender_user_id ?? raw.user_id ?? null,
    sender_name: draft.sender_name ?? raw.user_name ?? null,
    text: draft.text,
    thread_ts: raw.thread_ts ?? null,
    matched_projects,
    sender_team_scope: draft.sender_team_scope ?? "unknown",
    mentioned_team_members: draft.mentioned_team_members || [],
  };
}

export async function runSlackCollect(args){
  if(args===undefined||args===null) args=parseArgs();
  const mock=getBool(args,"mock",false);
  const runDate=getString(args, "run-date");
  if (!runDate) {
    throw new Error("--run-date is required");
  }
  const resolved=resolveDailyWindow({ ...args, "run-date": runDate });
  if (resolved.skip) {
    return { skipped: true, reason: resolved.reason, runDate: resolved.runDate };
  }
  const channelConfig=readJson("config/slack-allowed-channels.json");
  const enabledChannels=(channelConfig.channels || []).filter((c) => c.enabled);
  const range=windowToUnixSeconds(resolved.window);
  const start=range.start;
  const end=range.end;
  const client=createSlackMcpClient({ mock });
  const matcherState=loadProjectMatcher();
  const teamLookup=buildTeamLookup(loadTeamRegistry());
  const projectRegistry=readJson("config/project-registry.json");
  const messages=[];
  const channelsMeta=[];
  for (const channel of enabledChannels) {
    const rawMessages=await client.fetchChannelHistory({
      channelId: channel.channel_id,
      oldest: String(start),
      latest: String(end),
      maxMessages: 2000,
    });
    const normalized=rawMessages.map((m) =>
      normalizeSlackMessage(m, channel, matcherState, teamLookup, projectRegistry),
    );
    messages.push(...normalized);
    channelsMeta.push({
      channel_id: channel.channel_id,
      name: channel.name,
      messages_read: normalized.length,
    });
  }
  const activeChannels=channelsMeta.filter((c) => c.messages_read > 0);
  const matchedCount=messages.filter((m) => (m.matched_projects || []).length > 0).length;
  const teamCoverage=summarizeTeamCoverage(messages);
  const coverage={
    channels_scanned_count: enabledChannels.length,
    active_channels_count: activeChannels.length,
    messages_read: messages.length,
    matched_project_messages_count: matchedCount,
    ...teamCoverage,
  };
  const out={
    runDate: resolved.runDate,
    window: resolved.window,
    channels: channelsMeta,
    messages,
    coverage,
  };
  const outPath=path.join(outputDirForDate(resolved.runDate), "slack-source.json");
  writeJson(outPath, out);
  return { ...out, output_path: outPath, runDate: resolved.runDate };
}

async function main() {
  const result=await runSlackCollect();
  if (result.skipped) {
    console.log(JSON.stringify({ skipped: true, reason: result.reason, run_date: result.runDate }));
    process.exit(0);
  }
  console.log(JSON.stringify({
    ok: true,
    output_path: result.output_path,
    messages: result.messages.length,
    coverage: result.coverage,
  }));
}

const isMain=process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
