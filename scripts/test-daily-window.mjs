import { resolveDailyWindow } from "./lib/daily-window.mjs";
function assert(c,m){if(!c)throw new Error(m);}
const wed=resolveDailyWindow({"run-date":"2026-06-11"});
assert(!wed.skip);
assert(wed.window.start.startsWith("2026-06-10"));
assert(wed.window.end.startsWith("2026-06-11"));
const mon=resolveDailyWindow({"run-date":"2026-06-08"});
assert(mon.window.start.startsWith("2026-06-06"));
assert(mon.window.end.startsWith("2026-06-08"));
const sun=resolveDailyWindow({"run-date":"2026-06-14"});
assert(sun.skip&&sun.reason==="no_report_day");
console.log("test:daily-window ok");
