(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const fmt = (v, d = 2) => Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (v, d = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;
  const ny = (t) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " NY";
  const dur = (s) => { s = Math.max(0, Math.floor(s)); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`; };
  // countdowns tick by the second; durations elsewhere stay coarse
  const cdDur = (s) => { s = Math.max(0, Math.floor(s)); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m ${x}s` : `${m}m ${x}s`; };
  const usd = (v) => (v < 0 ? "−$" : "$") + fmt(Math.abs(v));
  const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
  let LIVE = null;

  // ---------- clock ----------
  function clock() {
    if (!LIVE) return;
    const c = LIVE.clock, now = Date.now() / 1000;
    const names = { OPEN: "Open", OVERNIGHT: "Overnight", WEEKEND: "Weekend" };
    $("#state").innerHTML = `${names[c.state] || c.state}<b class="dot">.</b>`;
    if (c.state === "OPEN") {
      $("#since").textContent = "The exchange is trading. Pools pay the base fee, plus the gap term if they drift from the anchor.";
      $("#cd-label").textContent = "Closes in";
      $("#cd").textContent = cdDur(c.close - now);
      $("#nextOpen").textContent = ny(c.close);
      $("#nextLabel").textContent = "Closes at";
    } else {
      $("#since").textContent = `Shut for ${dur(now - c.lastClose)}. Every hour without a print widens the band, and the anchor keeps following the perps.`;
      $("#cd-label").textContent = "Opens in";
      $("#cd").textContent = cdDur(c.nextOpen - now);
      $("#nextOpen").textContent = ny(c.nextOpen);
      $("#nextLabel").textContent = "Next open";
    }
    $("#lastClose").textContent = c.lastClose ? ny(c.lastClose) : "–";
  }

  // ---------- markets ----------
  function spark(m) {
    const pts = m.path || [];
    if (pts.length < 2 || !m.lastClose) return "";
    const xs = pts.map((p) => p.px), all = [...xs, m.lastClose];
    const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.15 || 1;
    const X = (i) => (i / (pts.length - 1)) * 300, Y = (v) => 60 - ((v - lo + pad) / (hi - lo + 2 * pad)) * 56;
    return `<svg class="spark" viewBox="0 0 300 64" preserveAspectRatio="none" aria-hidden="true">
      <line class="c" x1="0" x2="300" y1="${Y(m.lastClose)}" y2="${Y(m.lastClose)}"/>
      <polyline class="l" points="${xs.map((v, i) => `${X(i)},${Y(v)}`).join(" ")}"/></svg>`;
  }
  function markets() {
    $("#upd").textContent = new Date(LIVE.now * 1000).toLocaleTimeString();
    $("#mk").innerHTML = LIVE.markets.map((m) => m.error ? `<div class="card"><h3>${esc(m.sym)}</h3><p class="empty">No price right now: ${esc(m.error)}</p></div>` : `
      <article class="card">
        <h3>${esc(m.sym)} <span>${esc(m.name)}</span></h3>
        <div class="px">${fmt(m.anchor)}<small>anchor</small></div>
        <div class="gap">${pct(m.gapPct)} vs last close ${fmt(m.lastClose)}</div>
        ${spark(m)}
        <div class="fees">
          <div>Flat pool fee<b>${(m.flatFeeBps / 100).toFixed(2)}%</b></div>
          <div class="k">Nerith fee to close the gap<b>${(m.feeBps / 100).toFixed(2)}%</b></div>
        </div>
        <p class="meta">${esc(m.perp)} ${fmt(m.mid, m.mid > 1000 ? 1 : 2)} × basis ${m.basis.toFixed(4)} · σ ${m.sigmaPct.toFixed(2)}%/h · token ${short(m.token)}</p>
      </article>`).join("");
  }

  async function loadLive() {
    try { LIVE = await (await fetch("/api/live")).json(); clock(); markets(); } catch { $("#mk").innerHTML = `<p class="empty">Live prices are unavailable. Retrying in a minute.</p>`; }
  }

  // ---------- chain ----------
  async function loadChain() {
    let c;
    try { c = await (await fetch("/api/chain")).json(); } catch { c = { deployed: false }; }
    if (!c.deployed) {
      $("#chainNote").textContent = "No deployment found yet.";
      $("#chainBody").innerHTML = `<p class="empty">${c.error ? "The chain did not answer: " + esc(c.error) : "Contracts are not deployed on this server yet."}</p>`;
      return;
    }
    const link = (a) => c.explorer ? `<a href="${c.explorer}/address/${a}" target="_blank" rel="noopener">${short(a)}</a>` : short(a);
    $("#chainNote").textContent = c.network === "mainnet" ? "Robinhood Chain mainnet, read live." : "Local demo chain (mock TSLA and USDG), read live.";
    const o = c.oracle, p = c.pool, age = c.block.time - o.observedAt;
    const fee = (f) => `${(f.feeBps / 100).toFixed(2)}%<small>gap ${(f.gapBps / 100).toFixed(2)}% · band ${(f.bandBps / 100).toFixed(2)}%${f.stale ? " · stale" : ""}${f.toward ? " · toward anchor" : ""}</small>`;
    $("#chainBody").innerHTML = `
      <div class="ch">
        <dl class="kv"><dt>Anchor</dt><dd>${o.anchor ? fmt(o.anchor) : "–"}<small>${o.observedAt ? "observed " + dur(age) + " ago" : "no settled report yet"}</small></dd></dl>
        <dl class="kv"><dt>Pool price</dt><dd>${fmt(p.price)}<small>${fmt(p.stock, 4)} stock · ${fmt(p.usdg, 2)} USDG</small></dd></dl>
        <dl class="kv"><dt>Fee, selling stock</dt><dd>${fee(p.sellFee)}</dd></dl>
        <dl class="kv"><dt>Fee, buying stock</dt><dd>${fee(p.buyFee)}</dd></dl>
        <dl class="kv"><dt>Hourly σ of anchors</dt><dd>${o.sigmaPct.toFixed(2)}%</dd></dl>
        <dl class="kv"><dt>Reporter rewards</dt><dd>${fmt(o.rewardPool)}<small>USDG, funded by pool fees</small></dd></dl>
        <dl class="kv"><dt>Challenge window</dt><dd>${Math.round(o.window / 60)} min</dd></dl>
        <dl class="kv"><dt>Block</dt><dd>${c.block.number}<small>${new Date(c.block.time * 1000).toLocaleTimeString()}</small></dd></dl>
      </div>
      <div class="addr">${Object.entries(c.addresses).map(([k, a]) => `<div><b>${esc(k)}</b>${link(a)}</div>`).join("")}</div>
      <div class="tw"><table class="rounds"><thead><tr><th>Round</th><th>Price</th><th>Bundle</th><th>Reporter</th><th>Challenges</th><th>Status</th></tr></thead><tbody>
      ${o.rounds.map((r) => `<tr><td>#${r.id}</td><td>${fmt(r.price)}</td><td>${fmt(r.amount, 3)}</td><td>${link(r.reporter)}</td><td>${r.challenges}</td><td>${r.settled ? '<span class="tag">settled</span>' : '<span class="tag live">open to challenge</span>'}</td></tr>`).join("") || '<tr><td colspan="6">No reports yet.</td></tr>'}
      </tbody></table></div>
      <h3 class="sub">Pool activity</h3>
      <div class="tw"><table class="rounds"><thead><tr><th>Event</th><th>Detail</th><th>Fee</th><th>Pool vs anchor</th><th>Wallet</th><th>Transaction</th></tr></thead><tbody>
      ${(c.activity || []).map((x) => `<tr><td>${x.kind === "add" ? "Liquidity added" : x.kind === "remove" ? "Liquidity removed" : x.kind === "buy" ? "Swap: buy stock" : "Swap: sell stock"}</td><td>${x.kind === "add" || x.kind === "remove" ? `${fmt(Math.abs(x.stock), 4)} stock + ${fmt(Math.abs(x.usdg), 2)} USDG` : x.kind === "buy" ? `${fmt(x.amountIn, 2)} USDG → ${fmt(x.amountOut, 5)} stock` : `${fmt(x.amountIn, 5)} stock → ${fmt(x.amountOut, 2)} USDG`}</td><td>${x.feeBps != null ? (x.feeBps / 100).toFixed(2) + "%" + (x.marketOpen ? "" : "<small>market closed</small>") : "–"}</td><td>${x.poolPrice ? `${fmt(x.poolPrice)} / ${fmt(x.anchor)}` : "–"}</td><td>${link(x.who)}</td><td>${c.explorer ? `<a href="${c.explorer}/tx/${x.tx}" target="_blank" rel="noopener">${short(x.tx)}</a>` : short(x.tx)}</td></tr>`).join("") || '<tr><td colspan="6">No liquidity or swaps yet.</td></tr>'}
      </tbody></table></div>`;
  }

  // ---------- backtest ----------
  async function loadBacktest() {
    const bt = await (await fetch("/api/backtest")).json();
    const syms = Object.keys(bt.pairs);
    $("#btTotals").innerHTML = syms.map((s) => {
      const t = bt.pairs[s].total;
      return `<dl class="kv"><dt>${s} · ${t.weekends} weekends</dt><dd>${t.savedPct}% less LP loss<small>$${fmt(t.flatLoss, 0)} flat → $${fmt(t.nerithLoss, 0)} Nerith · anchor ${t.avgAnchorErrPct}% vs Friday ${t.avgStaleErrPct}% off the open</small></dd></dl>`;
    }).join("");
    $("#btTabs").innerHTML = syms.map((s, i) => `<button role="tab" aria-selected="${i === 0}" data-s="${s}">${s}</button>`).join("");
    const table = (s) => {
      const ws = [...bt.pairs[s].weekends].reverse();
      $("#btTable").innerHTML = `<thead><tr><th>Closed</th><th>Hours</th><th>Fri close</th><th>Anchor at open</th><th>Mon open</th><th>Gap</th><th>LP loss, flat</th><th>LP loss, Nerith</th></tr></thead><tbody>${ws.map((w) => `
        <tr><td>${w.from} → ${w.to}</td><td>${w.hours}</td><td>${fmt(w.fridayClose)}</td><td>${fmt(w.anchorAtOpen)}</td><td>${fmt(w.mondayOpen)}</td>
        <td class="${w.gapPct >= 0 ? "up" : "dn"}">${pct(w.gapPct)}</td><td>${usd(w.flat.lpLoss)}</td><td class="s">${usd(w.nerith.lpLoss)}</td></tr>`).join("")}</tbody>`;
    };
    $("#btTabs").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      $("#btTabs").querySelectorAll("button").forEach((x) => x.setAttribute("aria-selected", x === b));
      table(b.dataset.s);
    });
    table(syms[0]);
  }

  loadLive(); loadChain(); loadBacktest();
  setInterval(clock, 1000);
  setInterval(() => { if (!document.hidden) { loadLive(); loadChain(); } }, 30000);
})();
