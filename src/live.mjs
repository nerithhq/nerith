// Live market view: the NYSE clock, the overnight price from Hyperliquid HIP-3 perps
// (basis-adjusted to the last regular close), and the fee a Nerith pool would charge now.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SESSIONS = JSON.parse(readFileSync(join(ROOT, "data", "sessions.json"), "utf8"));
export const MARKETS = [
  { sym: "TSLA", perp: "xyz:TSLA", name: "Tesla", token: "0x322F0929c4625eD5bAd873c95208D54E1c003b2d" },
  { sym: "NVDA", perp: "xyz:NVDA", name: "NVIDIA", token: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC" },
  { sym: "SPY", perp: "xyz:SP500", name: "S&P 500 ETF", token: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C" },
];
// same parameters as the backtest and the deployed pool
export const FEE = { baseBps: 30, lambdaBps: 7500, z: 1.0, staleBps: 300, maxFeeBps: 5000, maxAgeH: 3 };

export function clockAt(tSec) {
  let lo = 0, hi = SESSIONS.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (SESSIONS[m].close > tSec) hi = m; else lo = m + 1; }
  const s = SESSIONS[lo], prev = SESSIONS[lo - 1];
  if (!s) return { state: "UNKNOWN" };
  if (s.open <= tSec) return { state: "OPEN", day: s.day, open: s.open, close: s.close, lastClose: prev?.close ?? null, nextOpen: s.open };
  const st = s.open - prev.close < 86400 ? "OVERNIGHT" : "WEEKEND";
  return { state: st, lastClose: prev.close, lastDay: prev.day, nextOpen: s.open, nextDay: s.day, hoursClosed: (tSec - prev.close) / 3600, hoursToOpen: (s.open - tSec) / 3600 };
}

async function hl(body) {
  const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("hyperliquid " + r.status);
  return r.json();
}
// regular-session hourly candles; the last one before a close carries that day's closing price.
// (Yahoo's daily row stays null for a while after the close, so it is not used.)
async function yahooHourly(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1h&range=10d`, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("yahoo " + r.status);
  const res = (await r.json()).chart.result[0];
  const q = res.indicators.quote[0];
  return res.timestamp.map((t, i) => ({ t, c: q.close[i] })).filter((x) => x.c != null);
}

function sigmaHourly(closes) {
  const r = closes.slice(1).map((v, i) => Math.log(v / closes[i]));
  if (r.length < 4) return 0.004;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
}

let cache = { t: 0, v: null };
export async function live() {
  if (Date.now() - cache.t < 15000 && cache.v) return cache.v;
  const now = Math.floor(Date.now() / 1000);
  const clock = clockAt(now);
  let mids;
  try { mids = await hl({ type: "allMids", dex: "xyz" }); }
  catch (e) {
    // upstream hiccup: keep serving the last good prices, marked stale, and the clock
    if (cache.v) return { ...cache.v, now, clock, stale: true };
    return { now, clock, markets: MARKETS.map((m) => ({ ...m, error: "price source unreachable" })), fee: FEE, stale: true };
  }
  const markets = [];
  for (const m of MARKETS) {
    try {
      const mid = +mids[m.perp];
      const hourly = await yahooHourly(m.sym);
      // last regular close at or before the clock's last close
      const lastCloseT = clock.lastClose;
      // the last regular-session candle that starts within the final hour before the close
      const closeRow = hourly.filter((d) => d.t <= lastCloseT && d.t >= lastCloseT - 3600).at(-1);
      if (!closeRow) throw new Error("no closing print yet for the last session");
      const candles = await hl({ type: "candleSnapshot", req: { coin: m.perp, interval: "1h", startTime: (lastCloseT - 30 * 3600) * 1000, endTime: Date.now() } });
      const atClose = candles.filter((c) => c.t / 1000 <= lastCloseT - 1).at(-1);
      const basis = closeRow && atClose ? closeRow.c / +atClose.c : 1;
      const anchor = mid * basis;
      const sig = sigmaHourly(candles.slice(-25).map((c) => +c.c));
      const gap = closeRow ? anchor / closeRow.c - 1 : 0;
      // while closed: the fee a trade pays to close the gap in a pool still priced at the last close.
      // in session the pool tracks the live market, so the fee is the base.
      const band = clock.state === "OPEN" ? 0 : FEE.z * sig;
      const feeBps = clock.state === "OPEN" ? FEE.baseBps : Math.min(FEE.maxFeeBps, FEE.baseBps + Math.abs(gap) * 1e4 * FEE.lambdaBps / 1e4 + band * 1e4);
      const path = candles.filter((c) => c.t / 1000 >= lastCloseT - 3600).map((c) => ({ t: c.t / 1000 + 3600, px: +c.c * basis }));
      markets.push({ ...m, mid, basis, anchor, lastClose: closeRow?.c ?? null, gapPct: gap * 100, sigmaPct: sig * 100, bandBps: band * 1e4, feeBps, flatFeeBps: FEE.baseBps, path });
    } catch (e) {
      const prev = cache.v?.markets.find((x) => x.sym === m.sym && !x.error);
      markets.push(prev ? { ...prev, stale: true } : { ...m, error: String(e.message || e) });
    }
  }
  cache = { t: Date.now(), v: { now, clock, markets, fee: FEE, sources: { anchor: "Hyperliquid HIP-3 perps (xyz), basis-adjusted at the last close", close: "Yahoo Finance, last regular-session candle" } } };
  return cache.v;
}
