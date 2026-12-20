// Practice desk: paper trading on a real chart. Fake money, real prices.
// Live mode trades the market as it moves (1 minute candles for coins).
// Replay mode plays a past stretch of 5 minute candles forward with the future
// hidden, so you can practice any time, even when the market is closed.
// Everything lives in this browser's localStorage. Nothing here can reach a broker.
import * as F from "./fmt.js";
import { createChart } from "./chart.js";
import { loadCoinCandles } from "./data.js";
import { atr as atrSeries } from "./ta.js";

const KEY = "tape.paper";
const START = 10000;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const usd = (x) => "$" + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sgn = (x) => (x >= 0 ? "+" : "-");
const dirOf = (s) => (s === "long" ? 1 : -1);

// ---------- the book ----------
function fresh() { return { v: 2, start: START, cash: START, open: [], closed: [], n: 0 }; }
function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!s || !Array.isArray(s?.open) || !Array.isArray(s?.closed)) return fresh();
  s.v = 2;
  // A replay can't survive a reload, so hand back the money from any replay trade left open.
  for (const p of s.open.filter((p) => p.mode === "replay")) s.cash += p.qty * p.entry;
  s.open = s.open.filter((p) => p.mode !== "replay").map((p) => ({ mode: "live", entryT: p.at, ...p }));
  return s;
}
let book = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(book));

// ---------- desk state ----------
let D = null;                 // { list(), usOpen() }
let mode = "live";
let sel = null;               // { symbol, market }
let live = { key: "", candles: [], timer: 0, busy: false, err: "" };
let rp = { key: "", all: [], i: 0, playing: false, speed: 4, timer: 0 };
let chart = null;
let visible = false;

const items = () => D.list();
const itemOf = (s) => (s ? items().find((x) => x.symbol === s.symbol && x.market === s.market) : null);
const keyOf = (s) => `${s.market}:${s.symbol}`;

function deskList() {
  const coins = items().filter((x) => x.market === "crypto").slice(0, 10);
  const stocks = items().filter((x) => x.market === "stock").slice(0, mode === "live" ? 6 : 10);
  return mode === "live" ? [...coins, ...(D.usOpen() ? stocks : [])] : [...coins, ...stocks];
}

// Candles currently on screen and the price you'd fill at.
function view() {
  if (!sel) return null;
  if (mode === "replay") {
    if (!rp.all.length || rp.key !== keyOf(sel)) return null;
    return { candles: rp.all.slice(Math.max(0, rp.i - 119), rp.i + 1), px: rp.all[rp.i].c, t: rp.all[rp.i].t, tf: "5m" };
  }
  if (sel.market === "crypto") {
    if (live.key !== keyOf(sel) || live.candles.length < 2) return null;
    const c = live.candles.slice(-120);
    return { candles: c, px: c.at(-1).c, t: c.at(-1).t, tf: "1m" };
  }
  const it = itemOf(sel);
  if (!it) return null;
  const c = it.candles.slice(-120);
  return { candles: c, px: c.at(-1).c, t: c.at(-1).t, tf: "5m" };
}

// Price for any open position, wherever it is.
function priceOf(p) {
  if (p.mode === "replay") return rp.all.length ? rp.all[rp.i].c : p.entry;
  if (sel && mode === "live" && p.sym === sel.symbol && p.market === sel.market) { const v = view(); if (v) return v.px; }
  const it = items().find((x) => x.symbol === p.sym && x.market === p.market);
  return it ? it.a.price : p.entry;
}
const pnlOf = (p, px) => (px - p.entry) * p.qty * dirOf(p.side);
function equity() { return book.cash + book.open.reduce((s, p) => s + p.qty * p.entry + pnlOf(p, priceOf(p)), 0); }
const posHere = () => (sel ? book.open.find((p) => p.sym === sel.symbol && p.market === sel.market && p.mode === mode) : null);

// ---------- data ----------
async function loadLive(force = false) {
  if (mode !== "live" || !sel || sel.market !== "crypto") return;
  const it = itemOf(sel);
  if (!it || live.busy) return;
  const key = keyOf(sel);
  live.busy = true;
  try {
    if (force || live.key !== key || !live.candles.length) {
      const c = await loadCoinCandles(it.pair, "1m", 180);
      if (!sel || keyOf(sel) !== key) return;
      live.key = key; live.candles = c;
      setDefaults();
    } else {
      const fresh = await loadCoinCandles(it.pair, "1m", 3);
      if (!sel || keyOf(sel) !== key) return;
      const byT = new Map(live.candles.map((c) => [c.t, c]));
      for (const c of fresh) byT.set(c.t, c);
      live.candles = [...byT.values()].sort((a, b) => a.t - b.t).slice(-240);
    }
    live.err = "";
  } catch (e) {
    console.warn(e);
    live.err = "Couldn't load live candles for this coin. Try another one, or use Replay.";
  } finally {
    live.busy = false;
  }
  afterPrice();
}

function pollLive() {
  clearInterval(live.timer);
  live.timer = setInterval(() => { if (visible && !document.hidden && mode === "live") loadLive(); }, 4000);
}

function startReplay() {
  const it = itemOf(sel);
  if (!it) return;
  closeReplayTrades("replay restarted");
  const all = it.candles;
  rp.key = keyOf(sel);
  rp.all = all;
  // start somewhere with at least 120 bars behind and 120 ahead
  const lo = Math.min(120, all.length - 2), hi = Math.max(lo, all.length - 121);
  rp.i = lo + Math.floor(Math.random() * (hi - lo + 1));
  setPlaying(false);
  setDefaults();
  paint();
}

function setPlaying(on) {
  rp.playing = on;
  clearInterval(rp.timer);
  if (on) rp.timer = setInterval(stepReplay, 1000 / rp.speed);
  const b = $("#xPlay");
  b.innerHTML = on ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>Pause` : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg>Play`;
  b.setAttribute("aria-pressed", String(on));
}

function stepReplay() {
  if (!rp.all.length) return;
  if (rp.i >= rp.all.length - 1) {
    setPlaying(false);
    closeReplayTrades("end of the data");
    flash("That's the end of this stretch. Hit New replay for another one.");
    paint();
    return;
  }
  rp.i += 1;
  afterPrice();
}

function closeReplayTrades(why) {
  for (const p of book.open.filter((p) => p.mode === "replay")) close(p, priceOf(p), "manual", why);
}

// ---------- defaults from volatility ----------
function setDefaults() {
  const v = view();
  if (!v) return;
  const a = atrSeries(v.candles, 14).filter(Number.isFinite).at(-1);
  const pct = a ? (a / v.px) * 100 : 0.5;
  // about 3 bars of normal movement for the stop, twice that for the target
  const stopPct = Math.min(8, Math.max(0.1, Math.round(pct * 3 * 10) / 10));
  $("#xStopPct").value = stopPct;
  $("#xTgtPct").value = Math.round(stopPct * 2 * 10) / 10;
}

// ---------- orders ----------
function ticket(side) {
  const v = view();
  if (!v) return { errs: [mode === "live" && live.err ? live.err : "Loading prices..."], warns: [] };
  const errs = [], warns = [];
  if (mode === "live" && sel.market === "stock" && !D.usOpen()) errs.push("The US market is closed. Use Replay to practice stocks now.");
  const amt = parseFloat($("#xAmt").value);
  if (!(amt > 0)) errs.push("Type how many dollars to put in.");
  const stopOn = $("#xStopOn").checked, tgtOn = $("#xTgtOn").checked;
  const sp = parseFloat($("#xStopPct").value), tp = parseFloat($("#xTgtPct").value);
  if (stopOn && !(sp > 0)) errs.push("Set how far away the stop is, in percent.");
  if (stopOn && sp >= 100) errs.push("A stop that far away isn't a stop.");
  if (tgtOn && !(tp > 0)) errs.push("Set how far away the target is, in percent.");
  if (tgtOn && side === "short" && tp >= 100) errs.push("A short can't make more than 100%.");
  if (book.cash < 1) errs.push("No free cash. Close a trade or reset the account.");
  if (errs.length) return { errs, warns, px: v.px };
  const eq = equity();
  const spend = Math.min(amt, book.cash);
  if (amt > book.cash + 0.005) warns.push(`You only have ${usd(book.cash)} free, so this uses all of it. No borrowing here, on purpose.`);
  const qty = spend / v.px;
  const dir = dirOf(side);
  const stop = stopOn ? v.px * (1 - dir * sp / 100) : null;
  const target = tgtOn ? v.px * (1 + dir * tp / 100) : null;
  const lose = stopOn ? spend * sp / 100 : spend;
  const riskPct = (lose / eq) * 100;
  const rr = stopOn && tgtOn ? tp / sp : null;
  if (!stopOn) warns.push("No stop. If it keeps going against you there's nothing to get you out. Every real trader sets one.");
  else if (riskPct > 2.05) warns.push(`If the stop hits you lose ${usd(lose)}, which is ${riskPct.toFixed(1)}% of the account. Pros keep that at 1 to 2%. Put in less, or move the stop closer.`);
  if (rr !== null && rr < 1.45) warns.push(`The target pays ${rr.toFixed(1)}x what the stop costs. Under 1.5 you have to win most of your trades just to break even.`);
  const it = itemOf(sel);
  if (mode === "live" && it?.a) {
    const b = it.a.bias;
    if (b === "wait") warns.push(`Tape's read on ${sel.symbol} is wait: no clean side right now.`);
    else if (b !== side) warns.push(`Tape reads ${sel.symbol} as a ${b} setup and you'd be going ${side}. Fighting the trend is harder.`);
  }
  return { errs, warns, px: v.px, t: v.t, qty, spend, stop, target, lose, riskPct, rr, sp, tp };
}

function open(side) {
  const c = ticket(side);
  if (!c || c.errs.length) return;
  const it = itemOf(sel);
  book.n += 1;
  book.open.push({
    id: book.n, mode, sym: sel.symbol, name: it?.name || sel.symbol, market: sel.market, side,
    qty: c.qty, entry: c.px, stop: c.stop, target: c.target, at: Date.now(), entryT: c.t,
    riskPct: c.riskPct, rr: c.rr, bias: mode === "live" ? it?.a?.bias || null : null,
  });
  book.cash -= c.qty * c.px;
  save();
  flash(`${side === "long" ? "Bought" : "Shorted"} ${F.qty(c.qty)} ${sel.symbol} at ${F.price(c.px)}.`);
  if (mode === "replay" && !rp.playing) setPlaying(true);
  paint();
}

function close(p, px, why, note) {
  book.open = book.open.filter((x) => x !== p);
  const pnl = pnlOf(p, px);
  const risk = p.stop ? Math.abs(p.entry - p.stop) : null;
  const r = risk ? ((px - p.entry) * dirOf(p.side)) / risk : null;
  book.cash += p.qty * p.entry + pnl;
  let exitT = Date.now();
  if (p.mode === "replay" && rp.all.length) exitT = rp.all[rp.i].t;
  else if (sel && p.sym === sel.symbol && p.market === sel.market) exitT = view()?.t ?? exitT;
  book.closed.unshift({ ...p, exit: px, exitAt: Date.now(), exitT, pnl, r, why, note: note || "" });
  book.closed = book.closed.slice(0, 200);
  save();
}

// After any new price: fill stops and targets, then repaint.
function afterPrice() {
  let hit = null;
  for (const p of [...book.open]) {
    const dir = dirOf(p.side);
    let bars;
    if (p.mode === "replay") {
      if (!rp.all.length) continue;
      const c = rp.all[rp.i];
      bars = c.t > p.entryT ? [c] : [];
    } else {
      const here = sel && mode === "live" && p.sym === sel.symbol && p.market === sel.market ? view() : null;
      const src = here ? here.candles : (items().find((x) => x.symbol === p.sym && x.market === p.market)?.candles || []);
      bars = src.filter((c) => c.t > p.entryT);
    }
    for (const c of bars) {
      const worst = dir > 0 ? c.l : c.h, best = dir > 0 ? c.h : c.l;
      if (p.stop && (worst - p.stop) * dir <= 0) { close(p, p.stop, "stop"); hit = "stop"; break; }
      if (p.target && (best - p.target) * dir >= 0) { close(p, p.target, "target"); hit = "target"; break; }
    }
    if (hit && p.mode === "replay" && rp.playing) setPlaying(false);
  }
  if (hit === "stop") flash("Stopped out. Small, planned loss. Check the journal below.");
  if (hit === "target") flash("Target hit. Nice. Check the journal.");
  paint();
}

let flashT = 0;
function flash(text) {
  const el = $("#pFlash");
  el.textContent = text; el.hidden = false;
  clearTimeout(flashT); flashT = setTimeout(() => { el.hidden = true; }, 5000);
}

// ---------- grading ----------
function grade(t) {
  const out = [];
  if (t.why === "target") out.push([true, "Hit your target. That's the plan working."]);
  else if (t.why === "stop") out.push([true, "Stopped out. A loss you planned for is a good loss."]);
  else if (t.note) out.push([t.pnl >= 0, `Closed automatically at the ${t.note}.`]);
  else if (t.r !== null && t.r > 0 && t.r < 1) out.push([false, `Took profit early at +${t.r.toFixed(1)}R. Cutting winners short is how a good win rate still loses money.`]);
  else if (t.r !== null && t.r < 0) out.push([false, `Bailed at ${t.r.toFixed(1)}R before the stop. If the idea was still good, let the stop do its job.`]);
  else out.push([t.pnl >= 0, t.pnl >= 0 ? "Closed it yourself in profit." : "Closed it yourself at a loss."]);
  if (!t.stop) out.push([false, `No stop, so the whole ${usd(t.qty * t.entry)} was on the line.`]);
  else out.push(t.riskPct <= 2.05 ? [true, `Risked ${t.riskPct.toFixed(1)}% of the account.`] : [false, `Risked ${t.riskPct.toFixed(1)}%. Keep it at 1 to 2%.`]);
  if (t.rr !== null && t.rr !== undefined) out.push(t.rr >= 1.45 ? [true, `Target paid ${t.rr.toFixed(1)}x the risk.`] : [false, `Target only paid ${t.rr.toFixed(1)}x the risk. Aim for 1.5 or more.`]);
  else if (t.stop) out.push([false, "No target. Decide where you'd take profit before you get in."]);
  if (t.bias) {
    if (t.bias === t.side) out.push([true, "Traded with Tape's read."]);
    else if (t.bias === "wait") out.push([false, "Tape said wait. That was close to a coin flip."]);
    else out.push([false, `Went ${t.side} against a ${t.bias} read.`]);
  }
  return out;
}

// ---------- painting ----------
const timeFmt = (tf, market) => (t, full) => {
  const d = new Date(t);
  const tz = market === "stock" ? "America/New_York" : undefined;
  const hm = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  if (!full && tf === "1m") return hm;
  if (!full) return hm;
  return `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz })}, ${hm}`;
};

function paint() {
  if (!D) return;
  // chips
  const list = deskList();
  const chips = $("#xChips");
  const sig = mode + list.map(keyOf).join();
  if (chips.dataset.sig !== sig) {
    chips.dataset.sig = sig;
    chips.innerHTML = list.map((x) => `<button type="button" class="xchip" data-k="${keyOf(x)}"><b>${F.esc(x.symbol)}</b><span class="${F.dir(x.a.change)}">${F.change(x.a.change, 1)}</span></button>`).join("") ||
      `<span class="faint">Loading...</span>`;
    $$(".xchip", chips).forEach((b) => b.addEventListener("click", () => { const [m, s] = b.dataset.k.split(":"); choose({ symbol: s, market: m }); }));
  }
  $$(".xchip", chips).forEach((b) => {
    const on = !!sel && b.dataset.k === keyOf(sel);
    if (on && b.getAttribute("aria-pressed") !== "true") {
      // bring the picked chip into the strip without moving the page
      const l = b.offsetLeft - chips.offsetLeft, r = l + b.offsetWidth;
      if (l < chips.scrollLeft || r > chips.scrollLeft + chips.clientWidth) chips.scrollLeft = Math.max(0, l - 8);
    }
    b.setAttribute("aria-pressed", String(on));
  });
  $$("#xMode button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));
  $("#xReplay").hidden = mode !== "replay";

  const it = itemOf(sel);
  const v = view();
  $("#xName").textContent = it ? `${it.name} · ${it.symbol}` : "–";
  if (v) {
    $("#xPx").textContent = F.money(v.px);
    const first = v.candles[0].o, ch = ((v.px - first) / first) * 100;
    const chEl = $("#xCh"); chEl.className = `mono ${F.dir(ch)}`; chEl.textContent = `${F.change(ch)} on screen`;
  } else { $("#xPx").textContent = "–"; $("#xCh").textContent = ""; }
  $("#xNote").textContent = mode === "replay"
    ? (v ? `Replay · 5 minute candles · ${timeFmt("5m", sel.market)(v.t, true)}${sel.market === "stock" ? " New York time" : ""} · the future is hidden` : "")
    : (live.err && sel?.market === "crypto") ? live.err : (sel?.market === "stock" ? "Live · 5 minute candles · about 15 minutes behind" : "Live · 1 minute candles · updates every few seconds");

  // chart
  const pos = posHere();
  $("#xWait").hidden = !!v;
  if (v) {
    const marks = [];
    if (pos) {
      marks.push({ v: pos.entry, label: pos.side === "long" ? "YOU BOUGHT" : "YOU SHORTED", color: "#7fb0ff" });
      if (pos.stop) marks.push({ v: pos.stop, label: "YOUR STOP", color: "#ff6b6b" });
      if (pos.target) marks.push({ v: pos.target, label: "YOUR TARGET", color: "#4fe3a0" });
    }
    const t0 = v.candles[0].t;
    const idx = (t) => { if (!t || t < t0) return -1; let k = -1; for (let i = 0; i < v.candles.length; i++) if (v.candles[i].t <= t) k = i; return k; };
    const points = [];
    const mine = [...book.closed.slice(0, 40), ...book.open].filter((t) => t.sym === sel.symbol && t.market === sel.market && t.mode === mode);
    for (const t of mine) {
      points.push({ i: idx(t.entryT), kind: t.side === "long" ? "buy" : "sell" });
      if (t.exitT) points.push({ i: idx(t.exitT), kind: t.side === "long" ? "sell" : "buy" });
    }
    chart.set({ candles: v.candles, plan: null, marks, points, timeFmt: timeFmt(v.tf, sel.market) });
  }

  // position card
  const card = $("#xPos");
  if (pos && v) {
    const pnl = pnlOf(pos, v.px);
    card.hidden = false;
    card.innerHTML = `
      <div class="xp-top"><span class="chip ${pos.side}">${pos.side === "long" ? "You're long" : "You're short"}</span><span class="mono faint">${F.qty(pos.qty)} @ ${F.price(pos.entry)}</span></div>
      <div class="xp-pl mono ${F.dir(pnl)}">${sgn(pnl)}${usd(pnl)} <small>${F.change((pnl / (pos.qty * pos.entry)) * 100)}</small></div>
      <div class="xp-lv mono">${pos.stop ? `<span class="down">stop ${F.price(pos.stop)}</span>` : `<span class="warn">no stop</span>`}${pos.target ? `<span class="up">target ${F.price(pos.target)}</span>` : ""}</div>
      <button class="btn ghost wide" type="button" id="xClose">Close trade at ${F.price(v.px)}</button>`;
    $("#xClose").addEventListener("click", () => { close(pos, v.px, "manual"); flash("Closed. It's in the journal below."); paint(); });
  } else card.hidden = true;

  // order form and coach
  const coach = $("#pCoach");
  $("#xOrder").hidden = !!pos;
  if (!pos) {
    const cb = ticket("long"), cs = ticket("short");
    const buy = $("#xBuy"), sell = $("#xSell");
    buy.disabled = cb.errs.length > 0; sell.disabled = cs.errs.length > 0;
    buy.innerHTML = `Buy<small>${v ? F.price(v.px) : ""}</small>`;
    sell.innerHTML = `Sell short<small>${v ? F.price(v.px) : ""}</small>`;
    if (cb.errs.length) coach.innerHTML = cb.errs.map((e) => `<p class="coach-line bad">${F.esc(e)}</p>`).join("");
    else {
      const unit = sel.market === "crypto" ? sel.symbol : "shares";
      coach.innerHTML = `<p class="coach-line">${usd(cb.spend)} gets you <b>${F.qty(cb.qty)} ${F.esc(unit)}</b>. ${cb.stop ? `If the stop hits you lose <b class="down">${usd(cb.lose)}</b>` : `<b class="warn">No stop set</b>`}${cb.target ? `. If the target hits you make <b class="up">${usd(cb.spend * cb.tp / 100)}</b>` : ""}.</p>` +
        [...new Set([...cb.warns, ...cs.warns.filter((w) => !w.startsWith("Tape"))])].map((w) => `<p class="coach-line warn">${F.esc(w)}</p>`).join("");
    }
  } else coach.innerHTML = `<p class="coach-line">${mode === "replay" ? (rp.playing ? "Watching it play out. Pause any time, or close the trade yourself." : "Press Play to see what happens next.") : "Your stop and target fill on their own. You can also close it yourself any time."}</p>`;

  paintBook();
}

function paintBook() {
  const eq = equity(), tot = eq - book.start;
  const n = book.closed.length, wins = book.closed.filter((t) => t.pnl > 0).length;
  const followed = book.closed.filter((t) => t.stop && t.riskPct <= 2.05 && (t.rr ?? 0) >= 1.45).length;
  $("#pStats").innerHTML = `
    <div><span>Account</span><b>${usd(eq)}</b></div>
    <div><span>Total</span><b class="${F.dir(tot)}">${sgn(tot)}${usd(tot)}</b><small class="${F.dir(tot)}">${F.change((tot / book.start) * 100)}</small></div>
    <div><span>Trades</span><b>${n}</b></div>
    <div><span>Win rate</span><b>${n ? Math.round((wins / n) * 100) + "%" : "–"}</b></div>
    <div><span>Followed the rules</span><b>${n ? Math.round((followed / n) * 100) + "%" : "–"}</b></div>`;

  const here = posHere();
  const others = book.open.filter((p) => p !== here);
  $("#xOthers").innerHTML = others.length ? `<p class="faint xo-h">Also open</p>` + others.map((p) => {
    const pnl = pnlOf(p, priceOf(p));
    return `<button type="button" class="xo" data-k="${p.market}:${p.sym}" data-mode="${p.mode}"><span class="chip ${p.side}">${p.side}</span><b>${F.esc(p.sym)}</b>${p.mode === "replay" ? `<span class="faint">replay</span>` : ""}<span class="mono ${F.dir(pnl)}">${sgn(pnl)}${usd(pnl)}</span></button>`;
  }).join("") : "";
  $$(".xo", $("#xOthers")).forEach((b) => b.addEventListener("click", () => {
    const [m, s] = b.dataset.k.split(":");
    if (b.dataset.mode !== mode) { if (mode === "replay") setPlaying(false); mode = b.dataset.mode; }
    choose({ symbol: s, market: m }, { keepReplay: true });
  }));

  const j = $("#pJournal");
  j.innerHTML = n ? book.closed.slice(0, 30).map((t) => `
    <details class="jr">
      <summary>
        <span class="chip ${t.side}">${t.side}</span><b>${F.esc(t.sym)}</b>${t.mode === "replay" ? `<span class="tagr">replay</span>` : ""}
        <span class="mono faint">${F.price(t.entry)} → ${F.price(t.exit)}</span>
        <span class="jr-why faint">${{ stop: "stop hit", target: "target hit", manual: "closed" }[t.why]}</span>
        <span class="mono ${F.dir(t.pnl)} jr-pl">${sgn(t.pnl)}${usd(t.pnl)}${t.r !== null && t.r !== undefined ? ` · ${t.r >= 0 ? "+" : ""}${t.r.toFixed(2)}R` : ""}</span>
      </summary>
      <ul class="grade">${grade(t).map(([ok, s]) => `<li class="${ok ? "ok" : "no"}">${F.esc(s)}</li>`).join("")}</ul>
    </details>`).join("") : `<p class="empty">Your closed trades show up here. Each one gets graded on how you traded it, not just whether it made money. Tap one to see its grade.</p>`;
}

// ---------- choosing ----------
function choose(s, { keepReplay = false } = {}) {
  const changed = !sel || keyOf(s) !== keyOf(sel);
  sel = s;
  if (mode === "live") {
    if (s.market === "crypto") { if (changed || live.key !== keyOf(s)) { live.candles = []; live.key = ""; live.err = ""; loadLive(true); } }
    else setDefaults();
  } else if (!keepReplay || rp.key !== keyOf(s)) startReplay();
  paint();
}

function setMode(m) {
  if (m === mode) return;
  if (mode === "replay") setPlaying(false);
  mode = m;
  const list = deskList();
  const keep = sel && list.some((x) => keyOf(x) === keyOf(sel));
  const next = keep ? sel : list[0] ? { symbol: list[0].symbol, market: list[0].market } : null;
  sel = null;
  if (next) choose(next);
  else paint();
}

// ---------- public ----------
export function tick() {
  if (!D) return;
  if (!sel) {
    const first = deskList()[0];
    if (first) choose({ symbol: first.symbol, market: first.market });
  }
  afterPrice();
}

export function practice(item) {
  if (!D) return false;
  const s = { symbol: item.symbol, market: item.market };
  if (!items().some((x) => keyOf(x) === keyOf(s))) return false;
  const wantLive = s.market === "crypto" || D.usOpen();
  if (wantLive !== (mode === "live")) { if (mode === "replay") setPlaying(false); mode = wantLive ? "live" : "replay"; sel = null; }
  choose(s);
  return true;
}

export function initPaper(deps) {
  D = deps;
  chart = createChart($("#xCanvas"), $("#xTip"));
  $$("#xMode button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  $("#xAmt").value = "1000";
  $$(".quick [data-amt]").forEach((b) => b.addEventListener("click", () => {
    $("#xAmt").value = b.dataset.amt === "max" ? Math.floor(book.cash) : b.dataset.amt;
    paint();
  }));
  for (const id of ["#xAmt", "#xStopPct", "#xTgtPct"]) $(id).addEventListener("input", paint);
  for (const id of ["#xStopOn", "#xTgtOn"]) $(id).addEventListener("change", () => {
    $("#xStopPct").disabled = !$("#xStopOn").checked; $("#xTgtPct").disabled = !$("#xTgtOn").checked; paint();
  });
  $("#xBuy").addEventListener("click", () => open("long"));
  $("#xSell").addEventListener("click", () => open("short"));
  $("#xPlay").addEventListener("click", () => setPlaying(!rp.playing));
  $("#xStep").addEventListener("click", () => { setPlaying(false); stepReplay(); });
  $("#xNew").addEventListener("click", () => startReplay());
  $$("#xSpeed button").forEach((b) => b.addEventListener("click", () => {
    rp.speed = +b.dataset.speed;
    $$("#xSpeed button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    if (rp.playing) setPlaying(true);
  }));
  $("#pReset").addEventListener("click", () => {
    const b = $("#pReset");
    if (b.dataset.armed) { setPlaying(false); book = fresh(); save(); delete b.dataset.armed; b.textContent = "Reset account"; flash("Fresh $10,000 account."); paint(); return; }
    b.dataset.armed = "1"; b.textContent = "Tap again to wipe all trades";
    setTimeout(() => { delete b.dataset.armed; b.textContent = "Reset account"; }, 4000);
  });
  new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); if (visible && mode === "live") loadLive(); }, { rootMargin: "200px" }).observe($("#practice"));
  pollLive();
  setPlaying(false);
  paint();
}
