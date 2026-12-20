import { startSky } from "./sky.js";
import { loadCoins, loadCoinCandles, loadStockSnapshot, resetStockSnapshot, twelveData, usMarketStatus, STOCK_NAMES, COIN_NAMES, BIG_TECH, WATCHLIST } from "./data.js";
import { analyzeIntraday, analyzeDaily } from "./setup.js";
import { nyDay, utcDay } from "./ta.js";
import { createChart } from "./chart.js";
import * as F from "./fmt.js";
import { keys, readChart, createAgent, renderMarkdown, friendlyError, NeedKey } from "./claude.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const HUE = { NVDA: 330, AAPL: 258, MSFT: 14, GOOGL: 38, AMZN: 290, META: 220, TSLA: 350, AVGO: 175 };
const BIAS_HUE = { long: 156, short: 350, wait: 38 };
const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

const state = {
  market: "crypto",
  coins: null, coinsAt: 0, coinsErr: null, coinSource: "",
  stocks: null, stocksErr: null,
  radar: { crypto: null, stock: null },
};
window.__wick = { state };

startSky($("#sky"));

// ---------- status pill ----------
function paintStatus() {
  const us = usMarketStatus();
  const coinsLive = !!state.coins;
  const el = $("#status");
  el.classList.toggle("live", coinsLive || us.open);
  el.querySelector("span").textContent = `${coinsLive ? "Coins live" : state.coinsErr ? "Coins offline" : "Coins loading"} · ${us.label}`;
}
paintStatus();
setInterval(paintStatus, 60000);

// ---------- loading ----------
async function refreshCoins() {
  try {
    const { items, source } = await loadCoins();
    state.coins = items; state.coinSource = source; state.coinsAt = Date.now(); state.coinsErr = null;
    state.radar.crypto = items.map((c) => ({ ...c, market: "crypto", a: analyzeIntraday(c.candles, { market: "crypto", quoteVolume: c.quoteVolume }) }))
      .filter((x) => x.a)
      .map((x) => { x.a.change = x.change24h; return x; })
      .sort((p, q) => q.a.score - p.a.score);
  } catch (e) {
    console.error(e);
    state.coinsErr = e;
  }
  paintStatus();
  if (state.market === "crypto") paintRadar();
}

async function refreshStocks() {
  try {
    const snap = await loadStockSnapshot();
    state.stocks = snap; state.stocksErr = null;
    state.radar.stock = Object.entries(snap.intraday).map(([symbol, candles]) => ({
      symbol, name: STOCK_NAMES[symbol] || symbol, candles, market: "stock",
      a: analyzeIntraday(candles, { market: "stock" }),
    })).filter((x) => x.a).sort((p, q) => q.a.score - p.a.score);
  } catch (e) {
    console.error(e);
    state.stocksErr = e;
  }
  paintHero();
  paintBig();
  if (state.market === "stock") paintRadar();
}

// ---------- orbs ----------
function orbHTML({ hue, sz, x, y, delay, label, tick, big, name, line, tags, spark, go, small }) {
  const s = spark ? F.sparkPath(spark, 100, 24) : null;
  return `<button class="orb${sz < 250 ? " compact" : ""}" type="button" aria-label="${F.esc(label)}"
      style="--hue:${hue};--sz:${sz}px;left:${x - sz / 2}px;top:${y - sz / 2}px;--delay:${-delay}s;--dur:${9 + (delay % 4)}s;--spark:${(delay * 77) % 360}deg;--sdur:${20 + (delay % 9)}s">
    <span class="o-tick">${F.esc(tick)}</span>
    <span class="o-big">${small ? `<small>${small}</small>` : ""}${F.esc(big)}</span>
    <span class="o-name">${F.esc(name)}</span>
    ${line ? `<span class="o-line">${line}</span>` : ""}
    ${s && s.line ? `<svg class="o-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><path class="fill" d="${s.fill}"/><path d="${s.line}"/></svg>` : ""}
    ${tags ? `<span class="o-tags">${F.esc(tags)}</span>` : ""}
    <span class="o-go">${F.esc(go)} ${ARROW}</span>
  </button>`;
}

function layout(el, count, kind) {
  const W = el.clientWidth, H = el.clientHeight;
  const mobile = W < 700;
  if (kind === "hero") {
    // A loose 2x2 cluster of overlapping orbs.
    const sz = Math.min(W * 0.52, H * 0.46, 380);
    const f = [1.08, 0.92, 0.96, 0.9];
    return [[0.32, 0.25], [0.72, 0.29], [0.3, 0.75], [0.7, 0.77]].slice(0, count).map(([cx, cy], i) => ({ x: cx * W, y: cy * H, sz: sz * f[i] }));
  }
  // podium: rank 1 in the middle
  if (mobile) {
    const sz = Math.min(W * 0.62, 280);
    return [[0.5, 0.27, 1], [0.27, 0.72, 0.82], [0.73, 0.72, 0.82]].slice(0, count).map(([cx, cy, k]) => ({ x: cx * W, y: cy * H, sz: sz * k }));
  }
  const base = Math.min(W * 0.31, H * 0.95, 400);
  return [[0.5, 0.48, 1.05], [0.23, 0.55, 0.88], [0.77, 0.55, 0.88]].slice(0, count).map(([cx, cy, k]) => ({ x: cx * W, y: cy * H, sz: base * k }));
}

function sizeStages() {
  const hero = $("#heroOrbs"), pod = $("#podium");
  const mobile = innerWidth < 700;
  hero.style.height = innerWidth < 900 ? `${Math.min(hero.clientWidth * 1.05, 640)}px` : "";
  pod.style.height = mobile ? `${Math.min(pod.clientWidth * 1.1, 600)}px` : "";
}

function paintHero() {
  const el = $("#heroOrbs");
  sizeStages();
  const pos = layout(el, 4, "hero");
  const snap = state.stocks;
  el.innerHTML = BIG_TECH.map((sym, i) => {
    const p = pos[i];
    const daily = snap?.daily?.[sym];
    const a = daily ? analyzeDaily(daily) : null;
    if (!a) {
      if (!state.stocksErr) return `<div class="orb skeleton" style="--hue:${HUE[sym]};--sz:${p.sz}px;left:${p.x - p.sz / 2}px;top:${p.y - p.sz / 2}px"><span class="o-tick">${sym}</span><span class="o-big"></span><span class="o-name">${STOCK_NAMES[sym]}</span></div>`;
      return orbHTML({ hue: HUE[sym], sz: p.sz, x: p.x, y: p.y, delay: i * 2.3, label: STOCK_NAMES[sym], tick: sym, big: "–", name: STOCK_NAMES[sym], line: "No data yet", go: "Open" });
    }
    const priceStr = F.price(a.price);
    const trendWord = { up: "Uptrend", down: "Downtrend", mixed: "No clear trend" }[a.trend];
    return orbHTML({
      hue: HUE[sym], sz: p.sz, x: p.x, y: p.y, delay: i * 2.3,
      label: `${STOCK_NAMES[sym]} ${priceStr}, ${F.change(a.ch1)} today. Open the full read.`,
      tick: sym, small: "$", big: priceStr, name: STOCK_NAMES[sym],
      line: `<span class="${F.dir(a.ch1)}">${F.change(a.ch1)}</span> today`,
      spark: daily.slice(-90).map((c) => c.c),
      tags: `${trendWord} · RSI ${a.rsi.toFixed(0)}`, go: "Open",
    });
  }).join("");
  $$(".orb:not(.skeleton)", el).forEach((b, i) => b.addEventListener("click", () => openDetail({ symbol: BIG_TECH[i], market: "stock", mode: "daily" })));
  const note = $("#heroNote");
  if (snap?.updated) {
    const last = Object.values(snap.daily)[0]?.slice(-1)[0];
    note.textContent = `Stock prices from ${snap.source}, ${usMarketStatus().open ? `updated ${F.ago(snap.updated)}` : `last close ${last ? new Date(last.t).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" }) : ""}`}`;
  } else if (state.stocksErr) note.textContent = "Stock data is warming up. It refreshes every 15 minutes during market hours.";
  fitOrbText(el);
}

// Shrink a price that's too wide for its orb.
function fitOrbText(root) {
  $$(".o-big", root).forEach((b) => {
    const orb = b.closest(".orb");
    const max = orb.clientWidth * 0.74;
    if (b.scrollWidth > max) b.style.fontSize = `${(parseFloat(getComputedStyle(b).fontSize) * max) / b.scrollWidth}px`;
  });
}

// ---------- radar ----------
function paintRadar() {
  const m = state.market;
  const list = state.radar[m];
  const err = m === "crypto" ? state.coinsErr : state.stocksErr;
  const pod = $("#podium"), rows = $("#radarList"), meta = $("#radarMeta");
  sizeStages();

  if (!list) {
    if (err) {
      pod.innerHTML = `<div class="msg"><div><p>${m === "crypto" ? "Couldn't reach Binance or Coinbase. Some networks block crypto exchanges." : "Stock data isn't available yet. It refreshes every 15 minutes during market hours."}</p><button class="btn ghost small" type="button" data-retry>Try again</button></div></div>`;
      $("[data-retry]", pod).addEventListener("click", () => { pod.innerHTML = ""; m === "crypto" ? refreshCoins() : refreshStocks(); paintRadar(); });
      rows.innerHTML = "";
      meta.textContent = "";
      return;
    }
    const pos = layout(pod, 3, "podium");
    pod.innerHTML = pos.map((p) => `<div class="orb skeleton" style="--hue:300;--sz:${p.sz}px;left:${p.x - p.sz / 2}px;top:${p.y - p.sz / 2}px"><span class="o-big"></span></div>`).join("");
    rows.innerHTML = Array.from({ length: 6 }, () => `<div class="row sk">${"<span></span>".repeat(8)}</div>`).join("");
    meta.textContent = m === "crypto" ? "Scanning the most traded coins..." : "Loading stocks...";
    return;
  }

  if (m === "crypto") meta.textContent = `Live from ${state.coinSource} · 5 minute candles · ${F.ago(new Date(state.coinsAt))}`;
  else {
    const us = usMarketStatus();
    const lastT = list[0]?.candles.slice(-1)[0]?.t;
    meta.textContent = us.open
      ? `${state.stocks.source} · about 15 min behind · updated ${F.ago(state.stocks.updated)}`
      : `${us.label}. Showing the last session${lastT ? ` (${new Date(lastT).toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" })})` : ""}.`;
  }

  const top = list.slice(0, 3);
  const pos = layout(pod, top.length, "podium");
  pod.innerHTML = top.map((x, i) => {
    const a = x.a, p = pos[i];
    const side = { long: "Long setup", short: "Short setup", wait: "Wait for it" }[a.bias];
    return orbHTML({
      hue: BIAS_HUE[a.bias], sz: p.sz, x: p.x, y: p.y, delay: i * 3.1,
      label: `${x.name}: score ${a.score}, ${side}. See the plan.`,
      tick: `#${i + 1} · ${x.symbol}`, big: String(a.score), name: x.name,
      line: `<span class="${a.bias === "long" ? "up" : a.bias === "short" ? "down" : ""}">${side}</span> · ${F.money(a.price)}`,
      tags: `${a.rvol.toFixed(1)}x vol · ${a.rangePct.toFixed(1)}% range · ${F.change(a.change, 1)}`,
      go: "See the plan",
    });
  }).join("");
  $$(".orb", pod).forEach((b, i) => b.addEventListener("click", () => openDetail(top[i])));

  rows.innerHTML = `<div class="row head" role="presentation"><span class="rk">#</span><span>Name</span><span>Price</span><span class="c-ch">Change</span><span class="c-vol">Volume</span><span class="c-range">Range</span><span>Setup</span><span class="c-score">Score</span></div>` +
    list.map((x, i) => {
      const a = x.a;
      return `<button class="row" type="button" role="listitem" data-i="${i}">
        <span class="rk">${i + 1}</span>
        <span class="nm"><b>${F.esc(x.symbol)}</b><span>${F.esc(x.name)}</span></span>
        <span class="num">${F.money(a.price)}</span>
        <span class="num c-ch ${F.dir(a.change)}">${F.change(a.change)}</span>
        <span class="num c-vol">${a.rvol.toFixed(1)}x</span>
        <span class="num c-range">${a.rangePct.toFixed(1)}%</span>
        <span><span class="chip ${a.bias}">${a.bias}</span></span>
        <span class="score c-score"><b>${a.score}</b><i style="--w:${a.score}%"></i></span>
      </button>`;
    }).join("");
  $$(".row[data-i]", rows).forEach((r) => r.addEventListener("click", () => openDetail(list[+r.dataset.i])));
  fitOrbText(pod);
}

$$(".seg [data-market]").forEach((b) => b.addEventListener("click", () => {
  state.market = b.dataset.market;
  $$(".seg [data-market]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
  paintRadar();
}));
$("#refresh").addEventListener("click", async () => {
  const btn = $("#refresh");
  btn.disabled = true;
  if (state.market === "crypto") await refreshCoins();
  else { await refreshStocks(); }
  btn.disabled = false;
});

// ---------- big tech cards ----------
function paintBig() {
  const el = $("#bigCards");
  const snap = state.stocks;
  el.innerHTML = WATCHLIST.map((sym) => {
    const daily = snap?.daily?.[sym];
    const a = daily ? analyzeDaily(daily) : null;
    if (!a) return `<div class="card ${state.stocksErr ? "" : "sk"}" style="--hue:${HUE[sym]}"><div class="c-top"><span class="c-tick">${sym}</span><span class="c-name">${STOCK_NAMES[sym]}</span></div><div class="c-price">${state.stocksErr ? "–" : "000.00"}</div><p class="c-read">${state.stocksErr ? "No data yet." : "Loading the daily read..."}</p></div>`;
    const closes = daily.slice(-120).map((c) => c.c);
    const ma = a.series.s50.slice(-120);
    const s1 = F.sparkPath(closes, 200, 54, ma), s2 = F.sparkPath(ma, 200, 54, closes);
    return `<button class="card" type="button" style="--hue:${HUE[sym]}" data-sym="${sym}" aria-label="${STOCK_NAMES[sym]}, open the full read">
      <div class="c-top"><span class="c-tick">${sym}</span><span class="chip ${a.trend}">${{ up: "Uptrend", down: "Downtrend", mixed: "Mixed" }[a.trend]}</span></div>
      <div class="c-price">${F.money(a.price)}</div>
      <div class="c-ch ${F.dir(a.ch1)}">${F.change(a.ch1)} <span class="flat">today</span> · <span class="${F.dir(a.ch21)}">${F.change(a.ch21, 1)}</span> <span class="flat">1M</span></div>
      <svg class="c-spark" viewBox="0 0 200 54" preserveAspectRatio="none" aria-hidden="true"><path class="ma" d="${s2.line}"/><path d="${s1.line}"/></svg>
      <p class="c-read">${F.esc(a.read)}</p>
    </button>`;
  }).join("");
  $$(".card[data-sym]", el).forEach((c) => c.addEventListener("click", () => openDetail({ symbol: c.dataset.sym, market: "stock", mode: "daily" })));
}

// ---------- detail sheet ----------
const dlg = $("#detail");
const chart = createChart($("#dCanvas"), $("#dTip"));
let current = null;

// Daily candles are stamped at midnight in the market's own zone, so show them in that zone.
const DAY_TZ = { stock: "America/New_York", crypto: "UTC" };
const timeFmt = (daily, market = "stock") => (t, full) => {
  const d = new Date(t);
  if (daily) return d.toLocaleDateString("en-US", { timeZone: DAY_TZ[market], month: "short", day: "numeric", ...(full ? { year: "numeric" } : {}) });
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return full ? `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${hm}` : hm;
};

async function getIntraday(item) {
  if (item.candles) return item.candles;
  if (item.market === "crypto") {
    const hit = state.coins?.find((c) => c.symbol === item.symbol);
    if (hit) return hit.candles;
    return loadCoinCandles(item.pair || `${item.symbol}USDT`, "5m", 1000);
  }
  if (keys.twelve) {
    try { return await twelveData(item.symbol, "5min", keys.twelve, 400); } catch (e) { console.warn(e); }
  }
  return state.stocks?.intraday?.[item.symbol] || null;
}

async function getDaily(item) {
  if (item.market === "crypto") return loadCoinCandles(item.pair || `${item.symbol}USDT`, "1d", 400);
  return state.stocks?.daily?.[item.symbol] || null;
}

async function openDetail(item) {
  const sym = item.symbol;
  const name = item.name || STOCK_NAMES[sym] || COIN_NAMES[sym] || sym;
  current = { ...item, name, mode: item.mode || "intraday" };
  $("#dKicker").textContent = `${sym} · ${item.market === "crypto" ? "COIN" : "STOCK"}`;
  $("#dTitle").textContent = name;
  $("#dBody").innerHTML = `<div class="thinking"><span class="flame"></span>Reading the chart...</div>`;
  $("#dLegend").innerHTML = "";
  $("#dPrice").textContent = ""; $("#dChange").textContent = "";
  if (!dlg.open) dlg.showModal();

  const hasDaily = item.market === "crypto" || !!state.stocks?.daily?.[sym];
  const hasIntra = item.market === "crypto" || !!state.stocks?.intraday?.[sym] || !!keys.twelve;
  const modes = $("#dModes");
  modes.innerHTML = hasDaily && hasIntra
    ? `<button role="tab" type="button" data-mode="intraday" aria-selected="${current.mode === "intraday"}">Day trade · 5m</button><button role="tab" type="button" data-mode="daily" aria-selected="${current.mode === "daily"}">Big picture · daily</button>`
    : "";
  if (!hasIntra) current.mode = "daily";
  if (!hasDaily) current.mode = "intraday";
  $$("[data-mode]", modes).forEach((b) => b.addEventListener("click", () => {
    current.mode = b.dataset.mode;
    $$("[data-mode]", modes).forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    renderDetail();
  }));
  renderDetail();
}

async function renderDetail() {
  const item = current;
  const token = (renderDetail.token = (renderDetail.token || 0) + 1);
  try {
    if (item.mode === "daily") {
      const candles = await getDaily(item);
      if (token !== renderDetail.token) return;
      const a = analyzeDaily(candles);
      if (!a) throw new Error("Not enough daily history for this one.");
      paintDaily(item, candles, a);
    } else {
      const candles = await getIntraday(item);
      if (token !== renderDetail.token) return;
      const a = candles && analyzeIntraday(candles, { market: item.market, quoteVolume: item.quoteVolume });
      if (!a) throw new Error("Not enough recent candles for this one.");
      if (Number.isFinite(item.change24h)) a.change = item.change24h;
      paintIntraday(item, candles, a);
    }
  } catch (e) {
    console.error(e);
    $("#dBody").innerHTML = `<p class="err">${F.esc(e.message || "Couldn't load this one.")}</p>`;
  }
}

function setHead(price, ch, label) {
  $("#dPrice").textContent = F.money(price);
  const c = $("#dChange");
  c.className = F.dir(ch);
  c.textContent = `${F.change(ch)} ${label}`;
}

function paintIntraday(item, candles, a) {
  setHead(a.price, a.change, item.market === "crypto" ? "24h" : "today");
  const n = item.market === "crypto" ? 144 : 156;
  const from = Math.max(0, candles.length - n);
  const view = candles.slice(from);
  chart.set({
    candles: view, plan: a.plan, timeFmt: timeFmt(false),
    lines: [
      { values: gapSessions(view, a.series.vw.slice(from), item.market), color: "#ffc46b", width: 1.6 },
      { values: a.series.e9.slice(from), color: "#ff79b0", width: 1.3 },
      { values: a.series.e21.slice(from), color: "#a48cff", width: 1.3 },
    ],
  });
  $("#dLegend").innerHTML = `<span><i style="background:#ffc46b"></i>VWAP</span><span><i style="background:#ff79b0"></i>9 EMA</span><span><i style="background:#a48cff"></i>21 EMA</span><span>5 minute candles</span>`;

  const P = a.plan;
  const d = (v) => F.change(((v - P.entry) / P.entry) * 100, 1);
  const word = { long: "LONG", short: "SHORT", wait: "WAIT" }[a.bias];
  const blurb = {
    long: "Trade with the buyers. Best entries come on a pullback into the zone, not a chase.",
    short: "Sellers are in control. Look to short a bounce into the zone.",
    wait: "No edge right now. Let price pick a side first.",
  }[a.bias];

  let planHTML;
  if (a.bias === "wait") {
    planHTML = `<div class="levels">
      <div class="lv"><span>Long if it breaks above</span><b>${F.money(P.above)}</b></div>
      <div class="lv"><span>Short if it breaks below</span><b>${F.money(P.below)}</b></div>
    </div>`;
  } else {
    planHTML = `<div class="levels">
      <div class="lv entry"><span>Entry zone</span><b>${F.price(P.entryLo)} – ${F.price(P.entryHi)}</b></div>
      <div class="lv stop"><span>Stop</span><b>${F.price(P.stop)}</b><small>${d(P.stop)}</small></div>
      <div class="lv t"><span>Target 1 · 1.5R</span><b>${F.price(P.t1)}</b><small>${d(P.t1)}</small></div>
      <div class="lv t"><span>Target 2 · 3R</span><b>${F.price(P.t2)}</b><small>${d(P.t2)}</small></div>
    </div>
    <div class="sizer">
      <label>Account size ($)<input type="number" inputmode="decimal" min="0" step="any" id="szAcct"></label>
      <label>Risk per trade (%)<input type="number" inputmode="decimal" min="0" max="100" step="0.25" id="szRisk"></label>
      <p class="sizer-out" id="szOut"></p>
    </div>`;
  }

  const bt = a.backtest;
  let btHTML = "";
  if (a.bias !== "wait") {
    btHTML = bt.n
      ? `<p class="bt">On these candles the same ${a.bias} signal fired <b>${bt.n} time${bt.n === 1 ? "" : "s"}</b>: ${bt.wins} won, ${bt.losses} lost, average <b>${bt.avgR >= 0 ? "+" : ""}${bt.avgR.toFixed(2)}R</b>. ${bt.n < 8 ? "Small sample, so don't lean on it." : bt.avgR < 0 ? "It's been losing here lately. Be careful." : "Past results aren't a promise."}</p>`
      : `<p class="bt">This signal hasn't fired enough on these candles to test it.</p>`;
  }

  $("#dBody").innerHTML = `
    <section class="panel">
      <h4>The setup</h4>
      <div class="call"><span class="big ${a.bias}">${word}</span><p>Score <b>${a.score}</b>/100<br>${blurb}</p></div>
      ${planHTML}
    </section>
    <section class="panel">
      <h4>Why</h4>
      <ul class="why">${a.reasons.map((r) => `<li>${F.esc(r)}</li>`).join("")}${a.warnings.map((r) => `<li class="warn">${F.esc(r)}</li>`).join("")}</ul>
      ${btHTML}
      <button class="btn ghost small ask-this" type="button" id="askThis"><span class="flame"></span>Ask Wick about ${F.esc(item.symbol)}</button>
    </section>`;

  if (a.bias !== "wait") wireSizer(a, item.symbol);
  $("#askThis").addEventListener("click", () => openChat(`Give me your take on ${item.symbol} (${item.market === "crypto" ? "coin" : "stock"}) for a day trade right now. Check the news too.`));
}

// VWAP restarts each session; break the line there instead of drawing a cliff.
function gapSessions(candles, values, market) {
  const key = market === "stock" ? nyDay : utcDay;
  return values.map((v, i) => (i > 0 && key(candles[i].t) !== key(candles[i - 1].t) ? NaN : v));
}

function wireSizer(a, sym) {
  const acct = $("#szAcct"), risk = $("#szRisk"), out = $("#szOut");
  acct.value = localStorage.getItem("wick.acct") || "1000";
  risk.value = localStorage.getItem("wick.risk") || "1";
  const P = a.plan;
  const calc = () => {
    const A = parseFloat(acct.value), R = parseFloat(risk.value);
    localStorage.setItem("wick.acct", acct.value); localStorage.setItem("wick.risk", risk.value);
    if (!(A > 0) || !(R > 0)) { out.textContent = "Enter your account size and how much of it you'll risk."; return; }
    const riskDollars = (A * R) / 100;
    let units = riskDollars / P.risk;
    let value = units * P.entry;
    let capped = false;
    if (value > A) { units = A / P.entry; value = A; capped = true; }
    const lose = units * P.risk;
    const verb = P.side === "long" ? "Buy" : "Short";
    out.innerHTML = `${verb} <b>${F.qty(units)} ${F.esc(sym)}</b> (about ${F.money(value)}). If it hits the stop you lose <b>${F.money(lose)}</b>. Target 1 pays about <b>${F.money(lose * 1.5)}</b>.` +
      (capped ? " That's all your cash, so your real risk is smaller than you set. Don't use leverage to make up the difference." : "") +
      (R > 2 ? " Over 2% a trade is a lot. Most pros risk 1% or less." : "");
  };
  acct.addEventListener("input", calc); risk.addEventListener("input", calc);
  calc();
}

function paintDaily(item, candles, a) {
  setHead(a.price, a.ch1, "today");
  const n = 140, from = Math.max(0, candles.length - n);
  chart.set({
    candles: candles.slice(from), plan: null, timeFmt: timeFmt(true, item.market),
    lines: [
      { values: a.series.s50.slice(from), color: "#ff79b0", width: 1.5 },
      { values: a.series.s200.slice(from), color: "#a48cff", width: 1.5 },
    ],
  });
  $("#dLegend").innerHTML = `<span><i style="background:#ff79b0"></i>50 day average</span><span><i style="background:#a48cff"></i>200 day average</span><span>Daily candles</span>`;
  const pos = Math.max(0, Math.min(100, ((a.price - a.lo52) / (a.hi52 - a.lo52 || 1)) * 100));
  const why = [];
  if (Number.isFinite(a.sma50)) why.push(`${F.change(((a.price - a.sma50) / a.sma50) * 100, 1)} from its 50 day average.`);
  if (Number.isFinite(a.sma200)) why.push(a.sma50 > a.sma200 ? "The 50 day is above the 200 day. The long-term trend is up." : "The 50 day is under the 200 day. The long-term trend is down.");
  why.push(a.rsi > 70 ? `RSI ${a.rsi.toFixed(0)}: overbought. Pullbacks get likely from here.` : a.rsi < 30 ? `RSI ${a.rsi.toFixed(0)}: oversold. Bounces happen, but don't catch a falling knife.` : `RSI ${a.rsi.toFixed(0)}: room to run either way.`);
  why.push(`It moves about ${a.atrPct.toFixed(1)}% on a normal day.`);
  const trendWord = { up: "UPTREND", down: "DOWNTREND", mixed: "MIXED" }[a.trend];
  const cls = { up: "long", down: "short", mixed: "wait" }[a.trend];
  $("#dBody").innerHTML = `
    <section class="panel">
      <h4>The read</h4>
      <div class="call"><span class="big ${cls}">${trendWord}</span><p>${F.esc(a.read)}</p></div>
      <div class="stats">
        <div class="lv"><span>1 day</span><b class="${F.dir(a.ch1)}">${F.change(a.ch1, 1)}</b></div>
        <div class="lv"><span>1 week</span><b class="${F.dir(a.ch5)}">${F.change(a.ch5, 1)}</b></div>
        <div class="lv"><span>1 month</span><b class="${F.dir(a.ch21)}">${F.change(a.ch21, 1)}</b></div>
        <div class="lv"><span>3 months</span><b class="${F.dir(a.ch63)}">${F.change(a.ch63, 1)}</b></div>
      </div>
      <div class="range52"><div class="track"><span class="dot" style="left:${pos}%"></span></div>
        <div class="ends"><span>52w low ${F.price(a.lo52)}</span><span>${F.change(a.offHigh, 1)} from high</span><span>high ${F.price(a.hi52)}</span></div></div>
      <div class="levels" style="margin-top:14px">
        <div class="lv t"><span>Support</span><b>${F.price(a.support)}</b></div>
        <div class="lv stop"><span>Resistance</span><b>${F.price(a.resistance)}</b></div>
      </div>
    </section>
    <section class="panel">
      <h4>Why</h4>
      <ul class="why">${why.map((w, i) => `<li class="${(i === 2 && (a.rsi > 70 || a.rsi < 30)) || (i === 1 && a.sma50 < a.sma200) ? "warn" : ""}">${F.esc(w)}</li>`).join("")}</ul>
      <button class="btn ghost small ask-this" type="button" id="askThis"><span class="flame"></span>Ask Wick about ${F.esc(item.symbol)}</button>
    </section>`;
  $("#askThis").addEventListener("click", () => openChat(`What's your take on ${item.symbol} right now? Is it a buy, or should I wait? Check the latest news.`));
}

// ---------- dialogs ----------
for (const d of $$("dialog")) {
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  $$("[data-close]", d).forEach((b) => b.addEventListener("click", () => d.close()));
}

// ---------- keys ----------
const keysDlg = $("#keys");
let afterKeys = null;
function openKeys(reason) {
  $("#kAnthropic").value = keys.anthropic;
  $("#kTwelve").value = keys.twelve;
  $("#kSaved").textContent = "";
  $("#kIntro").textContent = reason || "Wick works without any keys. Add one only for the parts that need it. Keys are saved in this browser only and sent only to that company, only when you press a button that uses them.";
  keysDlg.showModal();
}
$("#keysBtn").addEventListener("click", () => { afterKeys = null; openKeys(); });
$("#kForm").addEventListener("submit", (e) => {
  e.preventDefault();
  keys.save({ anthropic: $("#kAnthropic").value, twelve: $("#kTwelve").value });
  $("#kSaved").textContent = "Saved in this browser.";
  setTimeout(() => { keysDlg.close(); const f = afterKeys; afterKeys = null; if (f && keys.anthropic) f(); }, 500);
});
$("#kForget").addEventListener("click", () => {
  keys.forget();
  $("#kAnthropic").value = ""; $("#kTwelve").value = "";
  $("#kSaved").textContent = "Keys removed from this browser.";
});
function needKey(then, why) {
  afterKeys = then;
  openKeys(why);
}

// ---------- read a chart ----------
let upload = null;
const drop = $("#drop"), fileIn = $("#file");
drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileIn.click(); } });
fileIn.addEventListener("change", () => fileIn.files[0] && takeImage(fileIn.files[0]));
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault(); drop.classList.remove("over");
  const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith("image/"));
  if (f) takeImage(f);
});
addEventListener("paste", (e) => {
  if (document.querySelector("dialog[open]")) return;
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/"));
  if (f) { takeImage(f); $("#read").scrollIntoView({ behavior: "smooth" }); }
});

async function takeImage(file) {
  if (file.size > 20e6) { $("#readOut").innerHTML = `<p class="err">That image is over 20 MB. Try a smaller screenshot.</p>`; return; }
  try {
    const bmp = await createImageBitmap(file);
    const max = 1568;
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    const url = cv.toDataURL("image/jpeg", 0.9);
    upload = { base64: url.split(",")[1], mediaType: "image/jpeg", url };
    const img = $("#preview");
    img.src = url; img.hidden = false; $("#dropEmpty").hidden = true;
    $("#readBtn").disabled = false;
    $("#readOut").innerHTML = "";
  } catch (e) {
    $("#readOut").innerHTML = `<p class="err">Couldn't open that image. Try a PNG or JPG.</p>`;
  }
}

$("#readBtn").addEventListener("click", doRead);
async function doRead() {
  if (!upload) return;
  if (!keys.anthropic) return needKey(doRead, "Reading a chart uses Claude, so it needs your Anthropic API key. It's saved in this browser only and sent only to Anthropic when you press Read.");
  const out = $("#readOut"), btn = $("#readBtn");
  btn.disabled = true;
  out.innerHTML = `<div class="result"><div class="thinking"><span class="flame"></span>Claude is reading your chart. This takes about 20 seconds.</div></div>`;
  try {
    const r = await readChart({ base64: upload.base64, mediaType: upload.mediaType, note: $("#note").value.trim() });
    out.innerHTML = resultHTML(r);
  } catch (e) {
    console.error(e);
    out.innerHTML = `<div class="result"><p class="err">${F.esc(friendlyError(e))}</p></div>`;
    if (e instanceof NeedKey || e?.status === 401) needKey(doRead);
  } finally {
    btn.disabled = false;
  }
}

function resultHTML(r, sample) {
  if (r.not_a_chart) return `<div class="result"><p class="r-sum">${F.esc(r.summary || "That doesn't look like a price chart. Try a screenshot of candles or a line chart.")}</p></div>`;
  const conf = Math.max(0, Math.min(100, Math.round(r.confidence || 0)));
  const word = { long: "Long", short: "Short", wait: "Wait" }[r.call] || "Wait";
  const li = (arr) => (arr || []).map((x) => `<li>${F.esc(x)}</li>`).join("") || "<li>Nothing clear.</li>";
  return `<div class="result">
    ${sample ? `<span class="r-sample">Sample · built from Wick's own numbers on ${F.esc(r.symbol)}, not from Claude</span>` : ""}
    <div class="r-top">
      <span class="r-call ${r.call}">${word}</span>
      <div class="r-conf"><span>Confidence ${conf}%${r.symbol && r.symbol !== "Unknown" ? ` · ${F.esc(r.symbol)}` : ""}${r.timeframe && r.timeframe !== "Unknown" ? ` · ${F.esc(r.timeframe)}` : ""}</span><div class="meter"><i style="--w:${conf}%"></i></div></div>
    </div>
    <p class="r-sum">${F.esc(r.summary)}</p>
    <div class="r-grid">
      <div class="r-box"><h4>What I see</h4><ul><li>${F.esc(r.trend)}</li>${(r.patterns || []).map((x) => `<li>${F.esc(x)}</li>`).join("")}</ul></div>
      <div class="r-box"><h4>The plan</h4><ul><li><b>Entry</b> ${F.esc(r.plan?.entry)}</li><li><b>Stop</b> ${F.esc(r.plan?.stop)}</li>${(r.plan?.targets || []).map((t, i) => `<li><b>Target ${i + 1}</b> ${F.esc(t)}</li>`).join("")}</ul></div>
      <div class="r-box"><h4>Key levels</h4><ul>${(r.levels || []).map((l) => `<li><b>${F.esc(l.price)}</b> ${F.esc(l.label)}</li>`).join("") || "<li>None clear.</li>"}</ul></div>
    </div>
    <div class="r-grid">
      <div class="r-box"><h4>Wrong if</h4><ul><li>${F.esc(r.invalidation)}</li></ul></div>
      <div class="r-box" style="grid-column:span 2"><h4>Keep in mind</h4><ul>${li(r.caveats)}</ul></div>
    </div>
    <p class="r-note">A read of one picture, not a prediction. Size small and use the stop.</p>
  </div>`;
}

$("#sampleBtn").addEventListener("click", async () => {
  const out = $("#readOut");
  if (!state.radar.crypto) { out.innerHTML = `<div class="result"><div class="thinking"><span class="flame"></span>Loading live coins for the sample...</div></div>`; await refreshCoins(); }
  const x = state.radar.crypto?.find((c) => c.symbol === "BTC") || state.radar.crypto?.[0];
  if (!x) { out.innerHTML = `<div class="result"><p class="err">Couldn't load a sample right now.</p></div>`; return; }
  const a = x.a, P = a.plan;
  // Draw the sample chart into the drop zone so it looks like an upload.
  const cv = document.createElement("canvas");
  cv.style.cssText = "position:fixed;left:-9999px;width:900px;height:520px";
  document.body.appendChild(cv);
  const ch = createChart(cv, null);
  const from = Math.max(0, x.candles.length - 120);
  ch.set({ candles: x.candles.slice(from), plan: null, timeFmt: timeFmt(false), lines: [{ values: gapSessions(x.candles.slice(from), a.series.vw.slice(from), "crypto"), color: "#ffc46b", width: 1.6 }] });
  const url = cv.toDataURL("image/png");
  cv.remove();
  const img = $("#preview"); img.src = url; img.hidden = false; $("#dropEmpty").hidden = true;
  upload = null; $("#readBtn").disabled = true;
  const lv = P.side === "wait"
    ? [{ label: "Range top", price: F.price(P.above) }, { label: "Range bottom", price: F.price(P.below) }]
    : [{ label: "VWAP", price: F.price(a.vwap) }, { label: "Stop", price: F.price(P.stop) }, { label: "Target", price: F.price(P.t1) }];
  out.innerHTML = resultHTML({
    symbol: `${x.symbol}/USDT`, timeframe: "5m", call: a.bias, confidence: Math.round(a.score * 0.7),
    summary: `${x.name} is ${a.bias === "long" ? "trending up above VWAP" : a.bias === "short" ? "trending down below VWAP" : "chopping around VWAP"}. ${a.bias === "wait" ? "No clean side yet, so I'd wait." : `I'd look for a ${a.bias} on a pullback into the zone, not a chase.`}`,
    trend: `Range ${a.rangePct.toFixed(1)}% over 24h, volume ${a.rvol.toFixed(1)}x normal, RSI ${a.rsi.toFixed(0)}.`,
    patterns: [...a.reasons.slice(0, 2)],
    levels: lv,
    plan: P.side === "wait"
      ? { entry: `Wait for a break above ${F.price(P.above)} or below ${F.price(P.below)}`, stop: "Back inside the range", targets: [] }
      : { entry: `${F.price(P.entryLo)} to ${F.price(P.entryHi)}`, stop: F.price(P.stop), targets: [F.price(P.t1), F.price(P.t2)] },
    invalidation: P.side === "wait" ? "A strong close outside the range with volume." : `A 5 minute close ${P.side === "long" ? "below" : "above"} ${F.price(P.stop)}.`,
    caveats: [...a.warnings.slice(0, 2), "Upload your own chart with a key added to get Claude's real read."],
  }, true);
});

// ---------- Ask Wick ----------
const chatDlg = $("#chat");
const log = $("#cLog");
const compactSetup = (x) => ({
  symbol: x.symbol, name: x.name, price: +x.a.price.toPrecision(6), change_pct: +x.a.change.toFixed(2), score: x.a.score, bias: x.a.bias,
  rel_volume: +x.a.rvol.toFixed(2), range_pct: +x.a.rangePct.toFixed(2), rsi: +x.a.rsi.toFixed(1),
});
const agentTools = {
  async scan_market({ market }) {
    if (market === "crypto") { if (!state.radar.crypto || Date.now() - state.coinsAt > 120000) await refreshCoins(); }
    else if (!state.radar.stock) await refreshStocks();
    const list = state.radar[market];
    if (!list) throw new Error(`${market} data is unavailable right now`);
    return {
      as_of: market === "crypto" ? new Date(state.coinsAt).toISOString() : state.stocks?.updated?.toISOString(),
      note: market === "stock" ? usMarketStatus().label : "crypto trades 24/7",
      top: list.slice(0, 10).map(compactSetup),
    };
  },
  async get_setup({ symbol, market }) {
    const sym = String(symbol).toUpperCase().replace(/[-/]?USDT?$/, "");
    const item = { symbol: sym, market, name: (market === "crypto" ? COIN_NAMES : STOCK_NAMES)[sym] || sym };
    const hit = state.radar[market]?.find((x) => x.symbol === sym);
    const candles = hit?.candles || await getIntraday(item);
    if (!candles) throw new Error(`No intraday data for ${sym}. Wick's stock list is: ${Object.keys(state.stocks?.intraday || {}).join(", ")}`);
    const a = analyzeIntraday(candles, { market, quoteVolume: hit?.quoteVolume });
    if (!a) throw new Error(`Not enough candles for ${sym}`);
    if (hit && Number.isFinite(hit.change24h)) a.change = hit.change24h;
    const round = (v) => (Number.isFinite(v) ? +v.toPrecision(6) : null);
    const plan = Object.fromEntries(Object.entries(a.plan).map(([k, v]) => [k, typeof v === "number" ? round(v) : v]));
    let daily = null;
    const dc = market === "stock" ? state.stocks?.daily?.[sym] : null;
    if (dc) { const d = analyzeDaily(dc); daily = { trend: d.trend, read: d.read, sma50: round(d.sma50), sma200: round(d.sma200), rsi: +d.rsi.toFixed(1), off_52w_high_pct: +d.offHigh.toFixed(1) }; }
    return {
      symbol: sym, market, price: round(a.price), change_pct: +a.change.toFixed(2), score: a.score, bias: a.bias,
      vwap: round(a.vwap), ema9: round(a.ema9), ema21: round(a.ema21), rsi: +a.rsi.toFixed(1), atr_pct_5m: +a.atrPct.toFixed(3),
      rel_volume: +a.rvol.toFixed(2), range_pct: +a.rangePct.toFixed(2), plan, reasons: a.reasons, warnings: a.warnings,
      backtest: { signals: a.backtest.n, wins: a.backtest.wins, losses: a.backtest.losses, avg_r: Number.isFinite(a.backtest.avgR) ? +a.backtest.avgR.toFixed(2) : null, rule: "enter next bar, stop 1.2 ATR, target 1.5R, max 3 hours" },
      last_candle: new Date(candles[candles.length - 1].t).toISOString(), daily,
    };
  },
  async get_big_tech() {
    if (!state.stocks) await refreshStocks();
    if (!state.stocks) throw new Error("Stock data unavailable");
    return WATCHLIST.map((s) => {
      const c = state.stocks.daily[s];
      const d = c && analyzeDaily(c);
      if (!d) return { symbol: s, error: "no data" };
      return {
        symbol: s, name: STOCK_NAMES[s], price: +d.price.toFixed(2), ch_1d: +d.ch1.toFixed(2), ch_1w: +d.ch5.toFixed(2), ch_1m: +d.ch21.toFixed(2), ch_3m: +d.ch63.toFixed(2),
        trend: d.trend, rsi: +d.rsi.toFixed(1), sma50: +d.sma50.toFixed(2), sma200: Number.isFinite(d.sma200) ? +d.sma200.toFixed(2) : null,
        off_52w_high_pct: +d.offHigh.toFixed(1), support: +d.support.toFixed(2), resistance: +d.resistance.toFixed(2), last_close: new Date(c[c.length - 1].t).toISOString().slice(0, 10),
      };
    });
  },
};
const agent = createAgent(agentTools, { onTool: (label) => addLine("msg-tool", label) });

function addLine(cls, text, html) {
  const d = document.createElement("div");
  d.className = cls;
  if (html) d.innerHTML = html; else d.textContent = text;
  log.appendChild(d);
  log.scrollTop = log.scrollHeight;
  return d;
}

function openChat(prefill) {
  if (!chatDlg.open) chatDlg.showModal();
  if (prefill) { $("#cInput").value = prefill; send(); }
  else $("#cInput").focus();
}
$("#askFab").addEventListener("click", () => openChat());
$$("#cChips button").forEach((b) => b.addEventListener("click", () => { $("#cInput").value = b.textContent; send(); }));
$("#cForm").addEventListener("submit", (e) => { e.preventDefault(); send(); });
$("#cInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
$("#cInput").addEventListener("input", (e) => { e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`; });

async function send() {
  const input = $("#cInput");
  const text = input.value.trim();
  if (!text || agent.busy) return;
  if (!keys.anthropic) {
    chatDlg.close();
    return needKey(() => openChat(text), "Ask Wick runs on Claude, so it needs your Anthropic API key. It's saved in this browser only and sent only to Anthropic when you ask something.");
  }
  input.value = ""; input.style.height = "auto";
  $(".c-hello")?.remove();
  addLine("msg-u", text);
  const wait = addLine("thinking", "", `<span class="flame"></span>Thinking...`);
  try {
    const answer = await agent.ask(text);
    wait.remove();
    addLine("msg-a", "", renderMarkdown(answer));
  } catch (e) {
    console.error(e);
    wait.remove();
    addLine("msg-a err", friendlyError(e));
  }
}

// ---------- nav highlight ----------
const io = new IntersectionObserver((ents) => {
  for (const en of ents) if (en.isIntersecting) $$(".nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === `#${en.target.id}`));
}, { rootMargin: "-45% 0px -50% 0px" });
$$("main section[id]").forEach((s) => io.observe(s));

// ---------- go ----------
let rz;
addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { paintHero(); paintRadar(); }, 150); });
paintHero(); paintRadar(); paintBig();
refreshStocks();
refreshCoins();
setInterval(() => { if (!document.hidden && state.coins) refreshCoins(); }, 90000);
setInterval(() => { if (!document.hidden) { resetStockSnapshot(); refreshStocks(); } }, 300000);
