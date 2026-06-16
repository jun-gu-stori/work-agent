import { pathToFileURL } from "url";
import { parseArgs, getBool } from "./lib/parse-args.mjs";
import { checkFeishuUserAuth } from "./lib/feishu-auth-check.mjs";
import { enrichFeishuAuthError } from "./lib/feishu-auth-errors.mjs";

export function runCheckAuth(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const dryRun = getBool(args, "dry-run", false);
  try {
    const result = checkFeishuUserAuth({ dryRun });
    console.log(JSON.stringify(result));
    return result;
  } catch (err) {
    const enriched = enrichFeishuAuthError(err);
    const payload = {
      ok: false,
      error_code: enriched.code || "auth_check_failed",
      hint: enriched.hint || null,
      message: enriched instanceof Error ? enriched.message : String(enriched),
    };
    console.error(JSON.stringify(payload));
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCheckAuth();
}
