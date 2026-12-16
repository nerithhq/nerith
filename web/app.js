(() => {
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  let paused = false;

  /* nav shadow */
  const nav = $("#nav");
  addEventListener("scroll", () => nav.classList.toggle("sh", scrollY > 10), { passive: true });

  /* rotating word */
  const words = ["moving", "trading", "drifting"];
  const rot = $("#rot");
  let wi = 0;
  if (!RM) setInterval(() => {
    if (paused || document.hidden) return;
    rot.classList.add("out");
    setTimeout(() => { wi = (wi + 1) % words.length; rot.textContent = words[wi]; rot.classList.remove("out"); }, 350);
  }, 2600);

  /* hero bust: halftone dots that scatter under the cursor */
  const cv = $("#bust"), ctx = cv.getContext("2d");
  const INK = "#F4DAD0";
  let P = [], W = 0, H = 0, dpr = 1, step = 5, sprites = [], mouse = { x: -1e4, y: -1e4, on: false }, running = false;
  const img = new Image();
  img.src = "img/bust.png";

  function makeSprites() {
    sprites = [];
    for (let i = 0; i <= 12; i++) {
      const r = (i / 12) * step * 0.62 * dpr, s = Math.ceil(r * 2 + 2), c = document.createElement("canvas");
      c.width = c.height = s;
      const g = c.getContext("2d");
      g.fillStyle = INK; g.beginPath(); g.arc(s / 2, s / 2, Math.max(r, 0.01), 0, 7); g.fill();
      sprites.push(c);
    }
  }

  function build() {
    const rect = cv.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = rect.width; H = rect.height;
    if (!W || !H || !img.complete) return;
    cv.width = W * dpr; cv.height = H * dpr;
    step = W < 500 ? 3.4 : 4.2;
    makeSprites();
    // fit: bust bottom touches the bottom edge, slightly larger than the box like the reference crop
    const scale = (H * 1.12) / img.height;
    const iw = img.width * scale, ih = img.height * scale;
    const ox = (W - iw) / 2 + W * 0.03, oy = H - ih * 0.88;
    const off = document.createElement("canvas");
    off.width = Math.ceil(W); off.height = Math.ceil(H);
    const o = off.getContext("2d");
    o.drawImage(img, ox, oy, iw, ih);
    const data = o.getImageData(0, 0, off.width, off.height).data;
    const old = P;
    P = [];
    let row = 0;
    for (let y = step / 2; y < H; y += step * 0.87, row++) {
      for (let x = (row % 2 ? step : step / 2); x < W; x += step) {
        const i = ((y | 0) * off.width + (x | 0)) * 4;
        let l = data[i] / 255;
        if (l < 0.09) continue;
        l = Math.pow(clamp((l - 0.1) / 0.85), 2.1);
        const s = Math.round(Math.sqrt(l) * 12);
        if (s < 2) continue;
        const intro = !RM && !old.length;
        P.push({ hx: x, hy: y, x: intro ? x + (Math.random() - 0.5) * W * 0.9 : x, y: intro ? y + (Math.random() - 0.5) * H * 0.9 : y, vx: 0, vy: 0, s });
      }
    }
    kick();
  }

  function frame() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    const R = Math.min(130, W * 0.2), R2 = R * R;
    let moving = 0;
    for (const p of P) {
      if (!paused && !RM) {
        if (mouse.on) {
          const dx = p.x - mouse.x, dy = p.y - mouse.y, d2 = dx * dx + dy * dy;
          if (d2 < R2) {
            const d = Math.sqrt(d2) || 1, f = (1 - d / R) ** 2 * 3.2;
            p.vx += (dx / d) * f + (Math.random() - 0.5) * 1.6;
            p.vy += (dy / d) * f + (Math.random() - 0.5) * 1.6 - f * 0.35;
          }
        }
        p.vx = (p.vx + (p.hx - p.x) * 0.035) * 0.88;
        p.vy = (p.vy + (p.hy - p.y) * 0.035) * 0.88;
        p.x += p.vx; p.y += p.vy;
        if (Math.abs(p.vx) + Math.abs(p.vy) > 0.03 || Math.abs(p.hx - p.x) > 0.3) moving++;
      }
      const sp = sprites[p.s];
      ctx.drawImage(sp, p.x * dpr - sp.width / 2, p.y * dpr - sp.height / 2);
    }
    if (moving || mouse.on) requestAnimationFrame(frame); else running = false;
  }
  function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }

  img.onload = build;
  let rz;
  addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { P = []; build(); }, 150); });
  const setMouse = (e) => { const r = cv.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.on = true; kick(); };
  cv.addEventListener("pointermove", setMouse);
  cv.addEventListener("pointerdown", setMouse);
  cv.addEventListener("pointerleave", () => { mouse.on = false; });

  /* pause */
  const pb = $("#pause");
  pb.addEventListener("click", () => {
    paused = !paused;
    pb.setAttribute("aria-pressed", paused);
    pb.setAttribute("aria-label", paused ? "Play animation" : "Pause animation");
    $(".track").style.animationPlayState = paused ? "paused" : "running";
    if (!paused) kick();
  });

  /* capabilities: pinned, zoom between statues */
  const caps = $("#caps"), panels = $$(".cap"), tabs = $$(".tabs button"), N = panels.length;
  function capsUpdate() {
    const top = caps.offsetTop, len = caps.offsetHeight - innerHeight;
    const p = clamp((scrollY - top) / len);
    const f = p * N;
    panels.forEach((el, i) => {
      const d = f - i; // 0..1 while this panel is current
      const last = i === N - 1, first = i === 0;
      let op = 0;
      if (d > -0.08 && (d < 1 || last)) {
        const fin = first ? 1 : clamp((d + 0.08) / 0.16);
        const fout = last ? 1 : 1 - clamp((d - 0.86) / 0.14);
        op = Math.min(fin, fout);
      }
      el.style.opacity = op;
      el.classList.toggle("vis", op > 0.01);
      if (op <= 0.01) return;
      const im = el.querySelector("img"), cp = el.querySelector(".cap-copy");
      // leaving: zoom deep into the statue; arriving: settle from slightly large
      const zin = first || RM ? 1 : 1 + 0.18 * (1 - clamp((d + 0.08) / 0.2));
      const zout = last || RM ? 1 : 1 + 2.4 * clamp((d - 0.7) / 0.3) ** 2;
      im.style.transform = `scale(${zin * zout})`;
      cp.style.opacity = last ? clamp((d + 0.08) / 0.16) : clamp(1 - (d - 0.56) / 0.13) * clamp((d + 0.08) / 0.16 + (first ? 1 : 0));
      cp.style.transform = RM ? "" : `translateY(${(1 - clamp((d + 0.08) / 0.2)) * 14}px)`;
    });
    tabs.forEach((t, i) => {
      const fill = clamp(f - (i + 1));
      t.querySelector("b").style.transform = `scaleX(${fill})`;
      t.classList.toggle("on", f >= i + 1 && (f < i + 2 || i === N - 2));
    });
  }
  tabs.forEach((t) => t.addEventListener("click", () => {
    const i = +t.dataset.go, len = caps.offsetHeight - innerHeight;
    scrollTo({ top: caps.offsetTop + ((i + 0.3) / N) * len, behavior: RM ? "auto" : "smooth" });
  }));

  /* market states: circle reveal + a real weekend drawn as a tide chart */
  const tw = $("#states"), pane = $("#tiersPane");
  function tiersUpdate() {
    const q = clamp((scrollY - tw.offsetTop + innerHeight * 0.15) / (innerHeight * 0.85));
    pane.style.clipPath = q >= 1 ? "none" : `circle(${(RM ? (q > 0 ? 1 : 0) : q) * 120}% at 50% 55%)`;
  }

  const svg = $("#drawing");
  let W8 = null, state = 0, stale = false;
  const f2 = (v) => v.toFixed(2);
  function sigmaOf(xs) {
    const r = xs.slice(1).map((v, i) => Math.log(v / xs[i]));
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, r.length - 1));
  }
  function draw() {
    if (!W8) { svg.innerHTML = ""; return; }
    const full = W8.path, P0 = W8.fridayClose;
    // open: the pool tracks the session, drawn flat around the price; overnight: first 17h; weekend: all of it
    const n = state === 0 ? 6 : state === 1 ? 17 : full.length;
    const path = state === 0 ? Array.from({ length: n }, (_, i) => P0 * (1 + 0.0009 * Math.sin(i * 1.3))) : full.slice(0, n);
    const sig = state === 0 ? 0 : sigmaOf(full.slice(0, Math.max(n, 6)));
    const end = state === 2 ? W8.mondayOpen : path[path.length - 1];
    const band = (h) => (state === 0 ? 0.0012 : sig * Math.sqrt(Math.max(1, h)));
    const hi = [], lo = [];
    path.forEach((p, i) => { const b = stale && i > n * 0.55 ? 0.03 : band(i + 1); hi.push(p * (1 + b)); lo.push(p * (1 - b)); });
    const all = [...hi, ...lo, P0, end];
    const ymin = Math.min(...all), ymax = Math.max(...all), pad = (ymax - ymin) * 0.12 || 1;
    const X = (i) => 70 + (i / Math.max(1, n)) * 380;
    const Y = (v) => 430 - ((v - (ymin - pad)) / (ymax - ymin + 2 * pad)) * 330;
    let s = "";
    for (let k = 0; k <= 10; k++) { const y = 100 + k * 33; s += `<line class="guide" x1="56" y1="${y}" x2="${k % 5 ? 64 : 70}" y2="${y}"/>`; }
    s += `<line class="guide" x1="60" y1="96" x2="60" y2="434"/><line class="guide" x1="60" y1="434" x2="470" y2="434"/>`;
    const every = state === 2 ? 12 : state === 1 ? 4 : 1;
    for (let i = 0; i <= n; i += every) s += `<line class="guide" x1="${X(i)}" y1="434" x2="${X(i)}" y2="440"/><text x="${X(i)}" y="454" class="lbl" text-anchor="middle">${i}h</text>`;
    let d = `M${X(1)} ${Y(hi[0])}`;
    hi.forEach((v, i) => { d += `L${X(i + 1)} ${Y(v)}`; });
    for (let i = lo.length - 1; i >= 0; i--) d += `L${X(i + 1)} ${Y(lo[i])}`;
    s += `<path class="band ${stale ? "hatch" : ""}" d="${d}Z"/>`;
    s += `<line class="stale" x1="${X(0)}" y1="${Y(P0)}" x2="${X(n)}" y2="${Y(P0)}"/><text class="lbl" x="${X(n) + 4}" y="${Y(P0) + 4}">${state === 0 ? "pool" : "Fri close"}</text>`;
    s += `<polyline class="anchor" points="${[P0, ...path].map((v, i) => `${X(i)},${Y(v)}`).join(" ")}"/>`;
    path.forEach((v, i) => { if ((i + 1) % (state === 2 ? 6 : 2) === 0) s += `<circle class="tick" cx="${X(i + 1)}" cy="${Y(v)}" r="2.6"/>`; });
    if (state === 2) s += `<circle class="open" cx="${X(n)}" cy="${Y(end)}" r="6"/><text class="lbl b" x="${X(n) - 8}" y="${Y(end) + (end < P0 ? 22 : -12)}" text-anchor="end">Mon open ${f2(end)}</text>`;
    const gap = Math.abs(end - P0) / P0;
    const fee = state === 0 ? 0.003 : stale ? 0.003 + 0.75 * gap + 0.03 : 0.003 + 0.75 * gap + sig;
    s += `<text class="big" x="70" y="76">${(fee * 100).toFixed(2)}%</text><text class="lbl" x="70" y="92">${state === 0 ? "fee in session" : "fee to close the gap now"} · gap ${(gap * 100).toFixed(2)}%</text>`;
    svg.innerHTML = `<g class="g-in">${s}</g>`;
  }
  function pick(i) {
    state = i;
    const cur = svg.querySelector(".g-in");
    if (cur && !RM) { cur.style.opacity = 0; setTimeout(draw, 200); } else draw();
  }
  $$(".acc .row[data-t]").forEach((r) => r.addEventListener("click", () => {
    $$(".acc .row[data-t]").forEach((x) => { x.classList.remove("on"); x.setAttribute("aria-checked", "false"); });
    r.classList.add("on"); r.setAttribute("aria-checked", "true");
    pick(+r.dataset.t);
  }));
  $("#stale").addEventListener("change", (e) => { stale = e.target.checked; pick(state); });

  /* backtest numbers, straight from data/backtest.json */
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    const to = +e.target.dataset.to, dp = +e.target.dataset.dp, t0 = performance.now();
    const tick = (t) => { const k = clamp((t - t0) / 900); e.target.textContent = (to * (1 - (1 - k) ** 3)).toFixed(dp); if (k < 1) requestAnimationFrame(tick); };
    RM ? (e.target.textContent = to.toFixed(dp)) : requestAnimationFrame(tick);
  }), { threshold: 0.6 });

  fetch("/api/backtest").then((r) => r.json()).then((bt) => {
    const t = bt.pairs.TSLA.total, sp = bt.pairs.SPY.total;
    W8 = bt.pairs.TSLA.weekends.reduce((a, w) => (Math.abs(w.gapPct) > Math.abs(a.gapPct) ? w : a));
    $("#wk-date").textContent = `${W8.from} to ${W8.to} (${W8.gapPct > 0 ? "+" : ""}${W8.gapPct.toFixed(1)}%)`;
    $("#hs-saved").textContent = Math.round(t.savedPct) + "%";
    $("#hs-err").textContent = t.avgAnchorErrPct.toFixed(2) + "%";
    $("#n-weekends").textContent = t.weekends;
    const vals = { tslaSaved: t.savedPct, spySaved: sp.savedPct, closer: t.avgStaleErrPct / t.avgAnchorErrPct, fee: t.avgNerithFeePct };
    $$(".bign [data-k]").forEach((el) => {
      el.dataset.to = vals[el.dataset.k];
      el.dataset.dp = el.dataset.k === "fee" || el.dataset.k === "closer" ? 1 : 0;
      io.observe(el);
    });
    draw();
  }).catch(() => {});

  /* live tape: anchors from /api/live */
  function tape() {
    fetch("/api/live").then((r) => r.json()).then((v) => {
      const items = [`NYSE ${v.clock.state.toLowerCase()}`];
      v.markets.filter((m) => !m.error).forEach((m) => items.push(`${m.sym} anchor ${m.anchor.toFixed(2)}`, `${m.sym} ${m.gapPct >= 0 ? "+" : ""}${m.gapPct.toFixed(2)}% vs close`, `${m.sym} fee ${(m.feeBps / 100).toFixed(2)}%`));
      const html = items.map((x) => `<span>${x}</span>`).join("");
      $("#tape").innerHTML = html + html;
    }).catch(() => {});
  }
  tape();
  setInterval(() => { if (!document.hidden) tape(); }, 60000);

  /* reveal */
  const rv = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); rv.unobserve(e.target); } }), { threshold: 0.2 });
  $$(".why .eyebrow,.why-text,.nums .eyebrow,.nums .h-mid,.bign,.nums .note,.next-copy > *,.next-art").forEach((el) => { el.classList.add("rv"); rv.observe(el); });

  const onScroll = () => { capsUpdate(); tiersUpdate(); };
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
  onScroll();
})();

// ---------- demo films: one per part of the engine; plays only while on screen, never for reduced motion ----------
(() => {
  const vid = document.getElementById("demoVid"); if (!vid) return;
  const cap = document.getElementById("demoCap"), play = document.getElementById("demoPlay");
  const CAPS = {
    clock: "The NYSE calendar on chain: open, overnight and weekend, each with its own fee.",
    anchor: "A real weekend. TSLA held near Friday's close on the perps, then fell hours before Monday's open; the anchor followed it.",
    report: "A reporter locks stock and USDG at the price they post. Fifteen minutes later, unchallenged, it is the anchor.",
    challenge: "A wrong report can be traded against at a loss to its reporter, then replaced by a bundle 1.5× larger.",
    fee: "While the exchange is shut the band widens every hour, and the trade that closes a known gap pays 75% of it.",
    desk: "The desk at nerith.xyz/app: live anchors, every report, every swap, read from Robinhood Chain.",
  };
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let seen = false;
  const go = () => { if (still) { play.hidden = false; return; } vid.play().catch(() => { play.hidden = false; }); };
  play.addEventListener("click", () => { play.hidden = true; vid.controls = still; vid.play().catch(() => {}); });
  document.querySelectorAll(".demo-tabs button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".demo-tabs button").forEach((x) => x.setAttribute("aria-selected", x === b ? "true" : "false"));
    const v = b.dataset.v; vid.classList.add("swap");
    vid.poster = `video/${v}.jpg`; vid.src = `video/${v}.mp4`; cap.textContent = CAPS[v];
    vid.addEventListener("loadeddata", () => vid.classList.remove("swap"), { once: true });
    vid.load(); if (seen) go();
  }));
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) { if (vid.preload === "none") { vid.preload = "auto"; vid.load(); } go(); } else vid.pause(); }, { threshold: .35 }).observe(vid);
})();
