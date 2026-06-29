const SLACK_API_BASE = "https://slack.com/api/";

export function slackTsToIso(ts) {
  const sec = Number(String(ts).split(".")[0]);
  if (!Number.isFinite(sec)) return null;
  return new Date(sec * 1000).toISOString();
}

export function formatSlackApiStats(stats) {
  const calls = (stats && stats.calls) || {};
  const total = Object.values(calls).reduce(function (sum, n) { return sum + n; }, 0);
  const byMethod = Object.keys(calls).sort().map(function (method) { return method + "=" + calls[method]; }).join(", ");
  const durationMs = (stats && stats.duration_ms) != null ? stats.duration_ms : 0;
  const rateLimitCount = (stats && stats.rate_limit_retries) != null ? stats.rate_limit_retries : 0;
  let line = "Slack API stats: duration_ms=" + durationMs + "; total_calls=" + total;
  if (byMethod) line += " (" + byMethod + ")";
  line += "; rate_limit_count=" + rateLimitCount;
  return line;
}


function sanitizeSlackErrorResponse(data) {
  if (data == null || typeof data !== "object") return data;
  const out = Object.assign({}, data);
  delete out.token;
  return out;
}

export function createSlackApiError(method, data) {
  const error = (data && data.error) || "unknown";
  let message = "Slack API " + method + " failed: " + error;
  if (data != null && data.needed != null) message += "; needed=" + data.needed;
  if (data != null && data.provided != null) message += "; provided=" + data.provided;
  const err = new Error(message);
  err.slackError = data && data.error;
  err.needed = data && data.needed;
  err.provided = data && data.provided;
  err.response = sanitizeSlackErrorResponse(data);
  return err;
}

function createStats() { return { calls: {}, rate_limit_retries: 0, sleep_ms: 0 }; }

function incrementCall(stats, method) { stats.calls[method] = (stats.calls[method] || 0) + 1; }

export function createSlackClient(options = {}) {
  const token = options.token;
  const fetchFn = options.fetchFn || globalThis.fetch.bind(globalThis);
  const sleepFn = options.sleepFn || function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
  const startedAt = Date.now();
  const stats = createStats();
  let queue = Promise.resolve();
  const lastCallAtByMethod = new Map();
  let lastHistoryChannelId = null;
  const userCache = new Map();
  function getStats() {
    return {
      calls: Object.assign({}, stats.calls),
      rate_limit_retries: stats.rate_limit_retries,
      sleep_ms: stats.sleep_ms,
      duration_ms: Date.now() - startedAt,
    };
  }
  async function sleep(ms) {
    const delay = Math.max(0, Number(ms) || 0);
    if (delay <= 0) return;
    stats.sleep_ms += delay;
    await sleepFn(delay);
  }
  function enqueue(task) {
    const run = queue.then(task);
    queue = run.catch(function () {});
    return run;
  }
  async function waitMethodInterval(method) {
    const minIntervalMs = 1000;
    const lastAt = lastCallAtByMethod.get(method) || 0;
    const now = Date.now();
    const waitMs = Math.max(0, lastAt + minIntervalMs - now);
    if (waitMs > 0) await sleep(waitMs);
    lastCallAtByMethod.set(method, Date.now());
  }
  function readRetryAfterSeconds(response) {
    const headers = response && response.headers;
    if (!headers || typeof headers.get != "function") return 0;
    const raw = headers.get("Retry-After") || headers.get("retry-after");
    const sec = Number(raw);
    return Number.isFinite(sec) && sec >= 0 ? sec : 0;
  }
  function isRateLimited(httpStatus, data) {
    if (httpStatus === 429) return true;
    return Boolean(data && data.ok === false && data.error === "ratelimited");
  }
  async function postMethod(method, params) {
    return enqueue(async function () {
      await waitMethodInterval(method);
      if (method === "conversations.history") {
        const channelId = params.channel;
        if (lastHistoryChannelId != null && lastHistoryChannelId !== channelId) {
          await sleep(1000);
        }
        lastHistoryChannelId = channelId;
      }
      const body = new URLSearchParams(Object.assign({ token: token }, params));
      while (true) {
        incrementCall(stats, method);
        const response = await fetchFn(SLACK_API_BASE + method, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: body,
        });
        let data = null;
        try { data = await response.json(); } catch (err) { data = { ok: false, error: "invalid_response" }; }
        const httpStatus = response.status != null ? response.status : (response.ok === false ? 429 : 200);
        if (isRateLimited(httpStatus, data)) {
          stats.rate_limit_retries += 1;
          const retryAfterSec = readRetryAfterSeconds(response);
          await sleep((retryAfterSec + 1) * 1000);
          continue;
        }
        if (!data || data.ok === false) {
          throw createSlackApiError(method, data);
        }
        return data;
      }
    });
  }
  async function paginateConversationsList(params) {
    const onListPage = params.onListPage;
    const listParamsBase = Object.assign({}, params);
    delete listParamsBase.onListPage;
    const channels = [];
    let cursor = "";
    let pageIndex = 0;
    while (true) {
      if (pageIndex > 0) { await sleep(1000); }
      const listParams = Object.assign({}, listParamsBase, { limit: "200" });
      if (cursor) listParams.cursor = cursor;
      const data = await postMethod("conversations.list", listParams);
      const batch = data.channels || [];
      channels.push.apply(channels, batch);
      const meta = data.response_metadata || {};
      const nextCursor = meta.next_cursor || "";
      if (onListPage) {
        onListPage({
          page: pageIndex + 1,
          count: batch.length,
          next_cursor: nextCursor || "(none)",
        });
      }
      cursor = nextCursor;
      if (!cursor) break;
      pageIndex += 1;
    }
    return channels;
  }
  async function authTest() {
    const data = await postMethod("auth.test", {});
    return { team: data.team, user: data.user, team_id: data.team_id, user_id: data.user_id };
  }
  async function listChannels(opts) {
    opts = opts || {};
    const params = { types: "public_channel,private_channel" };
    if (opts.onListPage) params.onListPage = opts.onListPage;
    return paginateConversationsList(params);
  }
  async function listConversations(opts) {
    opts = opts || {};
    const params = { types: opts.types || "public_channel,private_channel" };
    if (opts.onListPage) params.onListPage = opts.onListPage;
    return paginateConversationsList(params);
  }
  async function getUserInfo(userId) {
    if (!userId) return null;
    if (userCache.has(userId)) return userCache.get(userId);
    const data = await postMethod("users.info", { user: userId });
    const user = data.user || {};
    const profile = user.profile || {};
    const normalized = {
      id: user.id || userId,
      name: user.name || profile.display_name || profile.real_name || user.real_name || userId,
    };
    userCache.set(userId, normalized);
    return normalized;
  }
  async function paginateMessages(method, baseParams, maxMessages) {
    const messages = [];
    let cursor = "";
    while (true) {
      const req = Object.assign({}, baseParams, { limit: "200" });
      if (cursor) req.cursor = cursor;
      const data = await postMethod(method, req);
      const batch = data.messages || [];
      messages.push.apply(messages, batch);
      if (maxMessages != null && messages.length >= maxMessages) {
        return messages.slice(0, maxMessages);
      }
      const meta = data.response_metadata || {};
      cursor = meta.next_cursor || "";
      if (!cursor || batch.length === 0) break;
    }
    return messages;
  }
  async function getChannelHistory(opts) {
    const base = { channel: opts.channelId };
    if (opts.oldest != null) base.oldest = String(opts.oldest);
    if (opts.latest != null) base.latest = String(opts.latest);
    if (opts.inclusive != null) base.inclusive = opts.inclusive ? "true" : "false";
    return paginateMessages("conversations.history", base, opts.limit);
  }
  async function getThreadReplies(opts) {
    const base = { channel: opts.channelId, ts: String(opts.threadTs) };
    if (opts.oldest != null) base.oldest = String(opts.oldest);
    if (opts.latest != null) base.latest = String(opts.latest);
    if (opts.inclusive != null) base.inclusive = opts.inclusive ? "true" : "false";
    return paginateMessages("conversations.replies", base, opts.limit);
  }
  return {
    authTest: authTest,
    listChannels: listChannels,
    listConversations: listConversations,
    getChannelHistory: getChannelHistory,
    getUserInfo: getUserInfo,
    getThreadReplies: getThreadReplies,
    getStats: getStats,
  };
}
