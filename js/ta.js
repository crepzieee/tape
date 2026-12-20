// Technical indicators. Pure functions over candle arrays.
// A candle is { t, o, h, l, c, v } with t in ms.

export function ema(values, period) {
  const out = new Array(values.length).fill(NaN);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let prev = seed / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function sma(values, period) {
  const out = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

// Wilder RSI
export function rsi(values, period = 14) {
  const out = new Array(values.length).fill(NaN);
  if (values.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= period; loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

// Wilder ATR
export function atr(candles, period = 14) {
  const out = new Array(candles.length).fill(NaN);
  if (candles.length <= period) return out;
  const tr = candles.map((c, i) => {
    if (i === 0) return c.h - c.l;
    const pc = candles[i - 1].c;
    return Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
  });
  let a = 0;
  for (let i = 1; i <= period; i++) a += tr[i];
  a /= period;
  out[period] = a;
  for (let i = period + 1; i < candles.length; i++) {
    a = (a * (period - 1) + tr[i]) / period;
    out[i] = a;
  }
  return out;
}

// VWAP that resets whenever sessionKey(t) changes (a trading day for stocks,
// a UTC day for crypto).
export function vwap(candles, sessionKey = utcDay) {
  const out = new Array(candles.length).fill(NaN);
  let pv = 0, vol = 0, key = null;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const k = sessionKey(c.t);
    if (k !== key) { pv = 0; vol = 0; key = k; }
    const typical = (c.h + c.l + c.c) / 3;
    pv += typical * c.v;
    vol += c.v;
    out[i] = vol > 0 ? pv / vol : typical;
  }
  return out;
}

export function utcDay(t) {
  return Math.floor(t / 86400000);
}

// New York trading day, so VWAP resets at the US open.
const nyFmt = typeof Intl !== "undefined"
  ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
  : null;
export function nyDay(t) {
  return nyFmt ? nyFmt.format(new Date(t)) : utcDay(t);
}

// Kaufman efficiency ratio: 1 = a straight line, 0 = pure chop.
export function efficiency(values, n) {
  if (values.length <= n) return 0;
  const end = values.length - 1;
  const net = Math.abs(values[end] - values[end - n]);
  let path = 0;
  for (let i = end - n + 1; i <= end; i++) path += Math.abs(values[i] - values[i - 1]);
  return path === 0 ? 0 : net / path;
}

export function last(arr) {
  for (let i = arr.length - 1; i >= 0; i--) if (Number.isFinite(arr[i])) return arr[i];
  return NaN;
}

export function pct(a, b) {
  return b === 0 || !Number.isFinite(b) ? 0 : ((a - b) / b) * 100;
}

// Lowest low / highest high over the last n candles, ending at index `end`.
export function swing(candles, n, end = candles.length - 1) {
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.max(0, end - n + 1); i <= end; i++) {
    lo = Math.min(lo, candles[i].l);
    hi = Math.max(hi, candles[i].h);
  }
  return { lo, hi };
}
