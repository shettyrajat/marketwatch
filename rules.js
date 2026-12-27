// The same 5 and 15 minute rules as the PC program (mw/strategies.py, mw/daytrade.py).
// A candle is {t: start in seconds, o, h, l, c, v}. Only finished candles may be passed in.
(function (root) {
  "use strict";
  const fmt = {};
  function clock(t, zone) {
    const f = fmt[zone] || (fmt[zone] = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
    const p = {};
    for (const x of f.formatToParts(new Date(t * 1000))) p[x.type] = x.value;
    return { day: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
  }
  function ema(xs, n) {
    const k = 2 / (n + 1), out = [];
    let e = null;
    xs.forEach((x, i) => { e = e === null ? x : x * k + e * (1 - k); out.push(i >= n - 1 ? e : null); });
    return out;
  }
  function group(m5, minutes) {
    if (minutes === 5) return m5;
    const s = minutes * 60, out = [];
    for (const b of m5) {
      const t = Math.floor(b.t / s) * s, q = out[out.length - 1];
      if (q && q.t === t) { q.h = Math.max(q.h, b.h); q.l = Math.min(q.l, b.l); q.c = b.c; q.v += b.v; } else out.push({ ...b, t });
    }
    const end = m5[m5.length - 1].t + 300;
    return out.filter(b => b.t + s <= end);
  }
  function features(bars, zone = "Europe/Berlin") {
    const days = new Map();
    const f = bars.map(b => {
      const k = clock(b.t, zone);
      if (!days.has(k.day)) days.set(k.day, { n: 0, h: -Infinity, l: Infinity });
      const d = days.get(k.day);
      d.n++; d.h = Math.max(d.h, b.h); d.l = Math.min(d.l, b.l);
      return { ...b, day: k.day, min: k.min };
    });
    const full = [...days].filter(x => x[1].n >= 24).map(([day, d]) => ({ day, ph: d.h, pl: d.l }));
    full.forEach((d, i) => { const w = full.slice(Math.max(0, i - 9), i + 1); d.range = w.length >= 4 ? w.reduce((a, x) => a + x.ph - x.pl, 0) / w.length : null; });
    const hours = [];
    for (const b of bars) { const t = Math.floor(b.t / 3600) * 3600, q = hours[hours.length - 1]; if (q && q.t === t) q.c = b.c; else hours.push({ t, c: b.c }); }
    const e20 = ema(hours.map(x => x.c), 20), e50 = ema(hours.map(x => x.c), 50);
    let day = null, pv = 0, vol = 0, prev = null, hi = -1;
    for (const b of f) {
      if (b.day !== day) { day = b.day; pv = vol = 0; prev = null; for (const d of full) if (d.day < day) prev = d; }
      pv += (b.h + b.l + b.c) / 3 * b.v; vol += b.v;
      b.vwap = vol > 0 ? pv / vol : null;
      b.ph = prev && prev.ph; b.pl = prev && prev.pl; b.range = prev && prev.range;
      while (hi + 1 < hours.length && hours[hi + 1].t <= b.t) hi++;
      b.e20 = hi > 0 ? e20[hi - 1] : null; b.e50 = hi > 0 ? e50[hi - 1] : null;  // the hour before, the current one is not finished
    }
    return f;
  }
  // Normal futures hours. The feed for gold and Nasdaq also trades at weekends, which would spoil "yesterday".
  const CLOSED = ["2026-12-25", "2027-01-01", "2027-03-26"], EARLY = ["2026-12-24"];  // EARLY days end at 13:00 in New York
  const week = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" });
  function isOpen(t) {
    const k = clock(t, "America/New_York"), w = week.format(new Date(t * 1000));
    if (k.min >= 1080 && CLOSED.includes(clock(t + 86400, "America/New_York").day)) return false;  // the evening before a holiday
    if (EARLY.includes(k.day) && k.min >= 780) return false;
    if (w === "Sat" || CLOSED.includes(k.day) || (k.min >= 1020 && k.min < 1080)) return false;
    return !(w === "Sun" && k.min < 1080) && !(w === "Fri" && k.min >= 1020);
  }
  const inHours = b => b.min >= 540 && b.min < 1200;
  function signal(rule, b, p) {
    if (!p || p.day !== b.day || !inHours(b) || b.e50 === null || !b.range) return null;
    const up = b.e20 > b.e50, dn = b.e20 < b.e50, r = b.range;
    let side = 0, stop;
    if (rule === "prev_day") {
      if (up && b.c > b.ph && p.c <= b.ph) { side = 1; stop = b.ph - .25 * r; }
      else if (dn && b.c < b.pl && p.c >= b.pl) { side = -1; stop = b.pl + .25 * r; }
    } else if (b.vwap !== null && p.vwap !== null) {
      if (up && b.c > b.vwap && b.l <= b.vwap + .02 * r && b.c > b.o && p.c > b.vwap) { side = 1; stop = b.vwap - .2 * r; }
      else if (dn && b.c < b.vwap && b.h >= b.vwap - .02 * r && b.c < b.o && p.c < b.vwap) { side = -1; stop = b.vwap + .2 * r; }
    }
    if (!side || (b.c - stop) * side <= 0) return null;
    return { side: side > 0 ? "up" : "down", entry: b.c, stop, target: b.c + 2 * (b.c - stop) };
  }
  function waits(rule, b) {
    if (!inHours(b) || b.e20 === null || b.e50 === null || !b.range) return [];
    const up = b.e20 > b.e50, s = up ? 1 : -1, x = rule === "vwap" ? b.vwap : up ? b.ph : b.pl;
    if (!x || (rule === "prev_day" && (x - b.c) * s <= 0)) return [];  // a breakout price already behind us
    const stop = x - s * (rule === "vwap" ? .2 : .25) * b.range;
    return [{ side: up ? "up" : "down", price: x, stop, target: x + 2 * (x - stop), how: rule === "vwap" ? (up ? "dip to it, then a close back above" : "rise to it, then a close back below") : up ? "close above" : "close below" }];
  }
  function direction(m5) {
    const c = group(m5, 15).map(b => b.c), a = ema(c, 20).pop(), b = ema(c, 50).pop(), p = c[c.length - 1];
    return a === null || b === null ? 0 : p > a && a > b ? 1 : p < a && a < b ? -1 : 0;
  }
  function check(m5, price, now) {
    const rows = [], trend = direction(m5), k = clock(now, "Europe/Berlin");
    for (const tf of [15, 5]) {
      const f = features(group(m5, tf));
      for (const rule of ["prev_day", "vwap"]) {
        const row = { rule, tf, state: "waiting", waits: waits(rule, f[f.length - 1]) };
        for (let i = f.length - 1; i >= f.length - (tf === 5 ? 3 : 2) && i > 0; i--) {
          const s = signal(rule, f[i], f[i - 1]);
          if (!s) continue;
          if (now - f[i].t > (tf * 4 + 15) * 60) break;
          const d = s.side === "up" ? 1 : -1, later = m5.filter(b => b.t >= f[i].t + tf * 60);
          const lo = Math.min(price, ...later.map(b => b.l)), hi = Math.max(price, ...later.map(b => b.h));
          const over = d > 0 ? lo <= s.stop || hi >= s.target : hi >= s.stop || lo <= s.target;
          Object.assign(row, s, { state: over ? "over" : (price - s.entry) * d > .5 * Math.abs(s.entry - s.stop) ? "missed" : "triggered", time: f[i].t + tf * 60 });
          break;
        }
        rows.push(row);
      }
    }
    const active = rows.filter(r => r.state === "triggered"), pick = active[0] || null, next = {};
    for (const r of rows) if (r.state === "waiting") for (const w of r.waits)
      if (!next[w.side] || Math.abs(w.price - price) < Math.abs(next[w.side].price - price)) next[w.side] = { ...w, rule: r.rule, tf: r.tf };
    return { rows, pick, clash: !!pick && active.some(r => r.side !== pick.side), next, trend, inWindow: k.min >= 930 && k.min <= 1050, open: inHours({ min: k.min }),
      close5: m5[m5.length - 1].t + 600, close15: Math.floor((m5[m5.length - 1].t + 300) / 900) * 900 + 900 };
  }
  const api = { clock, ema, group, features, signal, waits, direction, check, isOpen };
  if (typeof module !== "undefined") module.exports = api; else root.Rules = api;
})(this);
