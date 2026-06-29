import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { checkSlackAuth } from "./lib/slack-auth-check.mjs";
function assert(c, m) { if (!c) throw new Error(m); }

Reflect.set(process.env, "SLACK_ENABLED", "true");
Reflect.set(process.env, "SLACK_USER_TOKEN", "xoxp-test");
delete process.env.SLACK_BOT_TOKEN;
Reflect.set(process.env, "SLACK_CHANNELS", "general");
Reflect.set(process.env, "SLACK_AUTH_FILE", ".tmp/missing-slack-auth-check.json");

const fetchFn = async (url) => {
  const m = url.split("/").pop();
  if (m == "auth.test") {
    return { ok: true, json: async () => ({ ok: true, team: "T1", user: "U1" }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};

const result = await checkSlackAuth({ fetchFn });
assert(result.ok, "ok");
assert(result.token_type == "user_token", "token_type");
assert(result.token_source == "env_user", "token_source env");
assert(result.team == "T1", "team");
assert(result.user == "U1", "user");
assert(Array.isArray(result.channels) && result.channels[0] == "general", "channels");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const authPath = path.join(projectRoot, ".tmp", "test-auth.json");
fs.mkdirSync(path.dirname(authPath), { recursive: true });
fs.writeFileSync(authPath, JSON.stringify({ access_token: "xoxp-auth-file" }) + "\n");
delete process.env.SLACK_USER_TOKEN;
delete process.env.SLACK_BOT_TOKEN;
Reflect.set(process.env, "SLACK_AUTH_FILE", ".tmp/test-auth.json");
const fromFile = await checkSlackAuth({ fetchFn });
assert(fromFile.token_source == "auth_file", "token_source auth_file");

console.log("test:slack-auth-check ok");
