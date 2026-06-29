import { checkFeishuUserAuth, parseAuthStatusPayload } from "./lib/feishu-auth-check.mjs";
import { FEISHU_AUTH_EXPIRED_CODE } from "./lib/feishu-auth-errors.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const readyPayload = {
  identities: {
    user: {
      status: "ready",
      available: true,
      openId: "ou_test_user",
      userName: "Test User",
    },
  },
};

const ready = checkFeishuUserAuth({ runLarkCli: () => readyPayload });
assert(ready.ok === true, "ready ok");
assert(ready.open_id === "ou_test_user", "open_id");

const missingPayload = {
  identities: {
    user: { status: "missing", available: false, openId: "ou_missing" },
  },
};

let threw = false;
try {
  checkFeishuUserAuth({ runLarkCli: () => missingPayload });
} catch (err) {
  threw = true;
  assert(err.code === FEISHU_AUTH_EXPIRED_CODE, "missing code");
}
assert(threw, "missing throws");

const expiredPayload = {
  identities: {
    user: {
      status: "ready",
      available: true,
      openId: "ou_x",
      message: "token expired",
    },
  },
};

const parsedExpired = parseAuthStatusPayload(expiredPayload);
assert(parsedExpired.userReady === false, "parsed expired");

threw = false;
try {
  checkFeishuUserAuth({ runLarkCli: () => expiredPayload });
} catch (err) {
  threw = true;
  assert(err.code === FEISHU_AUTH_EXPIRED_CODE, "expired code");
}
assert(threw, "expired throws");

const needsRefreshPayload = {
  identities: {
    user: {
      status: "needs_refresh",
      available: true,
      openId: "ou_refresh_user",
      userName: "Refresh User",
      message: "Access token will auto-refresh on the next API call",
      token_status: "needs_refresh",
      expires_at: "2026-06-17T12:00:00.000Z",
    },
  },
};

const parsedNeedsRefresh = parseAuthStatusPayload(needsRefreshPayload);
assert(parsedNeedsRefresh.userReady === true, "parsed needs_refresh ready");

const needsRefresh = checkFeishuUserAuth({ runLarkCli: () => needsRefreshPayload });
assert(needsRefresh.ok === true, "needs_refresh ok");
assert(needsRefresh.open_id === "ou_refresh_user", "needs_refresh open_id");
assert(needsRefresh.status === "needs_refresh", "needs_refresh status");
assert(needsRefresh.token_status === "needs_refresh", "needs_refresh token_status");
assert(needsRefresh.expires_at === "2026-06-17T12:00:00.000Z", "needs_refresh expires_at");

console.log("test-feishu-auth-check: ok");
