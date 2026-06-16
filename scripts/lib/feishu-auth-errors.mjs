export const FEISHU_AUTH_EXPIRED_CODE = "feishu_auth_expired";
export const FEISHU_AUTH_EXPIRED_HINT = "lark-cli auth login";

const AUTH_PATTERNS = ["\\bauth(?:entication)?\\s+(?:expired|invalid|failed|required)\\b","\\btoken\\s+(?:expired|invalid|missing)\\b","\\baccess[_\\s-]?token\\b.*\\b(?:expired|invalid|missing)\\b","\\brefresh[_\\s-]?token\\b.*\\b(?:expired|invalid|missing)\\b","\\bnot\\s+(?:logged|signed)\\s+in\\b","\\bplease\\s+(?:run\\s+)?(?:lark-cli\\s+)?auth\\s+login\\b","\\blark-cli\\s+auth\\s+login\\b","\\bunauthorized\\b","\\b401\\b","\\b99991663\\b","\\b99991668\\b","\\b99991669\\b"].map((source) => new RegExp(source, "i"));

export function isFeishuAuthExpiredMessage(message) {
  const text = String(message ?? "").trim();
  if (!text) return false;
  return AUTH_PATTERNS.some((pattern) => pattern.test(text));
}

export function classifyFeishuAuthError(err) {
  const parts = [err?.message, err?.stderr, err?.stdout, err?.raw, typeof err === "string" ? err : null].filter(Boolean);
  const combined = parts.join("\n");
  if (!isFeishuAuthExpiredMessage(combined)) return null;
  return { code: FEISHU_AUTH_EXPIRED_CODE, hint: FEISHU_AUTH_EXPIRED_HINT };
}

export function createFeishuAuthExpiredError(message, { cause } = {}) {
  const err = Object.assign(new Error(message || "Feishu auth expired"), {
    code: FEISHU_AUTH_EXPIRED_CODE,
    hint: FEISHU_AUTH_EXPIRED_HINT,
  });
  if (cause) err.cause = cause;
  return err;
}

export function enrichFeishuAuthError(err) {
  const classified = classifyFeishuAuthError(err);
  if (!classified) return err;
  if (err?.code === classified.code && err?.hint) return err;
  const enriched = Object.assign(
    err instanceof Error ? err : new Error(String(err ?? "Feishu auth expired")),
    { code: classified.code, hint: classified.hint },
  );
  return enriched;
}
