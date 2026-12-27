(function () {
  "use strict";
  const $ = id => document.getElementById(id), API = "https://api.exchange.coinbase.com/products/BTC-USD/", DAYS = 13;
  const NAME = { prev_day: "Yesterday's high/low breakout", vwap: "VWAP pullback" };
  const ABOUT = { prev_day: "The price closed beyond yesterday's high or low, in the direction of the 1 hour trend.", vwap: "In a 1 hour trend, the price came back to the average price of the day and turned away from it again." };
  // Real prices, 19 October to 27 December 2026, gold, bitcoin, NAS100 and DJ30 together, costs included
  const PROOF = [
    { rule: "vwap", tf: 15, w: [25, 60, .35], a: [147, 47, .10], b: [37, 51, .17] },
    { rule: "vwap", tf: 5, w: [43, 56, .16], a: [197, 41, .01], b: [54, 44, .07] },
    { rule: "prev_day", tf: 15, w: [33, 52, .26], a: [93, 49, .14], b: [31, 35, -.04] },
    { rule: "prev_day", tf: 5, w: [32, 59, .22], a: [107, 50, .11], b: [37, 41, -.06] }];
  let bars = [], price = null, priceAt = 0, tf = 5, chart, candles, lines = [], ws, busy = false, timer, failed = "";
  const f = x => x.toLocaleString("en-GB", { maximumFractionDigits: 0 }), now = () => Date.now() / 1000, hm = t => new Date(t * 1000).toLocaleTimeString("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }), sg = x => (x > 0 ? "+" : "") + x.toFixed(2);

  async function get(a, b) {
    const iso = t => new Date(t * 1000).toISOString(), stop = new AbortController(), w = setTimeout(() => stop.abort(), 12000);
    try {
      const r = await fetch(`${API}candles?granularity=300&start=${iso(a)}&end=${iso(b)}`, { signal: stop.signal, cache: "no-store" });
      if (!r.ok) throw new Error("code " + r.status);
      return (await r.json()).map(x => ({ t: x[0], l: +x[1], h: +x[2], o: +x[3], c: +x[4], v: +x[5] }));
    } finally { clearTimeout(w); }
  }
  async function load() {
    const end = Math.floor(now() / 300) * 300, first = end - DAYS * 86400;
    let have = bars;
    if (!have.length) { try { have = JSON.parse(localStorage.getItem("btc5") || "[]").map(x => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })); } catch { have = []; } }
    const m = new Map(have.filter(b => b.t >= first).map(b => [b.t, b])), parts = [];
    for (let a = first; a < end; a += 300 * 300) {
      let n = 0;
      for (let t = a; t < Math.min(a + 90000, end); t += 300) if (!m.has(t)) n++;
      if (n || a + 90000 >= end) parts.push([a, Math.min(a + 299 * 300, end)]);  // the newest part is always loaded again
    }
    for (let i = 0; i < parts.length; i += 4) for (const p of await Promise.all(parts.slice(i, i + 4).map(p => get(...p)))) for (const b of p) m.set(b.t, b);
    bars = [...m.values()].filter(b => b.t >= first).sort((a, b) => a.t - b.t);
    try { localStorage.setItem("btc5", JSON.stringify(bars.map(b => [b.t, b.o, b.h, b.l, b.c, b.v]))); } catch { /* private mode */ }
  }
  const done = () => bars.filter(b => b.t + 300 <= now());
  const el = (tag, text, cls) => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };

  const proof = w => PROOF.find(p => p.rule === w.rule && p.tf === w.tf).b[2];
  function say(text, cls, why) { $("verdict").textContent = text; $("verdict").className = cls || ""; $("why").textContent = why; }
  function box(side, w, isSignal) {
    const s = document.createElement("section"), u = side === "up", t = document.createElement("table");
    s.append(el("h2", isSignal ? `${u ? "Buy" : "Sell"} signal, ${w.tf} minute candle closed at ${hm(w.time)}` : `${u ? "Buy" : "Sell"} only after a ${w.tf} minute candle: ${w.how}`, side));
    for (const [a, b] of [[u ? "Buy near" : "Sell near", isSignal ? w.entry : w.price], ["Stop", w.stop], ["Take profit", w.target]]) { const r = t.insertRow(); r.insertCell().textContent = a; r.insertCell().textContent = f(b); }
    s.append(t, el("p", `${NAME[w.rule]}. ${ABOUT[w.rule]}`, "small dim"));
    if (proof(w) <= 0) s.append(el("p", `Weak: on bitcoin alone this rule lost ${Math.abs(proof(w)).toFixed(2)}R per trade in the test.`, "small warn"));
    return s;
  }
  function draw() {
    const d = done(), old = !d.length || now() - d[d.length - 1].t > 1200, plan = $("plan");
    plan.replaceChildren(); $("checks").replaceChildren();
    if (d.length < 1500 || old) {
      if (!busy) say("No verdict", "warn", failed ? `Prices could not be loaded (${failed}). Check your connection, then tap Check now.` : "The prices are too old or incomplete. Tap Check now.");
      return;
    }
    const recent = d.filter(b => b.t > now() - 86400).length, p = price && now() - priceAt < 90 ? price : bars[bars.length - 1].c, x = Rules.check(d, p, now()), k = x.pick;
    const checks = [
      ["Prices are live", now() - priceAt < 90, now() - priceAt < 90 ? "" : "The live line is not connected yet"],
      ["Inside your hours, 15:30 to 17:30", x.inWindow, x.inWindow ? "" : "The rules did worse outside these hours"],
      [k ? "15 minute direction agrees" : "15 minute direction is clear", k ? x.trend === (k.side === "up" ? 1 : -1) : x.trend !== 0, ["Direction is down", "No clear direction", "Direction is up"][x.trend + 1]],
      ["A 5 or 15 minute candle closed with a signal", !!k, k ? `${NAME[k.rule]}, ${k.tf} minutes` : "Nothing has triggered yet"]];
    if (k) { const q = proof(k); checks.push(["This rule did well on bitcoin", q > 0, `${sg(q)}R per trade on average, too few trades to be sure`]); }
    if (x.clash) checks.push(["Signals agree with each other", false, "Another rule points the other way"]);
    if (recent < 280) checks.push(["Price data is complete", false, `${288 - recent} candles are missing in the last 24 hours`]);
    for (const c of checks) { const l = document.createElement("li"); l.append(el("b", c[1] ? "✓" : "✕", c[1] ? "up" : "warn"), c[0]); if (c[2]) l.append(el("div", c[2], "dim small")); $("checks").append(l); }
    const l = document.createElement("li"); l.append(el("b", "?", "dim"), "No big US news close"); l.append(el("div", "Please check this yourself. The app has no news calendar.", "dim small")); $("checks").append(l);
    const bad = checks.filter(c => !c[1]).length, late = x.rows.find(r => r.state === "missed");
    if (k) say(`${k.side === "up" ? "Buy" : "Sell"} signal`, bad ? "warn" : k.side, bad ? `The candle closed with a signal, but ${bad} check${bad > 1 ? "s fail" : " fails"}. See the checklist.` : "The rule is complete. It is not proven, so use a practice account.");
    else if (!x.open) say("Wait", "", "The rules work from 9:00 to 20:00. New buy and sell prices appear at 9:00.");
    else if (late) say("Too late", "warn", "There was a signal, but the price has already moved away. Do not chase it.");
    else say("Wait", "", x.next.up || x.next.down ? "No closed candle has given a signal. The price to watch is below." : "No closed candle has given a signal, and there is no price to watch now.");
    $("next").textContent = `Next close: 5 minutes ${hm(x.close5)}, 15 minutes ${hm(x.close15)}`;
    if (k) plan.append(box(k.side, k, true)); else for (const s of ["up", "down"]) if (x.next[s]) plan.append(box(s, x.next[s], false));
    paint(k ? [[k.entry, k.side === "up" ? "Buy" : "Sell", k.side === "up" ? "#4cc38a" : "#ff7a70"], [k.stop, "Stop", "#f0b849"], [k.target, "Profit", "#7db3f0"]] : Object.entries(x.next).flatMap(([s, w]) => [[w.price, s === "up" ? "Buy" : "Sell", s === "up" ? "#4cc38a" : "#ff7a70"], [w.stop, "Stop", "#f0b849"]]));
  }
  let shown = 0;
  function paint(levels) {
    if (!chart) {
      chart = LightweightCharts.createChart($("chart"), { autoSize: true, layout: { background: { color: "#18202a" }, textColor: "#9aa9b8" }, grid: { vertLines: { color: "#202a35" }, horzLines: { color: "#202a35" } }, rightPriceScale: { borderColor: "#2a3542" }, timeScale: { borderColor: "#2a3542", timeVisible: true }, handleScroll: { vertTouchDrag: false }, localization: { locale: "en-GB" } });
      candles = chart.addCandlestickSeries({ upColor: "#4cc38a", downColor: "#ff7a70", borderVisible: false, wickUpColor: "#4cc38a", wickDownColor: "#ff7a70", priceFormat: { type: "price", precision: 0, minMove: 1 } });
    }
    const s = tf * 60, out = [];
    for (const b of bars.slice(-900)) { const t = Math.floor(b.t / s) * s, q = out[out.length - 1]; if (q && q.t === t) { q.h = Math.max(q.h, b.h); q.l = Math.min(q.l, b.l); q.c = b.c; } else out.push({ ...b, t }); }
    const z = out[out.length - 1];
    if (price && now() - priceAt < 90 && now() < z.t + s) { z.c = price; z.h = Math.max(z.h, price); z.l = Math.min(z.l, price); }
    const local = t => { const d = new Date(t * 1000), k = Rules.clock(t, "Europe/Berlin"); return Date.parse(`${k.day}T${String(k.min / 60 | 0).padStart(2, "0")}:${String(k.min % 60).padStart(2, "0")}:00Z`) / 1000; };
    const data = out.slice(-300).map(b => ({ time: local(b.t), open: b.o, high: b.h, low: b.l, close: b.c })).filter((b, i, a) => !i || b.time > a[i - 1].time);
    candles.setData(data);
    lines.forEach(l => candles.removePriceLine(l));
    lines = levels.map(([v, title, color]) => candles.createPriceLine({ price: v, title, color, lineWidth: 1, lineStyle: 2 }));
    if (shown !== tf) { shown = tf; chart.timeScale().setVisibleLogicalRange({ from: data.length - 60, to: data.length + 4 }); }
  }
  function show() { if (price) { $("price").textContent = f(price); } const ok = now() - priceAt < 90; $("live").textContent = ok ? "● Live, Coinbase" : bars.length ? "Not live" : "Connecting"; $("live").className = "small " + (ok ? "up" : "warn"); }
  function connect() {
    if (ws && ws.readyState < 2) return;
    try { ws = new WebSocket("wss://ws-feed.exchange.coinbase.com"); } catch { return; }
    ws.onopen = () => ws.send(JSON.stringify({ type: "subscribe", product_ids: ["BTC-USD"], channels: ["ticker"] }));
    ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.type === "ticker" && +m.price > 0) { price = +m.price; priceAt = now(); } } catch { /* ignore */ } };
  }
  async function check() {
    if (busy) return;
    busy = true; $("again").disabled = true; $("again").textContent = "Checking...";
    connect();
    try { await load(); failed = ""; } catch (e) { failed = e.name === "AbortError" ? "too slow" : String(e.message || e).slice(0, 60); }
    busy = false; $("again").disabled = false; $("again").textContent = "Check now";
    if (!price && bars.length) $("price").textContent = f(bars[bars.length - 1].c);
    show(); draw(); plan();
  }
  function plan() {  // look again a few seconds after every 5 minute close
    clearTimeout(timer);
    const wait = failed ? 20 : 300 - now() % 300 + 5;
    timer = setTimeout(check, wait * 1000);
  }
  $("proof").innerHTML = `<p class="small dim">Tested on real prices of gold, bitcoin, NAS100 and DJ30 together, 19 October to 27 December 2026, costs included. 1R is the amount risked on one trade.</p>` + PROOF.map(p => `<p><b>${NAME[p.rule]}, ${p.tf} min</b><br><span class="small">15:30 to 17:30: ${p.w[0]} trades, ${sg(p.w[2])}R on average<br>Whole day: ${p.a[0]} trades, ${sg(p.a[2])}R on average<br>Bitcoin only, whole day: ${p.b[0]} trades, ${sg(p.b[2])}R on average</span></p>`).join("") + `<p class="warn small">These are too few trades to rule out luck. Practice account only.</p>`;
  document.querySelectorAll("[data-tf]").forEach(b => b.onclick = () => { tf = +b.dataset.tf; document.querySelectorAll("[data-tf]").forEach(x => x.setAttribute("aria-pressed", x === b)); if (bars.length) draw(); });
  $("again").onclick = check;
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { if (now() - priceAt > 60 && ws) ws.close(); setTimeout(connect, 50); check(); } });
  setInterval(() => { if (document.hidden) return; connect(); show(); if (bars.length && !busy) draw(); }, 5000);
  setInterval(show, 1000);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
  check();
})();
