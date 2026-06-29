const TZ = ["Asia", "Shanghai"].join("/");

function parseRunDate(runDate) {
  const parts = String(runDate).split("-");
  if (parts.length !== 3 || parts[0].length !== 4 || parts[1].length !== 2 || parts[2].length !== 2) {
    throw new Error("Invalid --run-date: " + runDate + " (expected YYYY-MM-DD)");
  }
  const y = Number(parts[0]); const mo = Number(parts[1]); const d = Number(parts[2]);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) throw new Error("Invalid --run-date: " + runDate);
  return { y, mo, d };
}

function shanghaiMidnightUtc(y, mo, d) {
  const utcGuess = Date.UTC(y, mo - 1, d, 0, 0, 0);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(utcGuess)).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]));
  const shown = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second));
  const offsetMs = shown.getTime() - utcGuess;
  return new Date(utcGuess - offsetMs);
}

function addDaysUtc(date, days) { const d = new Date(date.getTime()); d.setUTCDate(d.getUTCDate() + days); return d; }

function formatIsoInShanghai(date) {
  const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  return fmt.format(date).replace(" ", "T") + "+08:00";
}

function weekdayInShanghai(date) {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" }).format(date);
  const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[wd];
}

export function resolveDailyWindow(args = {}) {
  const runDate = args["run-date"] ?? args.runDate ?? formatIsoInShanghai(new Date()).slice(0, 10);
  const { y, mo, d } = parseRunDate(runDate);
  const end = shanghaiMidnightUtc(y, mo, d);
  const dow = weekdayInShanghai(end);
  if (dow === 0) return { runDate, skip: true, reason: "no_report_day" };
  let start; if (dow === 1) start = addDaysUtc(end, -2); else start = addDaysUtc(end, -1);
  const window = { start: formatIsoInShanghai(start), end: formatIsoInShanghai(end), timezone: TZ };
  const startOverride = args["window-start"] ?? args.windowStart;
  const endOverride = args["window-end"] ?? args.windowEnd;
  if (startOverride) window.start = String(startOverride);
  if (endOverride) window.end = String(endOverride);
  return { runDate, window };
}

export function windowToUnixSeconds(window) {
  return { start: Math.floor(new Date(window.start).getTime() / 1000), end: Math.floor(new Date(window.end).getTime() / 1000) };
}

export function isUnixInDailyWindow(unixSec, window) {
  const { start, end } = windowToUnixSeconds(window);
  const ts = Number(unixSec);
  return Number.isFinite(ts) && ts >= start && ts < end;
}

export function slackTsInWindow(ts, window) {
  const sec = Number(String(ts).split('.')[0]);
  if (!Number.isFinite(sec)) return false;
  return isUnixInDailyWindow(sec, window);
}

export function formatSlackWindowLog(window) {
  const { start, end } = windowToUnixSeconds(window);
  return { isoStart: window.start, isoEnd: window.end, oldest: start, latest: end };
}
