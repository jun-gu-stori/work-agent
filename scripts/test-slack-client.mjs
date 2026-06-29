import {
  createSlackClient,
  createSlackApiError,
  sanitizeSlackParamsForLog,
  logSlackApiFailure,
  isRetryableNetworkError,
} from "./lib/slack-client.mjs";

function assert(c, m) {
  if (!c) throw new Error(m);
}


const secretToken = "xoxb-SUPER-SECRET-TOKEN-12345";
const scopeData = {
  ok: false,
  error: "missing_scope",
  needed: "channels:history",
  provided: "channels:read",
  token: secretToken,
};
const apiErr = createSlackApiError("conversations.list", scopeData);
assert(apiErr.message === "Slack API conversations.list failed: missing_scope; needed=channels:history; provided=channels:read", "createSlackApiError message");
assert(apiErr.slackError === "missing_scope", "createSlackApiError slackError");
assert(apiErr.needed === "channels:history", "createSlackApiError needed");
assert(apiErr.provided === "channels:read", "createSlackApiError provided");
assert(apiErr.response && apiErr.response.token === undefined, "createSlackApiError response strips token");
assert(!apiErr.message.includes(secretToken), "createSlackApiError message has no token");

const epipeViaCause = new Error("fetch failed", { cause: { code: "EPIPE" } });
assert(isRetryableNetworkError(epipeViaCause), "isRetryableNetworkError detects EPIPE via cause.code");
assert(!isRetryableNetworkError(new Error("x", { cause: { code: "ENOTFOUND" } })), "ENOTFOUND not retryable");

const listToken = "xoxb-list-conversations-secret-67890";
const fetchFnMissingScope = async () => ({
  ok: true,
  json: async () => ({
    ok: false,
    error: "missing_scope",
    needed: "groups:read",
    provided: "channels:read",
  }),
});
const clientScope = createSlackClient({ token: listToken, fetchFn: fetchFnMissingScope });
let scopeThrown = null;
try {
  await clientScope.listConversations();
} catch (err) {
  scopeThrown = err;
}
assert(scopeThrown, "listConversations throws on API error");
assert(scopeThrown.message.includes("Slack API conversations.list failed: missing_scope"), "listConversations enriched base message");
assert(scopeThrown.message.includes("needed=groups:read"), "listConversations needed in message");
assert(scopeThrown.message.includes("provided=channels:read"), "listConversations provided in message");
assert(!scopeThrown.message.includes(listToken), "listConversations error message has no token");
let authFetchInits = [];
const fetchFnAuth = async (url, init) => { authFetchInits.push(init); return { ok: true, json: async () => ({ ok: true, team: "T", user: "U" }) }; };
const clientAuth = createSlackClient({ token: "x", fetchFn: fetchFnAuth });
const auth = await clientAuth.authTest();
assert(auth.team == "T", "auth");
assert(authFetchInits[0].headers.Connection == "close", "auth.test fetch Connection close");

let epipeCalls=0;
const networkSleeps=[];
const fetchFnEpipe=async()=>{
  epipeCalls++;
  if(epipeCalls<2) throw new Error("write EPIPE",{cause:{code:"EPIPE"}});
  return { ok:true, json:async()=>({ ok:true, team:"T-epipe", user:"U" }) };
};
const clientEpipe=createSlackClient({ token:"x", fetchFn:fetchFnEpipe, sleepFn:async(ms)=>{ networkSleeps.push(ms); } });
const authEpipe=await clientEpipe.authTest();
assert(authEpipe.team==="T-epipe","EPIPE retry success authTest");
assert(Object.is(epipeCalls,2),"EPIPE two fetch calls");
assert(Object.is(networkSleeps.length,1)&&Object.is(networkSleeps[0],500),"EPIPE first retry delay 500ms");

let enotfoundCalls=0;
const fetchFnEnotfound=async()=>{
  enotfoundCalls++;
  throw new Error("getaddrinfo ENOTFOUND",{cause:{code:"ENOTFOUND"}});
};
const clientEnotfound=createSlackClient({ token:"x", fetchFn:fetchFnEnotfound });
let enotfoundThrown=null;
try{ await clientEnotfound.authTest(); }catch(err){ enotfoundThrown=err; }
assert(enotfoundThrown,"ENOTFOUND throws");
assert(Object.is(enotfoundCalls,1),"ENOTFOUND only one fetch");

let calls = 0;
const sleeps = [];
const fetchFn429 = async () => {
  calls = Number(calls) + 1;
  if (calls === 1) {
    return {
      ok: false,
      status: 429,
      headers: { get: (h) => (String(h).toLowerCase() === "retry-after" ? "2" : null) },
      json: async () => ({ ok: false, error: "ratelimited" }),
    };
  }
  return { ok: true, json: async () => ({ ok: true, team: "T2" }) };
};
const client429 = createSlackClient({ token: "x", fetchFn: fetchFn429, sleepFn: async (ms) => { sleeps.push(ms); } });
const auth2 = await client429.authTest();
assert(auth2.team === "T2", "retry success");
assert(calls === 2, "retry calls");
assert(sleeps.length === 1 && sleeps[0] === 3000, "retry sleep Retry-After+1");


let historyBody = null;
const fetchFnHistory = async (url, init) => {
  if (String(url).includes("conversations.history")) {
    historyBody = new URLSearchParams(String(init && init.body != null ? init.body : ""));
    return { ok: true, json: async () => ({ ok: true, messages: [] }) };
  }
  return { ok: true, json: async () => ({ ok: true }) };
};
const clientHistory = createSlackClient({ token: "x", fetchFn: fetchFnHistory });
await clientHistory.getChannelHistory({ channelId: "C1", oldest: "1", latest: "2", inclusive: false, limit: 1 });
assert(historyBody && historyBody.get("inclusive") === "false", "getChannelHistory inclusive false");
assert(historyBody.get("limit") === "200", "getChannelHistory api limit 200");

const sanitized = sanitizeSlackParamsForLog({ token: secretToken, channel: "C1" });
assert(sanitized.token === undefined, "sanitizeSlackParamsForLog strips token");
assert(sanitized.channel === "C1", "sanitizeSlackParamsForLog keeps channel");
logSlackApiFailure({ method: "auth.test", params: { token: secretToken }, err: new Error("boom") });

console.log("test:slack-client ok");

