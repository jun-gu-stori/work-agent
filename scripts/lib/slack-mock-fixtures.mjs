export const MOCK_SLACK_CHANNEL_ID = "C_MOCK_TEAM";

export const MOCK_SLACK_MESSAGES = [
  {
    ts: "1781150400.000101",
    user_id: "U_MOCK_LIN",
    user_name: "林小勉",
    text: "StoriClaw AI agent rollout — please review @孙健强",
    thread_ts: null,
  },
  {
    ts: "1781154000.000102",
    user_id: "U_MOCK_SUN",
    user_name: "孙健强",
    text: "Marketing Campaign push metrics look good for CRM",
    thread_ts: null,
  },
  {
    ts: "1781157600.000103",
    user_id: "U_UNKNOWN_GUEST",
    user_name: "External Guest",
    text: "Quick sync on logistics, no project keywords",
    thread_ts: null,
  },
  {
    ts: "1781161200.000104",
    user_id: "U_UNKNOWN_GUEST",
    user_name: "External Guest",
    text: "FYI @林小勉 please confirm",
    thread_ts: "1781161200.000104",
  },
];

function slackTsToNumber(ts) {
  return Number(String(ts).split(".")[0]);
}

function inRange(ts, oldest, latest) {
  const n = slackTsToNumber(ts);
  const lo = oldest != null ? Number(oldest) : null;
  const hi = latest != null ? Number(latest) : null;
  if (lo != null && n < lo) return false;
  if (hi != null && n >= hi) return false;
  return true;
}

export function mockChannelHistory({ channelId, oldest, latest, maxMessages = 100, cursor = null }) {
  if (channelId !== MOCK_SLACK_CHANNEL_ID) {
    return { messages: [], next_cursor: null };
  }
  const filtered = MOCK_SLACK_MESSAGES.filter((m) => inRange(m.ts, oldest, latest));
  if (cursor) {
    return { messages: [], next_cursor: null };
  }
  const slice = filtered.slice(0, maxMessages).map((m) => ({
    ...m,
    created_at_iso: new Date(Number(String(m.ts).split(".")[0]) * 1000).toISOString(),
  }));
  return { messages: slice, next_cursor: null };
}
