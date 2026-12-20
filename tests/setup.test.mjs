import { test } from "node:test";
import assert from "node:assert/strict";
import { ema, sma, rsi, atr, vwap, efficiency } from "../js/ta.js";
import { analyzeIntraday, analyzeDaily, backtest } from "../js/setup.js";

// Deterministic random so tests never flake.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function makeCandles({ n = 400, start = 100, drift = 0, vol = 0.004, step = 300000, seed = 1, t0 = Date.UTC(2026, 11, 15, 14, 30) } = {}) {
  const r = rng(seed);
  const out = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o * (1 + drift + (r() - 0.5) * 2 * vol);
    const h = Math.max(o, c) * (1 + r() * vol);
    const l = Math.min(o, c) * (1 - r() * vol);
    out.push({ t: t0 + i * step, o, h, l, c, v: 1000 + r() * 1000 });
    p = c;
  }
  return out;
}

test("ema and sma match hand math", () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3).slice(2), [2, 3, 4]);
  const e = ema([1, 2, 3, 4, 5], 3);
  assert.equal(e[2], 2);
  assert.equal(e[3], 3);
  assert.equal(e[4], 4);
  assert.ok(Number.isNaN(e[1]));
});

test("rsi is 100 on a straight climb and 0 on a straight fall", () => {
  const up = Array.from({ length: 30 }, (_, i) => i + 1);
  assert.equal(rsi(up, 14).at(-1), 100);
  const down = up.slice().reverse();
  assert.equal(rsi(down, 14).at(-1), 0);
});

test("atr of constant-range candles equals the range", () => {
  const cs = Array.from({ length: 30 }, (_, i) => ({ t: i, o: 10, h: 11, l: 9, c: 10, v: 1 }));
  assert.equal(atr(cs, 14).at(-1), 2);
});

test("vwap resets each session", () => {
  const day = 86400000;
  const cs = [
    { t: 0, o: 10, h: 10, l: 10, c: 10, v: 1 },
    { t: 1, o: 20, h: 20, l: 20, c: 20, v: 1 },
    { t: day, o: 50, h: 50, l: 50, c: 50, v: 3 },
  ];
  const v = vwap(cs);
  assert.equal(v[1], 15);
  assert.equal(v[2], 50);
});

test("efficiency is 1 for a straight line and low for chop", () => {
  assert.equal(efficiency([1, 2, 3, 4, 5, 6], 5), 1);
  assert.ok(efficiency([1, 2, 1, 2, 1, 2, 1], 6) < 0.2);
});

test("a strong uptrend reads long with a sane plan", () => {
  const cs = makeCandles({ drift: 0.0012, vol: 0.002, seed: 7 });
  // Volume picks up in the last hour.
  for (let i = cs.length - 12; i < cs.length; i++) cs[i].v *= 3;
  const a = analyzeIntraday(cs, { market: "crypto", quoteVolume: 5e8 });
  assert.equal(a.bias, "long");
  const p = a.plan;
  assert.ok(p.stop < p.entryLo && p.entryLo <= p.entryHi, "stop under the entry zone");
  assert.ok(p.t1 > p.entry && p.t2 > p.t1, "targets above entry");
  assert.ok(Math.abs((p.t1 - p.entry) / (p.entry - p.stop) - 1.5) < 1e-9, "T1 is 1.5R");
  assert.ok(a.score >= 0 && a.score <= 100);
  assert.ok(a.rvol > 1.5);
  assert.ok(a.reasons.length > 0);
});

test("a downtrend reads short with mirrored levels", () => {
  const cs = makeCandles({ drift: -0.0012, vol: 0.002, seed: 9 });
  const a = analyzeIntraday(cs, { market: "crypto", quoteVolume: 5e8 });
  assert.equal(a.bias, "short");
  assert.ok(a.plan.stop > a.plan.entryHi);
  assert.ok(a.plan.t1 < a.plan.entry && a.plan.t2 < a.plan.t1);
});

test("pure chop says wait", () => {
  const cs = makeCandles({ drift: 0, vol: 0.004, seed: 3 }).map((c, i) => {
    const base = 100 + Math.sin(i / 2) * 0.6;
    return { ...c, o: base, c: 100 + Math.sin((i + 1) / 2) * 0.6, h: base + 0.5, l: base - 0.5 };
  });
  const a = analyzeIntraday(cs, { market: "crypto", quoteVolume: 5e8 });
  assert.equal(a.bias, "wait");
  assert.ok(a.plan.above > a.plan.below);
});

test("stock mode uses the latest session and compares volume by time of day", () => {
  // 3 sessions of 78 bars, 5 minutes apart, starting 14:30 UTC (9:30 New York).
  const all = [];
  for (let d = 0; d < 3; d++) {
    const t0 = Date.UTC(2026, 11, 14 + d, 14, 30);
    const day = makeCandles({ n: 78, start: 100 + d, drift: 0.0008, vol: 0.002, seed: 20 + d, t0 });
    if (d === 2) day.forEach((c) => (c.v *= 2));
    all.push(...day);
  }
  const a = analyzeIntraday(all, { market: "stock" });
  assert.ok(a, "analysis exists");
  assert.ok(a.rvol > 1.6 && a.rvol < 2.4, `rvol ${a.rvol} should be about 2`);
});

test("backtest never counts a trade that is still open", () => {
  const cs = makeCandles({ drift: 0.001, vol: 0.002, seed: 11, n: 300 });
  const closes = cs.map((c) => c.c);
  const ind = { e9: ema(closes, 9), e21: ema(closes, 21), vw: vwap(cs), a: atr(cs, 14), eff: closes.map(() => 1) };
  const bt = backtest(cs, "long", ind);
  assert.equal(bt.wins + bt.losses, bt.n);
  if (bt.n) assert.ok(bt.avgR >= -1 && bt.avgR <= 1.5);
  assert.ok(Number.isNaN(backtest(cs, "wait", ind).winRate));
});

test("daily read labels trend and keeps levels near price", () => {
  const cs = makeCandles({ n: 400, drift: 0.002, vol: 0.01, step: 86400000, seed: 5 });
  const d = analyzeDaily(cs);
  assert.equal(d.trend, "up");
  assert.ok(d.hi52 >= d.price && d.lo52 <= d.price);
  assert.ok(d.support < d.price * 1.01);
  assert.match(d.read, /Uptrend/);
});

test("too little data returns null instead of throwing", () => {
  assert.equal(analyzeIntraday(makeCandles({ n: 10 })), null);
  assert.equal(analyzeDaily(makeCandles({ n: 10 })), null);
});
