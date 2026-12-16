// NYSE regular sessions 2026-2027 as unix seconds, for MarketClock.addSessions.
// Holidays and early closes follow NYSE's published rules (holiday on a Saturday -> Friday off,
// Sunday -> Monday off; 13:00 close the day after Thanksgiving and on Dec 24 when it is a weekday).
// 2027 dates are derived from those rules: check them against nyse.com before appending on mainnet.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
const EARLY = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

// unix seconds for a New York wall-clock time
function ny(date, hh, mm) {
  const guess = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), hh, mm);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const g = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const shown = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour % 24, +g.minute);
  return (guess + (guess - shown)) / 1000;
}

const from = process.argv[2] || "2026-06-01", to = process.argv[3] || "2027-12-31";
const out = [];
for (let d = new Date(from + "T12:00:00Z"); d <= new Date(to + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
  const iso = d.toISOString().slice(0, 10), wd = d.getUTCDay();
  if (wd === 0 || wd === 6 || HOLIDAYS.has(iso)) continue;
  out.push({ day: iso, open: ny(iso, 9, 30), close: EARLY.has(iso) ? ny(iso, 13, 0) : ny(iso, 16, 0) });
}
const file = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "sessions.json");
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(out));
console.log(out.length, "sessions", out[0].day, "->", out.at(-1).day, "->", file);
