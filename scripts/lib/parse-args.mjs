const TZ = "Asia/Shanghai";
export function parseArgs(argv = process.argv.slice(2)) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) { args._.push(token); continue; }
    const body = token.slice(2);
    if (!body) continue;
    const eq = body.indexOf("=");
    if (eq !== -1) { args[body.slice(0, eq)] = body.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) { args[body] = next; i++; } else { args[body] = true; }
  }
  return args;
}
export function getString(args, key, fallback = undefined) {
  const v = args[key];
  if (v === undefined || v === true) return fallback;
  return String(v);
}
export function getBool(args, key, fallback = false) {
  const v = args[key];
  if (v === undefined) return fallback;
  if (v === true) return true;
  const s = String(v).toLowerCase();
  return s === "1" || s === "true" || s === "yes";
}
