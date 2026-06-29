import { runLarkCli as defaultRunLarkCli } from "./lark-cli.mjs";
import {
  createFeishuAuthExpiredError,
  enrichFeishuAuthError,
  isFeishuAuthExpiredMessage,
} from "./feishu-auth-errors.mjs";

const FAIL_USER_STATUSES = new Set([
  "missing",
  "expired",
  "invalid",
  "logged_out",
  "unauthorized",
]);

export function parseAuthStatusPayload(payload) {
  const user = payload?.identities?.user;
  if (!user) {
    return { userReady: false, userOpenId: null, reason: "user_identity_missing" };
  }
  const openId = user.openId ?? user.open_id ?? null;
  const status = user.status;
  const message = [user.message, user.hint, payload?.note].filter(Boolean).join("\n");

  if (!openId) {
    return { userReady: false, userOpenId: null, reason: "no_open_id" };
  }
  if (user.available !== true) {
    return {
      userReady: false,
      userOpenId: openId,
      reason: status ? "user_" + status : "user_not_available",
    };
  }
  if (FAIL_USER_STATUSES.has(status)) {
    return { userReady: false, userOpenId: openId, reason: "user_" + status };
  }
  if (status === "needs_refresh") {
    return { userReady: true, userOpenId: openId, reason: null };
  }
  if (status === "ready") {
    if (isFeishuAuthExpiredMessage(message)) {
      return { userReady: false, userOpenId: openId, reason: "auth_expired_message" };
    }
    return { userReady: true, userOpenId: openId, reason: null };
  }
  return {
    userReady: false,
    userOpenId: openId,
    reason: status ? "user_" + status : "user_not_ready",
  };
}

export function checkFeishuUserAuth(options) {
  const dryRun = options && options.dryRun;
  if (dryRun) return { ok: true, dry_run: true };
  const bin = options && options.bin;
  const runLarkCli = options && options.runLarkCli;
  const runner = runLarkCli || ((args) => defaultRunLarkCli(args, bin ? { bin } : {}));
  let payload;
  try {
    payload = runner(["auth", "status"]);
  } catch (err) {
    throw enrichFeishuAuthError(err);
  }
  const parsed = parseAuthStatusPayload(payload);
  if (!parsed.userReady) {
    const u = payload && payload.identities && payload.identities.user;
    throw createFeishuAuthExpiredError((u && u.message) || (u && u.hint) || parsed.reason || "Feishu user auth not ready");
  }
  const user = payload.identities.user;
  return {
    ok: true,
    open_id: parsed.userOpenId,
    user_name: user.userName ?? user.user_name ?? null,
    status: user.status,
    token_status: user.tokenStatus ?? user.token_status ?? null,
    expires_at: user.expiresAt ?? user.expires_at ?? null,
  };
}
