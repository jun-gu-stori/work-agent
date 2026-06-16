import {
  FEISHU_AUTH_EXPIRED_CODE,
  FEISHU_AUTH_EXPIRED_HINT,
  isFeishuAuthExpiredMessage,
  classifyFeishuAuthError,
  createFeishuAuthExpiredError,
  enrichFeishuAuthError,
} from "./lib/feishu-auth-errors.mjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(isFeishuAuthExpiredMessage("token expired"), "token expired");
assert(isFeishuAuthExpiredMessage("Please run lark-cli auth login"), "login hint");
assert(isFeishuAuthExpiredMessage("error 99991663 from api"), "feishu code");
assert(!isFeishuAuthExpiredMessage("network timeout"), "non-auth");

const classified = classifyFeishuAuthError({ message: "unauthorized", stderr: "401" });
assert(classified?.code === FEISHU_AUTH_EXPIRED_CODE, "classify code");
assert(classified?.hint === FEISHU_AUTH_EXPIRED_HINT, "classify hint");

const created = createFeishuAuthExpiredError("bad token");
assert(created.code === FEISHU_AUTH_EXPIRED_CODE, "created code");
assert(created.hint === FEISHU_AUTH_EXPIRED_HINT, "created hint");

const enriched = enrichFeishuAuthError(new Error("access_token invalid"));
assert(enriched.code === FEISHU_AUTH_EXPIRED_CODE, "enrich code");

console.log("test-feishu-auth-errors: ok");
