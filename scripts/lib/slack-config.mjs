import { readSlackAuthFile } from "./slack-auth-store.mjs";

export const AUTO_CHANNEL_NAME = "auto";

export function isSlackEnabled() {
  return process.env.SLACK_ENABLED === "true";
}

export function parseChannelNames(channelsStr) {
  if (channelsStr == null || String(channelsStr).trim() === "") return [];
  return String(channelsStr)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseChannelSpec(channelsRaw, env = process.env) {
  const autoDiscoverEnv = env.SLACK_AUTO_DISCOVER === "true";
  const names = parseChannelNames(channelsRaw);
  const hasAutoToken = names.some((n) => n.toLowerCase() === AUTO_CHANNEL_NAME);
  const manualChannelNames = names.filter((n) => n.toLowerCase() !== AUTO_CHANNEL_NAME);
  const autoDiscover = autoDiscoverEnv || hasAutoToken;
  if (!autoDiscover && manualChannelNames.length === 0) {
    const err = new Error("empty Slack channel list");
    err.code = "slack_channels_empty";
    throw err;
  }
  return { autoDiscover, manualChannelNames };
}

function isBotTokenPrefix(token) {
  return token.startsWith("xoxb-") || token.startsWith("xoxe.xoxb-");
}

function isUserTokenPrefix(token) {
  return token.startsWith("xoxp-") || token.startsWith("xoxe.xoxp-");
}

export function resolveSlackToken(options = {}) {
  const auth = readSlackAuthFile(options);
  const authToken = auth?.access_token && String(auth.access_token).trim();
  if (authToken) {
    return {
      token: authToken,
      tokenType: "user_token",
      tokenSource: "auth_file",
    };
  }

  const userRaw = process.env.SLACK_USER_TOKEN;
  const botRaw = process.env.SLACK_BOT_TOKEN;
  const user = userRaw && String(userRaw).trim();
  const bot = botRaw && String(botRaw).trim();

  if (user) {
    if (isBotTokenPrefix(user)) {
      const err = new Error("SLACK_USER_TOKEN looks like a bot token");
      err.code = "slack_user_token_is_bot_token";
      throw err;
    }
    return { token: user, tokenType: "user_token", tokenSource: "env_user" };
  }

  if (bot) {
    if (isUserTokenPrefix(bot)) {
      const err = new Error("SLACK_BOT_TOKEN looks like a user token");
      err.code = "slack_bot_token_is_user_token";
      throw err;
    }
    return { token: bot, tokenType: "bot_token", tokenSource: "env_bot" };
  }

  const err = new Error("missing Slack token (auth file, SLACK_USER_TOKEN, or SLACK_BOT_TOKEN)");
  err.code = "slack_token_missing";
  throw err;
}

export function getSlackConfig(options = {}) {
  if (!isSlackEnabled()) return null;
  const { token, tokenType, tokenSource } = resolveSlackToken(options);
  const channelsRaw = process.env.SLACK_CHANNELS;
  const channelsTrimmed =
    channelsRaw == null ? "" : String(channelsRaw).trim();
  const autoDiscoverEnv = process.env.SLACK_AUTO_DISCOVER === "true";

  if (channelsTrimmed === "" && !autoDiscoverEnv) {
    const err = new Error("missing SLACK_CHANNELS");
    err.code = "slack_channels_missing";
    throw err;
  }

  const { autoDiscover, manualChannelNames } = parseChannelSpec(
    channelsTrimmed === "" ? null : channelsRaw,
    process.env,
  );

  return { token, tokenType, tokenSource, autoDiscover, manualChannelNames };
}
