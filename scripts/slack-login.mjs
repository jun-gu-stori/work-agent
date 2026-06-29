import http from "http";
import { pathToFileURL } from "url";
import { spawn } from "child_process";
import { writeSlackAuthFile, tokenPrefix } from "./lib/slack-auth-store.mjs";

const REDIRECT_URI = "http://localhost:53682/slack/oauth/callback";
const PORT = 53682;
const PATHNAME = "/slack/oauth/callback";
const USER_SCOPES = "channels:read,channels:history,groups:read,groups:history,im:read,im:history,mpim:read,mpim:history,users:read";

const CONFIG_MISSING_MESSAGE = [
  "Missing SLACK_CLIENT_ID or SLACK_CLIENT_SECRET.",
  "Please configure Slack Redirect URL:",
  REDIRECT_URI,
].join(String.fromCharCode(10));



export function getSlackUserScopes() {
  return USER_SCOPES;
}

export function buildSlackAuthorizeUrl(clientId) {
  const authorizeUrl = new URL("https://slack.com/oauth/v2/authorize");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("user_scope", USER_SCOPES);
  authorizeUrl.searchParams.set("redirect_uri", REDIRECT_URI);
  return authorizeUrl;
}

function envGet(name, env) {
  const v = env[name];
  return v == null ? undefined : String(v).trim();
}

function openBrowser(targetUrl, platform) {
  const p = platform || process.platform;
  if (p == "darwin") {
    spawn("open", [targetUrl], { stdio: "ignore", detached: true }).unref();
    return;
  }
  if (p == "linux") {
    spawn("xdg-open", [targetUrl], { stdio: "ignore", detached: true }).unref();
    return;
  }
  console.log("Open this URL in your browser:");
  console.log(targetUrl);
}

export async function runSlackLogin(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const createServerFn = opts.createServer || http.createServer;
  const openFn = opts.openBrowser || openBrowser;

  const clientId = envGet("SLACK_CLIENT_ID", env);
  const clientSecret = envGet("SLACK_CLIENT_SECRET", env);

  if (!clientId || !clientSecret) {
    const err = new Error("SLACK_CLIENT_ID and SLACK_CLIENT_SECRET are required");
    err.code = "slack_oauth_config_missing";
    throw err;
  }

  const authorizeUrl = buildSlackAuthorizeUrl(clientId);

  return new Promise((resolve, reject) => {
    const server = createServerFn(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://" + (req.headers.host || "localhost"));
        if (reqUrl.pathname != PATHNAME) {
          res.writeHead(404);
          res.end("not found");
          return;
        }

        const oauthError = reqUrl.searchParams.get("error");
        if (oauthError) {
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Slack OAuth error: " + oauthError);
          server.close();
          const err = new Error("Slack OAuth error: " + oauthError);
          err.code = "slack_oauth_denied";
          reject(err);
          return;
        }

        const code = reqUrl.searchParams.get("code");
        if (!code) {
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("missing code");
          return;
        }
        const body = new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: REDIRECT_URI,
        });

        const tokenRes = await fetchFn("https://slack.com/api/oauth.v2.access", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        const tokenData = await tokenRes.json();
        if (!tokenData.ok) {
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(tokenData.error || "oauth failed");
          server.close();
          const err = new Error(tokenData.error || "oauth.v2.access failed");
          err.code = tokenData.error || "slack_oauth_failed";
          reject(err);
          return;
        }

        const authedUser = tokenData.authed_user || {};
        const userToken = authedUser.access_token;
        if (!userToken) {
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("missing user token");
          server.close();
          const err = new Error("missing authed_user.access_token");
          err.code = "slack_user_token_missing";
          reject(err);
          return;
        }

        const createdAt = new Date().toISOString();
        const authPayload = {
          access_token: userToken,
          token_type: "user_token",
          team: tokenData.team
            ? { id: tokenData.team.id, name: tokenData.team.name }
            : undefined,
          authed_user: authedUser.id ? { id: authedUser.id } : undefined,
          created_at: createdAt,
        };
        writeSlackAuthFile(authPayload, opts);

        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<html><body><p>Slack login successful. You can close this tab.</p></body></html>");
        server.close();

        const teamName = (tokenData.team && tokenData.team.name) || "unknown";
        resolve({
          ok: true,
          team: teamName,
          token_prefix: tokenPrefix(userToken),
          auth: authPayload,
        });
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("error");
        server.close();
        reject(err);
      }
    });

    server.listen(PORT, "127.0.0.1", () => {
      const url = authorizeUrl.toString();
      console.log("Slack OAuth URL:");
      console.log(url);
      console.log("Slack OAuth user_scope:");
      console.log(authorizeUrl.searchParams.get("user_scope"));
      openFn(url);
    });

    server.on("error", reject);
  });
}
async function main() {
  try {
    const result = await runSlackLogin();
    console.log(
      "Slack login OK — team: " + result.team + ", token: " + result.token_prefix,
    );
  } catch (err) {
    if (err.code === "slack_oauth_config_missing") {
      console.error(CONFIG_MISSING_MESSAGE);
      process.exit(1);
    }
    console.error(err.message || err);
    if (err.code) console.error("code:", err.code);
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url == pathToFileURL(process.argv[1]).href;
if (isMain) main();
