import { buildSlackAuthorizeUrl, getSlackUserScopes } from "./slack-login.mjs";

function assert(c, m) {
  if (!c) throw new Error(m);
}

const REQUIRED = [
  "channels:read",
  "channels:history",
  "groups:read",
  "groups:history",
  "im:read",
  "im:history",
  "mpim:read",
  "mpim:history",
  "users:read",
];

const scopes = getSlackUserScopes();
for (const scope of REQUIRED) {
  assert(scopes.includes(scope), "getSlackUserScopes missing " + scope);
}

const authorizeUrl = buildSlackAuthorizeUrl("test-client-id");
const userScope = authorizeUrl.searchParams.get("user_scope");
assert(userScope, "user_scope param missing");
assert(userScope.includes("im:read"), "user_scope missing im:read");
assert(userScope.includes("mpim:read"), "user_scope missing mpim:read");
for (const scope of REQUIRED) {
  assert(userScope.includes(scope), "user_scope param missing " + scope);
}

const url = authorizeUrl.toString();
assert(url.includes("im:read") || url.includes("im%3Aread"), "URL missing im:read");
assert(url.includes("mpim:read") || url.includes("mpim%3Aread"), "URL missing mpim:read");

console.log("test-slack-login: ok");
