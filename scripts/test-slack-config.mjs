import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { resolveSlackToken } from "./lib/slack-config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const authPath = path.join(projectRoot, ".tmp", "test-slack-auth.json");

function assert(c, m) {
  if (!c) throw new Error(m);
}

function withEnv(patch, fn) {
  const prev = {};
  for (const k of Object.keys(patch)) {
    prev[k] = process.env[k];
    if (patch[k] == null) delete process.env[k];
    else process.env[k] = patch[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(patch)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

fs.mkdirSync(path.dirname(authPath), { recursive: true });
fs.writeFileSync(
  authPath,
  JSON.stringify({ access_token: "xoxp-from-file" }, null, 2) + "\n",
);

withEnv(
  { SLACK_USER_TOKEN: "xoxp-user", SLACK_BOT_TOKEN: "xoxb-bot" },
  () => {
    const r = resolveSlackToken({ authFilePath: ".tmp/test-slack-auth.json" });
    assert(r.token === "xoxp-from-file", "auth file priority");
    assert(r.tokenType === "user_token", "auth file user type");
    assert(r.tokenSource === "auth_file", "auth file source");
  },
);

withEnv(
  {
    SLACK_AUTH_FILE: ".tmp/missing-slack-auth-for-env.json",
    SLACK_USER_TOKEN: "xoxp-user",
    SLACK_BOT_TOKEN: "xoxb-bot",
  },
  () => {
    const r = resolveSlackToken();
    assert(r.token === "xoxp-user", "prefer user env");
    assert(r.tokenType === "user_token", "user type");
    assert(r.tokenSource === "env_user", "env user source");
  },
);

withEnv(
  {
    SLACK_AUTH_FILE: ".tmp/missing-slack-auth-for-env.json",
    SLACK_USER_TOKEN: null,
    SLACK_BOT_TOKEN: "xoxb-only",
  },
  () => {
  const r = resolveSlackToken();
  assert(r.token === "xoxb-only", "bot fallback");
  assert(r.tokenType === "bot_token", "bot type");
  assert(r.tokenSource === "env_bot", "env bot source");
});

let threw = false;
withEnv({ SLACK_AUTH_FILE: ".tmp/missing-slack-auth-for-env.json", SLACK_USER_TOKEN: "xoxb-botish", SLACK_BOT_TOKEN: null }, () => {
  try {
    resolveSlackToken();
  } catch (err) {
    threw = true;
    assert(err.code === "slack_user_token_is_bot_token", "user bot code");
  }
});
assert(threw, "user bot throws");

threw = false;
withEnv({ SLACK_AUTH_FILE: ".tmp/missing-slack-auth-for-env.json", SLACK_USER_TOKEN: null, SLACK_BOT_TOKEN: "xoxp-userish" }, () => {
  try {
    resolveSlackToken();
  } catch (err) {
    threw = true;
    assert(err.code === "slack_bot_token_is_user_token", "bot user code");
  }
});
assert(threw, "bot user throws");

threw = false;
withEnv({ SLACK_USER_TOKEN: null, SLACK_BOT_TOKEN: null }, () => {
  try {
    resolveSlackToken({ authFilePath: ".tmp/missing-slack-auth.json" });
  } catch (err) {
    threw = true;
    assert(err.code === "slack_token_missing", "code");
  }
});
assert(threw, "missing throws");


import { parseChannelSpec } from "./lib/slack-config.mjs";

withEnv({ SLACK_CHANNELS: "auto", SLACK_AUTO_DISCOVER: null }, () => {
  const r = parseChannelSpec("auto");
  assert(r.autoDiscover === true, "auto only discover");
  assert(r.manualChannelNames.length === 0, "auto only manual empty");
});

withEnv({ SLACK_CHANNELS: "auto,dogfooding-stori", SLACK_AUTO_DISCOVER: null }, () => {
  const r = parseChannelSpec("auto,dogfooding-stori");
  assert(r.autoDiscover === true, "auto plus manual discover");
  assert(r.manualChannelNames.join(",") === "dogfooding-stori", "auto plus manual names");
});

withEnv({ SLACK_CHANNELS: "", SLACK_AUTO_DISCOVER: "true" }, () => {
  const r = parseChannelSpec(null, { SLACK_AUTO_DISCOVER: "true" });
  assert(r.autoDiscover === true, "env auto discover");
  assert(r.manualChannelNames.length === 0, "env auto manual empty");
});
console.log("test:slack-config ok");
