// Nerith backtest: how much an LP loses to weekend arbitrage with a flat fee,
// versus a fee sized to the gap between the pool and the Nerith anchor.
//
// Data (all real, fetched live):
//   spot  : Yahoo Finance 1h candles (regular session) for TSLA, NVDA, SPY
//   anchor: Hyperliquid HIP-3 perps (xyz:TSLA, xyz:NVDA, xyz:SP500) 1h candles,
//           basis-adjusted to spot at the Friday close.
//
// Model:
//   Pool = constant product, $1,000,000 at the Friday close, 50/50.
//   Every closed hour an arbitrageur who watches the perps trades the pool to
//   the perps price if it pays after the fee. At the Monday open a final arb
//   trades the pool to the real opening print.
//   Nerith anchor = the perps price one hour earlier (one report per hour, then
//   a 15 minute dispute window), so the anchor is always stale by about an hour.
//   Nerith fee   = base, plus LAMBDA x gap when the trade moves the pool toward
//                the anchor. gap = |pool price - anchor| / pool price.
//   LP loss     = HODL value at the Monday open minus pool value at the Monday open.
//
// Run: node engine/backtest.mjs  ->  data/backtest.json

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "backtest.json");
const BASE = 0.003;   // 0.30% flat fee, the common AMM default
const LAMBDA = 0.75;  // share of the gap charged to trades that close it
const TVL = 1_000_000;
const Z = 1.0;        // closed-market band = Z x sigma(1h) x sqrt(hours since anchor), sigma from trailing 24h of perps
const PAIRS = [
  { sym: "TSLA", perp: "xyz:TSLA" },
  { sym: "NVDA", perp: "xyz:NVDA" },
  { sym: "SPY", perp: "xyz:SP500" },
];

async function hl(body) {
  const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error("hyperliquid " + r.status);
  return r.json();
}
async function yahoo(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1h&range=6mo`, { headers: { "user-agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("yahoo " + r.status);
  const j = await r.json();
  const res = j.chart.result[0], q = res.indicators.quote[0];
  return res.timestamp.map((t, i) => ({ t: t * 1000, o: q.open[i], c: q.close[i] })).filter((x) => x.o != null && x.c != null);
}

// group hourly spot candles into sessions (New York trading days)
function sessions(rows) {
  const day = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const m = new Map();
  for (const r of rows) { const d = day(r.t); if (!m.has(d)) m.set(d, []); m.get(d).push(r); }
  return [...m.entries()].map(([d, rs]) => ({ d, openT: rs[0].t, open: rs[0].o, closeT: rs.at(-1).t + 30 * 60e3, close: rs.at(-1).c }));
}

// constant-product pool, fee taken on the input side and left in the pool
const price = (p) => p.y / p.x;
function sellStock(p, dx, f) { const dy = (p.y * dx * (1 - f)) / (p.x + dx * (1 - f)); return { x: p.x + dx, y: p.y - dy, dy }; }
function buyStock(p, dy, f) { const dx = (p.x * dy * (1 - f)) / (p.y + dy * (1 - f)); return { x: p.x - dx, y: p.y + dy, dx }; }

// optimal arbitrage against a known true price T, closed form for x*y=k with input fee
function arb(p, T, f) {
  const k = p.x * p.y, P = price(p);
  if (P * (1 - f) > T) {
    // pool overprices the stock: sell stock until marginal out-price equals T
    const xNew = Math.sqrt(k / (T / (1 - f)));      // reserves where pool price = T/(1-f)
    const dx = (xNew - p.x) / (1 - f) * 1;            // input incl. fee share
    if (dx <= 0) return { p, profit: 0, fee: 0 };
    const n = sellStock(p, dx, f);
    return { p: { x: n.x, y: n.y }, profit: n.dy - dx * T, fee: dx * f * T };
  }
  if (P / (1 - f) < T) {
    const yNew = Math.sqrt(k * (T * (1 - f)));
    const dy = (yNew - p.y) / (1 - f);
    if (dy <= 0) return { p, profit: 0, fee: 0 };
    const n = buyStock(p, dy, f);
    return { p: { x: n.x, y: n.y }, profit: n.dx * T - dy, fee: dy * f };
  }
  return { p, profit: 0, fee: 0 };
}

// fee charged by a Nerith pool for a trade toward T, given the current anchor A
function nerithFee(p, A, T, band) {
  const P = price(p), gap = Math.abs(P - A) / P;
  const towardAnchor = (T < P && A < P) || (T > P && A > P);
  return Math.min(BASE + band + (towardAnchor ? LAMBDA * gap : 0), 0.5);
}
// hourly volatility from the 24 perps closes before index i
function sigma(rows, i) {
  const xs = rows.slice(Math.max(0, i - 24), i + 1).map((r) => r.c);
  const rets = xs.slice(1).map((v, k) => Math.log(v / xs[k]));
  if (rets.length < 4) return 0.004;
  const m = rets.reduce((a, b) => a + b, 0) / rets.length;
  return Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1));
}

function run(path, P0, Popen, mode) {
  let p = { x: TVL / 2 / P0, y: TVL / 2 };
  let arbProfit = 0, fees = 0, trades = 0, feeSum = 0;
  for (let i = 0; i < path.length; i++) {
    const T = path[i].px, A = i ? path[i - 1].px : P0;
    const f = mode === "flat" ? BASE : nerithFee(p, A, T, Z * path[i].sig);
    feeSum += f;
    const r = arb(p, T, f);
    if (r.profit > 0) { p = r.p; arbProfit += r.profit; fees += r.fee; trades++; }
  }
  // Monday open: the anchor is the last weekend perps price, the arb knows the print
  const A = path.length ? path.at(-1).px : P0;
  const f = mode === "flat" ? BASE : nerithFee(p, A, Popen, Z * (path.at(-1)?.sig ?? 0));
  const r = arb(p, Popen, f);
  if (r.profit > 0) { p = r.p; arbProfit += r.profit; fees += r.fee; trades++; }
  const hodl = (TVL / 2 / P0) * Popen + TVL / 2;
  const lp = p.x * Popen + p.y;
  return { lpLoss: hodl - lp, arbProfit, fees, trades, avgFee: feeSum / (path.length || 1) };
}

const out = { generated: new Date().toISOString(), params: { base: BASE, lambda: LAMBDA, tvl: TVL, anchorLagHours: 1, z: Z }, sources: { spot: "Yahoo Finance 1h", anchor: "Hyperliquid HIP-3 perps 1h (xyz dex)" }, pairs: {} };

const now = Date.now();
for (const { sym, perp } of PAIRS) {
  const spot = sessions(await yahoo(sym));
  const candles = await hl({ type: "candleSnapshot", req: { coin: perp, interval: "1h", startTime: now - 200 * 86400e3, endTime: now } });
  const perpRows = candles.map((c) => ({ t: c.t, c: +c.c }));
  const firstPerp = perpRows[0].t;
  const weekends = [];
  for (let i = 1; i < spot.length; i++) {
    const a = spot[i - 1], b = spot[i];
    if (b.openT - a.closeT < 40 * 3600e3) continue; // only gaps longer than an overnight
    if (a.closeT < firstPerp + 3600e3) continue;
    // basis: perps close in the hour that contains the Friday close
    const atClose = perpRows.filter((r) => r.t <= a.closeT - 1).at(-1);
    if (!atClose) continue;
    const basis = a.close / atClose.c;
    const path = perpRows.filter((r) => r.t >= a.closeT && r.t + 3600e3 <= b.openT).map((r) => ({ t: r.t + 3600e3, px: r.c * basis, sig: sigma(perpRows, perpRows.indexOf(r)) }));
    if (path.length < 20) continue;
    const flat = run(path, a.close, b.open, "flat");
    const nerith = run(path, a.close, b.open, "nerith");
    const anchorLast = path.at(-1).px;
    weekends.push({
      from: a.d, to: b.d, hours: Math.round((b.openT - a.closeT) / 3600e3),
      fridayClose: +a.close.toFixed(4), mondayOpen: +b.open.toFixed(4), anchorAtOpen: +anchorLast.toFixed(4),
      gapPct: +((b.open / a.close - 1) * 100).toFixed(3),
      staleErrPct: +(Math.abs(a.close - b.open) / b.open * 100).toFixed(3),
      anchorErrPct: +(Math.abs(anchorLast - b.open) / b.open * 100).toFixed(3),
      path: path.map((x) => +x.px.toFixed(3)),
      flat: { lpLoss: +flat.lpLoss.toFixed(2), fees: +flat.fees.toFixed(2), trades: flat.trades },
      nerith: { lpLoss: +nerith.lpLoss.toFixed(2), fees: +nerith.fees.toFixed(2), trades: nerith.trades, avgFeePct: +(nerith.avgFee * 100).toFixed(3) },
    });
  }
  const sum = (k, m) => weekends.reduce((s, w) => s + w[m][k], 0);
  const avg = (k) => weekends.reduce((s, w) => s + w[k], 0) / (weekends.length || 1);
  out.pairs[sym] = {
    perp, weekends,
    total: {
      weekends: weekends.length,
      flatLoss: +sum("lpLoss", "flat").toFixed(2),
      nerithLoss: +sum("lpLoss", "nerith").toFixed(2),
      savedPct: +((1 - sum("lpLoss", "nerith") / sum("lpLoss", "flat")) * 100).toFixed(1),
      avgStaleErrPct: +avg("staleErrPct").toFixed(3),
      avgAnchorErrPct: +avg("anchorErrPct").toFixed(3),
      avgNerithFeePct: +(weekends.reduce((s, w) => s + w.nerith.avgFeePct, 0) / (weekends.length || 1)).toFixed(3),
    },
  };
  const t = out.pairs[sym].total;
  console.log(`${sym}: ${t.weekends} weekends | flat LP loss $${t.flatLoss} | nerith $${t.nerithLoss} | saved ${t.savedPct}% | Friday-close err ${t.avgStaleErrPct}% vs anchor err ${t.avgAnchorErrPct}% | avg weekend fee ${t.avgNerithFeePct}%`);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log("wrote", OUT);
