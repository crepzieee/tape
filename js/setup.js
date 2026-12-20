// Turns candles into a day-trade read: a score, a bias, a plan with levels,
// plain-English reasons, and a quick backtest of the same rule on the same chart.
import { ema, sma, rsi, atr, vwap, utcDay, nyDay, efficiency, last, pct, swing } from "./ta.js";

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

// 1 inside [lo, hi], ramps up below, fades slowly above.
function band(x, lo, hi) {
  if (x < lo) return clamp(x / lo);
  if (x <= hi) return 1;
  return Math.max(0.3, 1 - (x - hi) / (hi * 1.5));
}

const PROFILE = {
  crypto: { range: [3, 12], liq: [7, 9.3], session: utcDay, window: 288, label: "24h" },
  stock: { range: [2, 8], liq: [7.5, 9.8], session: nyDay, window: 78, label: "today" },
};

// Rolling efficiency ratio for every index (used by the backtest).
function rollingEff(closes, n) {
  const out = new Array(closes.length).fill(0);
  for (let i = n; i < closes.length; i++) {
    const net = Math.abs(closes[i] - closes[i - n]);
    let path = 0;
    for (let j = i - n + 1; j <= i; j++) path += Math.abs(closes[j] - closes[j - 1]);
    out[i] = path ? net / path : 0;
  }
  return out;
}

// Volume now vs normal. For stocks we compare today's volume so far with the
// same number of bars into earlier sessions, so the open's rush doesn't fool it.
function relVolume(candles, session) {
  const n = candles.length;
  if (n < 30) return 1;
  const days = [];
  let cur = null;
  for (const c of candles) {
    const k = session(c.t);
    if (!cur || cur.k !== k) { cur = { k, bars: [] }; days.push(cur); }
    cur.bars.push(c);
  }
  const today = days[days.length - 1];
  const prior = days.slice(0, -1).filter((d) => d.bars.length >= today.bars.length);
  if (today.bars.length >= 6 && prior.length >= 1 && session !== utcDay) {
    const m = today.bars.length;
    const sum = (bars) => bars.slice(0, m).reduce((s, c) => s + c.v, 0);
    const base = prior.reduce((s, d) => s + sum(d.bars), 0) / prior.length;
    return base > 0 ? sum(today.bars) / base : 1;
  }
  // Rolling: last hour vs the average hour before it.
  const block = 12;
  const recent = candles.slice(-block).reduce((s, c) => s + c.v, 0);
  const before = candles.slice(Math.max(0, n - 288), n - block);
  const avg = before.length ? (before.reduce((s, c) => s + c.v, 0) / before.length) * block : 0;
  return avg > 0 ? recent / avg : 1;
}

export function backtest(candles, side, ind) {
  const { e9, e21, vw, a, eff } = ind;
  const res = { n: 0, wins: 0, losses: 0, totalR: 0 };
  if (side !== "long" && side !== "short") return { ...res, winRate: NaN, avgR: NaN };
  const dir = side === "long" ? 1 : -1;
  const cond = (i) =>
    Number.isFinite(e21[i]) && Number.isFinite(a[i]) &&
    dir * (candles[i].c - vw[i]) > 0 && dir * (e9[i] - e21[i]) > 0 && eff[i] > 0.3;
  let i = 40;
  while (i < candles.length - 2) {
    if (cond(i) && !cond(i - 1)) {
      const entry = candles[i + 1].o;
      const risk = 1.2 * a[i];
      if (!(risk > 0)) { i++; continue; }
      const stop = entry - dir * risk;
      const target = entry + dir * 1.5 * risk;
      let r = null, j = i + 1;
      for (; j < Math.min(candles.length, i + 37); j++) {
        const c = candles[j];
        const hitStop = dir > 0 ? c.l <= stop : c.h >= stop;
        const hitTarget = dir > 0 ? c.h >= target : c.l <= target;
        if (hitStop) { r = -1; break; } // stop checked first: the honest assumption
        if (hitTarget) { r = 1.5; break; }
      }
      if (r === null) {
        if (j >= candles.length) break; // trade still open at the end of the data: don't count it
        r = (dir * (candles[j - 1].c - entry)) / risk;
      }
      res.n++;
      res.totalR += r;
      if (r > 0) res.wins++; else res.losses++;
      i = j + 1;
    } else i++;
  }
  return { ...res, winRate: res.n ? res.wins / res.n : NaN, avgR: res.n ? res.totalR / res.n : NaN };
}

export function analyzeIntraday(candles, { market = "crypto", quoteVolume = 0 } = {}) {
  const P = PROFILE[market];
  if (!candles || candles.length < 40) return null;
  const closes = candles.map((c) => c.c);
  const e9 = ema(closes, 9), e21 = ema(closes, 21);
  const vw = vwap(candles, P.session);
  const r = rsi(closes, 14), a = atr(candles, 14);
  const eff = rollingEff(closes, 24);
  const price = closes[closes.length - 1];
  const A = last(a), R = last(r), E9 = last(e9), E21 = last(e21), VW = last(vw);

  // The trading window: last 24h for coins, the latest session for stocks.
  let win;
  if (market === "stock") {
    const k = P.session(candles[candles.length - 1].t);
    win = candles.filter((c) => P.session(c.t) === k);
  } else win = candles.slice(-P.window);
  const hi = Math.max(...win.map((c) => c.h)), lo = Math.min(...win.map((c) => c.l));
  const open = win[0].o;
  const rangePct = (hi - lo) / price * 100;
  const change = pct(price, market === "stock" ? prevClose(candles, P.session) || open : open);
  const rvol = relVolume(candles, P.session);
  const er = efficiency(closes, 24);
  const vwapCrosses = countCrosses(closes.slice(-24), vw.slice(-24));
  const dollarVol = quoteVolume || win.reduce((s, c) => s + c.v * c.c, 0);

  const up = price > VW && E9 > E21;
  const down = price < VW && E9 < E21;
  let bias = "wait";
  if (up && er >= 0.2 && vwapCrosses <= 4) bias = "long";
  if (down && er >= 0.2 && vwapCrosses <= 4) bias = "short";

  const liqS = clamp((Math.log10(Math.max(dollarVol, 1)) - P.liq[0]) / (P.liq[1] - P.liq[0]));
  const volS = band(rangePct, P.range[0], P.range[1]);
  const rvolS = clamp((rvol - 0.6) / 1.4);
  const clarityS = clamp(er * 0.6 + (bias !== "wait" ? 0.4 : 0) - Math.max(0, vwapCrosses - 3) * 0.05);
  let score = 100 * (0.2 * liqS + 0.25 * volS + 0.25 * rvolS + 0.3 * clarityS);
  const extended = (bias === "long" && R > 75) || (bias === "short" && R < 25);
  if (extended) score *= 0.85;
  // If this exact signal has been losing on this chart, trust it less.
  const bt = backtest(candles, bias, { e9, e21, vw, a, eff });
  const btLosing = bt.n >= 8 && bt.avgR < 0;
  if (btLosing) score *= 0.9;
  score = Math.round(clamp(score, 0, 100));

  // The plan.
  let plan;
  if (bias === "wait") {
    const s = swing(candles, 48);
    plan = { side: "wait", above: s.hi, below: s.lo };
  } else {
    const dir = bias === "long" ? 1 : -1;
    const pullback = bias === "long" ? Math.max(VW, E21) : Math.min(VW, E21);
    const zoneFar = dir > 0 ? Math.max(pullback, price - A) : Math.min(pullback, price + A);
    const entryLo = Math.min(price, zoneFar), entryHi = Math.max(price, zoneFar);
    const entry = (entryLo + entryHi) / 2;
    const s = swing(candles, 12);
    let stop = dir > 0 ? Math.min(entryLo - 0.5 * A, s.lo) : Math.max(entryHi + 0.5 * A, s.hi);
    let risk = Math.abs(entry - stop);
    risk = clamp(risk, 0.8 * A, 3 * A);
    stop = entry - dir * risk;
    plan = {
      side: bias, entryLo, entryHi, entry, stop,
      t1: entry + dir * 1.5 * risk, t2: entry + dir * 3 * risk, risk,
    };
  }


  const reasons = [];
  const warnings = [];
  if (rvol >= 1.5) reasons.push(`Volume is ${rvol.toFixed(1)}x normal. People are paying attention.`);
  else if (rvol < 0.8) warnings.push(`Volume is light (${rvol.toFixed(1)}x normal). Moves can fade fast.`);
  if (bias === "long") reasons.push("Price is above VWAP and the fast average leads the slow one. Buyers have control.");
  if (bias === "short") reasons.push("Price is below VWAP and the fast average is under the slow one. Sellers have control.");
  if (bias === "wait") warnings.push("No clear side. Price keeps flipping around VWAP, so wait for it to pick a direction.");
  if (er >= 0.45) reasons.push("It's moving in a clean line, not chopping around.");
  else if (er < 0.2) warnings.push("Choppy. Lots of movement, little progress.");
  if (volS >= 0.9) reasons.push(`It's moved ${rangePct.toFixed(1)}% ${P.label}. Enough room to trade.`);
  else if (rangePct < P.range[0]) warnings.push(`Only a ${rangePct.toFixed(1)}% range ${P.label}. Not much room.`);
  else warnings.push(`A ${rangePct.toFixed(1)}% range ${P.label} is wild. Size down.`);
  if (extended) warnings.push(`RSI ${R.toFixed(0)} is stretched. Chasing here is how you buy the top.`);
  if (liqS < 0.35) warnings.push("Thin market. Slippage can eat your edge.");

  return {
    kind: "intraday", market, price, change, rangePct, rvol, er, rsi: R, atr: A, atrPct: (A / price) * 100,
    vwap: VW, ema9: E9, ema21: E21, dollarVol, bias, score, extended, plan, backtest: bt,
    reasons, warnings, series: { e9, e21, vw },
  };
}

function prevClose(candles, session) {
  const k = session(candles[candles.length - 1].t);
  for (let i = candles.length - 1; i >= 0; i--) if (session(candles[i].t) !== k) return candles[i].c;
  return 0;
}

function countCrosses(closes, line) {
  let n = 0;
  for (let i = 1; i < closes.length; i++) {
    if (!Number.isFinite(line[i]) || !Number.isFinite(line[i - 1])) continue;
    if (Math.sign(closes[i] - line[i]) !== Math.sign(closes[i - 1] - line[i - 1])) n++;
  }
  return n;
}

// Daily-candle read for the big names.
export function analyzeDaily(candles) {
  if (!candles || candles.length < 60) return null;
  const closes = candles.map((c) => c.c);
  const price = closes[closes.length - 1];
  const s50 = sma(closes, 50), s200 = sma(closes, 200);
  const S50 = last(s50), S200 = last(s200);
  const R = last(rsi(closes, 14));
  const A = last(atr(candles, 14));
  const yr = candles.slice(-252);
  const hi52 = Math.max(...yr.map((c) => c.h)), lo52 = Math.min(...yr.map((c) => c.l));
  const back = (n) => closes[Math.max(0, closes.length - 1 - n)];
  const ch1 = pct(price, back(1)), ch5 = pct(price, back(5)), ch21 = pct(price, back(21)), ch63 = pct(price, back(63));
  const offHigh = pct(price, hi52);
  const has200 = Number.isFinite(S200);

  let trend = "mixed";
  if (price > S50 && (!has200 || S50 > S200)) trend = "up";
  else if (price < S50 && (!has200 || S50 < S200)) trend = "down";

  const s20 = swing(candles, 20);
  const support = trend === "up" ? Math.max(S50, s20.lo) : s20.lo;
  const resistance = offHigh > -3 ? hi52 : s20.hi;

  let read;
  const heat = R > 70 ? "running hot" : R < 30 ? "beaten down" : R > 60 ? "strong" : R < 40 ? "weak" : "calm";
  if (trend === "up") read = `Uptrend. Above its 50 and 200 day averages, and momentum is ${heat}.`;
  else if (trend === "down") read = `Downtrend. Below its key averages, and momentum is ${heat}.`;
  else read = `Stuck between its averages. No clear trend yet, momentum is ${heat}.`;
  if (offHigh > -2) read += " Sitting right at its 52 week high.";
  else if (offHigh < -25) read += ` Still ${Math.abs(offHigh).toFixed(0)}% under its high.`;

  return {
    kind: "daily", price, ch1, ch5, ch21, ch63, sma50: S50, sma200: S200, rsi: R, atr: A, atrPct: (A / price) * 100,
    hi52, lo52, offHigh, trend, support, resistance, read, series: { s50, s200 },
  };
}
