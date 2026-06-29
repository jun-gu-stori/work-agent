import { pathToFileURL } from "url";
import { parseArgs, getBool } from "./lib/parse-args.mjs";
import { checkFeishuUserAuth } from "./lib/feishu-auth-check.mjs";
import { enrichFeishuAuthError } from "./lib/feishu-auth-errors.mjs";
import { checkSlackAuth } from "./lib/slack-auth-check.mjs";

export async function runCheckAuth(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const dryRun = getBool(args, "dry-run", false);
  try {
    const result = checkFeishuUserAuth({ dryRun });
    const slackResult = await checkSlackAuth({});
    result.slack = slackResult;
    console.log(JSON.stringify(result));
    return result;
  } catch (err) {
    const enriched = enrichFeishuAuthError(err);
    const payload = {
      ok: false,
      error_code: err.code || enriched.code || "auth_check_failed",
      hint: err?.hint || enriched.hint || null,
      message: err instanceof Error ? err.message : String(err),
    };
    console.error(JSON.stringify(payload));
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCheckAuth().catch((err) => {
    const payload = { ok: false, error_code: err.code || "slack_auth_failed", message: err.message };
    console.error(JSON.stringify(payload));
    process.exit(1);
  });
}
