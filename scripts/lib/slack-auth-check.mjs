import { isSlackEnabled, getSlackConfig } from "./slack-config.mjs";
import { createSlackClient } from "./slack-client.mjs";

export async function checkSlackAuth(options) {
  const fetchFn = options ? options.fetchFn : undefined;
  if (!isSlackEnabled()) {
    return { ok: true, skipped: true, reason: "slack_disabled" };
  }
  const config = getSlackConfig();
  const client = createSlackClient({ token: config.token, fetchFn });
  return client.authTest().then((auth) => ({
    ok: true,
    token_type: config.tokenType,
    token_source: config.tokenSource,
    team: auth.team,
    user: auth.user,
    channels: config.manualChannelNames,
  }));
}

export const checkSlackBotAuth = checkSlackAuth;
