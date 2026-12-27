(function () {
  "use strict";
  const $ = id => document.getElementById(id), DAYS = 17, CB = "https://api.exchange.coinbase.com/products/BTC-USD/", HL = "https://api.hyperliquid.xyz/info";
  const NAME = { prev_day: "Yesterday's high/low breakout", vwap: "VWAP pullback" };
  const ABOUT = { prev_day: "The price closed beyond yesterday's high or low, in the direction of the 1 hour trend.", vwap: "In a 1 hour trend, the price came back to the average price of the day and turned away from it again." };
  const MARKETS = {
    BTC: { name: "Bitcoin", digits: 0, from: "Coinbase", source: "Bitcoin prices come from Coinbase, so your platform can differ." },
    GOLD: { name: "Gold", digits: 1, from: "Hyperliquid", coin: "xyz:GOLD", source: "Gold prices come from a round the clock gold contract on Hyperliquid. In a check over 9 days it moved almost exactly like gold futures, but about one signal in four did not match. Compare the price level with your platform." },
    NAS: { name: "NAS100", digits: 0, from: "Hyperliquid", coin: "xyz:XYZ100", source: "NAS100 prices come from a round the clock Nasdaq 100 contract on Hyperliquid. In a check over 9 days it moved almost exactly like Nasdaq futures, but many signals did not match, and its level was about 300 points lower than the futures. Always confirm the signal on your platform." } };
  // Real futures and bitcoin prices, October to December 2026, costs included. w = 15:30 to 17:30 and a = whole day, four markets together
  const PROOF = [
    { rule: "prev_day", tf: 15, w: [33, 52, .26], BTC: [31, 35, -.04], GOLD: [16, 62, .34], NAS: [16, 75, .63] },
    { rule: "prev_day", tf: 5, w: [32, 59, .22], BTC: [37, 41, -.06], GOLD: [21, 57, .15], NAS: [18, 61, .42] },
    { rule: "vwap", tf: 15, w: [25, 60, .35], BTC: [37, 51, .17], GOLD: [30, 40, -.02], NAS: [37, 46, .06] },
    { rule: "vwap", tf: 5, w: [43, 56, .16], BTC: [54, 44, .07], GOLD: [43, 42, .04], NAS: [48, 38, -.08] }];
  const D = {};
  for (const k in MARKETS) D[k] = { bars: [], price: null, at: 0, failed: "", busy: false };
  let cur = "BTC", tf = 5, chart, candles, lines = [], shown = "", timer, sockets = {};
  try { if (MARKETS[localStorage.getItem("market")]) cur = localStorage.getItem("market"); } catch { /* private mode */ }
  const now = () => Date.now() / 1000, f = (x, k = cur) => x.toLocaleString("en-GB", { minimumFractionDigits: MARKETS[k].digits, maximumFractionDigits: MARKETS[k].digits });
  const hm = t => new Date(t * 1000).toLocaleTimeString("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }), sg = x => (x > 0 ? "+" : "") + x.toFixed(2);
  const open = (k, t) => k === "BTC" || Rules.isOpen(t), live = k => now() - D[k].at < 90;
  const proof = (w, k) => PROOF.find(p => p.rule === w.rule && p.tf === w.tf)[k][2];

  async function ask(url, options) {
    const stop = new AbortController(), w = setTimeout(() => stop.abort(), 12000);
    try {
      const r = await fetch(url, { ...options, signal: stop.signal, cache: "no-store" });
      if (!r.ok) throw new Error("code " + r.status);
      return await r.json();
    } finally { clearTimeout(w); }
  }
  async function bitcoin(d, first, end) {
    const m = new Map(d.bars.filter(b => b.t >= first).map(b => [b.t, b])), parts = [];
    for (let a = first; a < end; a += 90000) {
      let n = 0;
      for (let t = a; t < Math.min(a + 90000, end); t += 300) if (!m.has(t)) n++;
      if (n || a + 90000 >= end) parts.push([a, Math.min(a + 299 * 300, end)]);  // the newest part is always loaded again
    }
    const iso = t => new Date(t * 1000).toISOString();
    for (let i = 0; i < parts.length; i += 4)
      for (const p of await Promise.all(parts.slice(i, i + 4).map(p => ask(`${CB}candles?granularity=300&start=${iso(p[0])}&end=${iso(p[1])}`))))
        for (const x of p) m.set(x[0], { t: x[0], l: +x[1], h: +x[2], o: +x[3], c: +x[4], v: +x[5] });
    return [...m.values()];
  }
  async function contract(d, coin, first, end) {
    const m = new Map(d.bars.filter(b => b.t >= first && Rules.isOpen(b.t)).map(b => [b.t, b])), last = d.bars.length ? d.bars[d.bars.length - 1].t - 3600 : first;
    const j = await ask(HL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "5m", startTime: last * 1000, endTime: end * 1000 + 300000 } }) });
    if (!Array.isArray(j)) throw new Error("no prices");
    for (const x of j) { const b = { t: x.t / 1000, o: +x.o, h: +x.h, l: +x.l, c: +x.c, v: +x.v }; if (Rules.isOpen(b.t)) m.set(b.t, b); }
    return [...m.values()];
  }
  async function load(k) {
    const d = D[k], end = Math.floor(now() / 300) * 300, first = end - (k === "BTC" ? 13 : DAYS) * 86400;
    if (!d.bars.length) try { d.bars = JSON.parse(localStorage.getItem("c5" + k) || "[]").map(x => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })); } catch { d.bars = []; }
    if (d.bars.length && d.bars[0].t > first + 2 * 86400) d.bars = [];  // saved copy is too short, start again
    d.busy = true;
    try {
      const all = k === "BTC" ? await bitcoin(d, first, end) : await contract(d, MARKETS[k].coin, first, end);
      d.bars = all.filter(b => b.t >= first).sort((a, b) => a.t - b.t);
      d.failed = "";
      try { localStorage.setItem("c5" + k, JSON.stringify(d.bars.map(b => [b.t, b.o, b.h, b.l, b.c, b.v]))); } catch { /* full or private */ }
    } catch (e) { d.failed = e.name === "AbortError" ? "too slow" : String(e.message || e).slice(0, 60); }
    d.busy = false;
  }

  // The verdict for one market, used for the page and for the tabs
  function judge(k) {
    const d = D[k], bars = d.bars.filter(b => b.t + 300 <= now()), last = bars[bars.length - 1];
    if (!bars.length && d.busy) return { word: "Checking...", why: "Loading the latest candles." };
    if (!open(k, now())) return { word: "Market closed", why: "Gold and Nasdaq rules follow normal market hours, Monday to Friday. The price you see is from the weekend contract and gives no signals." };
    if (bars.length < 1500 || now() - last.t > 1200) return { word: "No verdict", cls: "warn", why: d.busy ? "Loading the latest candles." : d.failed ? `Prices could not be loaded (${d.failed}). Check your connection, then tap Check now.` : "The prices are too old or incomplete. Tap Check now." };
    const x = Rules.check(bars, d.price && live(k) ? d.price : d.bars[d.bars.length - 1].c, now()), p = x.pick;
    let missing = 0;
    const have = new Set(bars.map(b => b.t));
    for (let t = last.t - 86400; t < last.t; t += 300) if (open(k, t) && !have.has(t)) missing++;
    const checks = [
      ["Prices are live", live(k), live(k) ? "" : "The live line is not connected yet"],
      ["Inside your hours, 15:30 to 17:30", x.inWindow, x.inWindow ? "" : "The rules did worse outside these hours"],
      [p ? "15 minute direction agrees" : "15 minute direction is clear", p ? x.trend === (p.side === "up" ? 1 : -1) : x.trend !== 0, ["Direction is down", "No clear direction", "Direction is up"][x.trend + 1]],
      ["A 5 or 15 minute candle closed with a signal", !!p, p ? `${NAME[p.rule]}, ${p.tf} minutes` : "Nothing has triggered yet"]];
    if (p) checks.push([`This rule did well on ${MARKETS[k].name}`, proof(p, k) > 0, `${sg(proof(p, k))}R per trade on average, too few trades to be sure`]);
    if (x.clash) checks.push(["Signals agree with each other", false, "Another rule points the other way"]);
    if (missing > 8) checks.push(["Price data is complete", false, `${missing} candles are missing in the last 24 hours`]);
    const bad = checks.filter(c => !c[1]).length, o = { x, checks };
    if (p) return { ...o, word: `${p.side === "up" ? "Buy" : "Sell"} signal`, cls: bad ? "warn" : p.side, why: bad ? `The candle closed with a signal, but ${bad} check${bad > 1 ? "s fail" : " fails"}. See the checklist.` : "The rule is complete. Confirm it on your platform. It is not proven, so use a practice account." };
    if (!x.open) return { ...o, word: "Wait", why: "The rules work from 9:00 to 20:00. New buy and sell prices appear at 9:00." };
    if (x.rows.some(r => r.state === "missed")) return { ...o, word: "Too late", cls: "warn", why: "There was a signal, but the price has already moved away. Do not chase it." };
    return { ...o, word: "Wait", why: x.next.up || x.next.down ? "No closed candle has given a signal. The price to watch is below." : "No closed candle has given a signal, and there is no price to watch now." };
  }
  const el = (tag, text, cls) => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
  function box(side, w, isSignal) {
    const s = document.createElement("section"), u = side === "up", t = document.createElement("table"), q = proof(w, cur);
    s.append(el("h2", isSignal ? `${u ? "Buy" : "Sell"} signal, ${w.tf} minute candle closed at ${hm(w.time)}` : `${u ? "Buy" : "Sell"} only after a ${w.tf} minute candle: ${w.how}`, side));
    for (const [a, b] of [[u ? "Buy near" : "Sell near", isSignal ? w.entry : w.price], ["Stop", w.stop], ["Take profit", w.target]]) { const r = t.insertRow(); r.insertCell().textContent = a; r.insertCell().textContent = f(b); }
    s.append(t, el("p", `${NAME[w.rule]}. ${ABOUT[w.rule]}`, "small dim"));
    if (q <= 0) s.append(el("p", `Weak: on ${MARKETS[cur].name} alone this rule ${q < 0 ? `lost ${Math.abs(q).toFixed(2)}R per trade` : "earned nothing"} in the test.`, "small warn"));
    return s;
  }
  function tabs(all) {
    $("tabs").replaceChildren(...Object.keys(MARKETS).map(k => {
      const b = el("button", MARKETS[k].name), s = el("span", all[k].word, all[k].cls || "dim");
      b.append(s); b.setAttribute("role", "tab"); b.setAttribute("aria-selected", k === cur);
      b.onclick = () => { cur = k; try { localStorage.setItem("market", k); } catch { /* private */ } draw(); };
      return b;
    }));
  }
  function draw() {
    const all = {};
    for (const k in MARKETS) all[k] = judge(k);
    tabs(all);
    const v = all[cur], d = D[cur], plan = $("plan");
    $("name").textContent = MARKETS[cur].name; $("source").textContent = MARKETS[cur].source;
    $("verdict").textContent = v.word; $("verdict").className = v.cls || ""; $("why").textContent = v.why;
    plan.replaceChildren(); $("checks").replaceChildren();
    $("checks").parentNode.hidden = !v.checks;
    $("next").textContent = v.x ? `Next close: 5 minutes ${hm(v.x.close5)}, 15 minutes ${hm(v.x.close15)}` : "";
    let levels = [];
    if (v.x) {
      for (const c of [...v.checks, ["No big US news close", null, "Please check this yourself. The app has no news calendar."]]) {
        const l = document.createElement("li");
        l.append(el("b", c[1] === null ? "?" : c[1] ? "✓" : "✕", c[1] === null ? "dim" : c[1] ? "up" : "warn"), c[0]);
        if (c[2]) l.append(el("div", c[2], "dim small"));
        $("checks").append(l);
      }
      const k = v.x.pick, col = s => s === "up" ? "#4cc38a" : "#ff7a70", w = s => s === "up" ? "Buy" : "Sell";
      if (k) { plan.append(box(k.side, k, true)); levels = [[k.entry, w(k.side), col(k.side)], [k.stop, "Stop", "#f0b849"], [k.target, "Profit", "#7db3f0"]]; }
      else for (const s of ["up", "down"]) if (v.x.next[s]) { const z = v.x.next[s]; plan.append(box(s, z, false)); levels.push([z.price, w(s), col(s)], [z.stop, "Stop", "#f0b849"]); }
    }
    evidence(); show();
    if (d.bars.length) paint(levels);
  }
  function paint(levels) {
    const d = D[cur], s = tf * 60, out = [], digits = MARKETS[cur].digits;
    if (!chart) {
      chart = LightweightCharts.createChart($("chart"), { autoSize: true, layout: { background: { color: "#18202a" }, textColor: "#9aa9b8" }, grid: { vertLines: { color: "#202a35" }, horzLines: { color: "#202a35" } }, rightPriceScale: { borderColor: "#2a3542" }, timeScale: { borderColor: "#2a3542", timeVisible: true }, handleScroll: { vertTouchDrag: false }, localization: { locale: "en-GB" } });
      candles = chart.addCandlestickSeries({ upColor: "#4cc38a", downColor: "#ff7a70", borderVisible: false, wickUpColor: "#4cc38a", wickDownColor: "#ff7a70" });
    }
    candles.applyOptions({ priceFormat: { type: "price", precision: digits, minMove: 1 / 10 ** digits } });
    for (const b of d.bars.slice(-900)) { const t = Math.floor(b.t / s) * s, q = out[out.length - 1]; if (q && q.t === t) { q.h = Math.max(q.h, b.h); q.l = Math.min(q.l, b.l); q.c = b.c; } else out.push({ ...b, t }); }
    const z = out[out.length - 1];
    if (d.price && live(cur) && now() < z.t + s) { z.c = d.price; z.h = Math.max(z.h, d.price); z.l = Math.min(z.l, d.price); }
    const two = x => String(x).padStart(2, "0"), local = t => { const k = Rules.clock(t, "Europe/Berlin"); return Date.parse(`${k.day}T${two(k.min / 60 | 0)}:${two(k.min % 60)}:00Z`) / 1000; };
    const data = out.slice(-300).map(b => ({ time: local(b.t), open: b.o, high: b.h, low: b.l, close: b.c })).filter((b, i, a) => !i || b.time > a[i - 1].time);
    lines.forEach(l => candles.removePriceLine(l));
    candles.setData(data);
    lines = levels.map(([v, title, color]) => candles.createPriceLine({ price: v, title, color, lineWidth: 1, lineStyle: 2 }));
    if (shown !== cur + tf) { shown = cur + tf; chart.priceScale("right").applyOptions({ autoScale: true }); chart.timeScale().setVisibleLogicalRange({ from: data.length - 60, to: data.length + 4 }); }
  }
  function show() {
    const d = D[cur], ok = live(cur), p = d.price || (d.bars.length ? d.bars[d.bars.length - 1].c : null);
    $("price").textContent = p ? f(p) : "–";
    $("live").textContent = ok ? `● Live, ${MARKETS[cur].from}` : d.busy && !p ? "Connecting" : "Not live";
    $("live").className = "small " + (ok ? "up" : "warn");
  }
  function evidence() {
    if ($("proof").dataset.k === cur) return;
    $("proof").dataset.k = cur;
    $("proof").replaceChildren(el("p", "Tested on real prices of gold and index futures and bitcoin, October to December 2026, costs included. 1R is the amount risked on one trade.", "small dim"),
      ...PROOF.flatMap(p => [el("p", `${NAME[p.rule]}, ${p.tf} minutes`), el("p", `${MARKETS[cur].name}, whole day: ${p[cur][0]} trades, ${sg(p[cur][2])}R on average`, "small " + (p[cur][2] > 0 ? "up" : "down")), el("p", `Four markets, 15:30 to 17:30: ${p.w[0]} trades, ${sg(p.w[2])}R on average`, "small dim")]),
      el("p", "These are too few trades to rule out luck. Practice account only.", "warn small"));
  }
  function line(key, url, hello, read) {
    const s = sockets[key];
    if (s && s.readyState < 2) return;
    let ws;
    try { ws = sockets[key] = new WebSocket(url); } catch { return; }
    ws.onopen = () => hello.forEach(m => ws.send(JSON.stringify(m)));
    ws.onmessage = e => { try { read(JSON.parse(e.data)); } catch { /* not a price */ } };
  }
  const price = (k, x) => { if (+x > 0) { D[k].price = +x; D[k].at = now(); } };
  function connect() {
    line("cb", "wss://ws-feed.exchange.coinbase.com", [{ type: "subscribe", product_ids: ["BTC-USD"], channels: ["ticker"] }], m => { if (m.type === "ticker") price("BTC", m.price); });
    const mine = Object.entries(MARKETS).filter(x => x[1].coin);
    line("hl", "wss://api.hyperliquid.xyz/ws", mine.map(x => ({ method: "subscribe", subscription: { type: "activeAssetCtx", coin: x[1].coin } })), m => {
      const k = m.channel === "activeAssetCtx" && mine.find(x => x[1].coin === m.data.coin);
      if (k) price(k[0], m.data.ctx.midPx || m.data.ctx.markPx);
    });
  }
  let running = false;
  async function check() {
    if (running) return;
    running = true; $("again").disabled = true; $("again").textContent = "Checking...";
    connect();
    await Promise.all(Object.keys(MARKETS).map(async k => { D[k].busy = true; await load(k); draw(); }));
    running = false; $("again").disabled = false; $("again").textContent = "Check now";
    clearTimeout(timer);  // look again a few seconds after every 5 minute close
    timer = setTimeout(check, (Object.values(D).some(d => d.failed) ? 20 : 300 - now() % 300 + 5) * 1000);
  }
  document.querySelectorAll("[data-tf]").forEach(b => b.onclick = () => { tf = +b.dataset.tf; document.querySelectorAll("[data-tf]").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(); });
  $("again").onclick = check;
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { for (const s of Object.values(sockets)) if (now() - Math.max(...Object.values(D).map(d => d.at)) > 30) s.close(); setTimeout(check, 100); } });
  setInterval(() => { if (!document.hidden) { connect(); draw(); } }, 5000);
  setInterval(show, 1000);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
  draw(); check();
})();
