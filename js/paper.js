// Paper trading. Fake money, real prices. Everything lives in this browser's
// localStorage; nothing here can reach a broker or touch real money.
import * as F from "./fmt.js";

const KEY = "tape.paper";
const START = 10000;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function fresh() { return { v: 1, start: START, cash: START, open: [], closed: [], n: 0 }; }
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.v === 1 && Array.isArray(s.open) && Array.isArray(s.closed)) return s;
  } catch {}
  return fresh();
}
let book = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(book));

// d = { list(): [{symbol, name, market, candles, a}], usOpen(): bool, onRefresh? }
let D = null;
let pick = null; // the item the ticket is on
let side = "long";
let chosen = false; // has the user picked a ticker themselves?
const usd = (x) => "$" + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dirOf = (s) => (s === "long" ? 1 : -1);
const pnlOf = (p, px) => (px - p.entry) * p.qty * dirOf(p.side);
const rOf = (p, px) => ((px - p.entry) * dirOf(p.side)) / Math.abs(p.entry - p.stop);

function findItem(sym, market) { return D.list().find((x) => x.symbol === sym && x.market === market) || null; }
function equity() {
  let eq = book.cash;
  for (const p of book.open) {
    const it = findItem(p.sym, p.market);
    eq += p.qty * p.entry + pnlOf(p, it ? it.a.price : p.entry);
  }
  return eq;
}

// ---------- the order ticket ----------
function defaults(it) {
  const a = it.a, P = a.plan;
  const s = a.bias === "wait" ? side : a.bias;
  let stop, target;
  if (a.bias === s && P.stop && (a.price - P.stop) * dirOf(s) > 0) {
    // Tape's stop, and a target worth at least 1.5x the risk from where you'd fill now
    stop = P.stop;
    const need = a.price + dirOf(s) * 1.5 * Math.abs(a.price - stop);
    target = (P.t1 - need) * dirOf(s) >= 0 ? P.t1 : need;
  }
  else {
    const risk = Math.max(a.atr * 1.2, a.price * 0.002);
    stop = a.price - dirOf(s) * risk; target = a.price + dirOf(s) * risk * 1.5;
  }
  return { side: s, stop, target };
}

function setPick(it) {
  pick = it;
  if (!it) return;
  const d = defaults(it);
  side = d.side;
  $("#pStop").value = round(d.stop);
  $("#pTarget").value = round(d.target);
  paintTicket();
}
const round = (x) => (x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(3) : x.toPrecision(4));

function calc() {
  if (!pick) return null;
  const px = pick.a.price;
  const stop = parseFloat($("#pStop").value), target = parseFloat($("#pTarget").value);
  const riskPct = parseFloat($("#pRisk").value);
  const dir = dirOf(side);
  const errs = [], warns = [];
  if (pick.market === "stock" && !D.usOpen()) errs.push("The US market is closed, so stock orders can't fill. Practice on coins now, or come back 9:30 to 4 New York time on a weekday.");
  if (!(stop > 0)) errs.push("Every trade needs a stop. Put in the price where you're wrong.");
  else if ((px - stop) * dir <= 0) errs.push(side === "long" ? "On a long, the stop goes below the price." : "On a short, the stop goes above the price.");
  if (!(target > 0)) errs.push("Set a target, the price where you take profit.");
  else if ((target - px) * dir <= 0) errs.push(side === "long" ? "On a long, the target goes above the price." : "On a short, the target goes below the price.");
  if (!(riskPct > 0)) errs.push("Pick how much of the account to risk, like 1%.");
  const eq = equity();
  if (errs.length) return { errs, warns, px };

  const perUnit = Math.abs(px - stop);
  let riskUsd = (eq * riskPct) / 100;
  let qty = riskUsd / perUnit;
  let capped = false;
  if (qty * px > book.cash) { qty = book.cash / px; capped = true; riskUsd = qty * perUnit; }
  const rr = Math.abs(target - px) / perUnit;
  const stopPct = (perUnit / px) * 100;

  if (capped) warns.push(`You only have ${usd(book.cash)} free, so this is capped there. Your real risk is ${((riskUsd / eq) * 100).toFixed(2)}%, not ${riskPct}%. No leverage here, on purpose.`);
  if (riskPct > 2) warns.push(`${riskPct}% is a lot for one trade. Five losers in a row at that size and you're down ${(100 - 100 * (1 - riskPct / 100) ** 5).toFixed(0)}%. Pros stay at 1 to 2%.`);
  if (rr < 1.49) warns.push(`The target only pays ${rr.toFixed(1)}x what the stop costs. Below 1.5 you need to win most of your trades just to break even.`);
  if (stopPct < 0.15) warns.push("That stop is so tight normal wiggle will hit it.");
  const a = pick.a;
  if (a.bias === "wait") warns.push("Tape says wait on this one: no clean side, so it's close to a coin flip.");
  else if (a.bias !== side) warns.push(`You're going ${side} but Tape reads it as a ${a.bias}. Trading against the trend is harder.`);
  if (book.cash < 1) return { errs: ["No free cash. Close a position or reset the account."], warns: [], px };
  return { errs, warns, px, stop, target, qty, riskUsd, rr, stopPct, riskPct: (riskUsd / eq) * 100 };
}

function paintTicket() {
  const out = $("#pCoach"), btn = $("#pPlace");
  $$("#pSide button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.side === side)));
  if (!pick) { out.innerHTML = `<p class="coach-line">Loading live prices...</p>`; btn.disabled = true; return; }
  const a = pick.a;
  $("#pPx").textContent = F.money(a.price);
  const word = { long: "Long", short: "Short", wait: "Wait" }[a.bias];
  $("#pRead").className = `chip ${a.bias}`; $("#pRead").textContent = `Tape: ${word} · ${a.score}`;
  const c = calc();
  btn.disabled = !c || c.errs.length > 0;
  btn.textContent = `Paper ${side === "long" ? "buy" : "short"} ${pick.symbol}`;
  if (!c) return;
  if (c.errs.length) { out.innerHTML = c.errs.map((e) => `<p class="coach-line bad">${F.esc(e)}</p>`).join(""); return; }
  const unit = pick.market === "crypto" ? pick.symbol : "shares";
  out.innerHTML = `
    <p class="coach-line">You're risking <b>${usd(c.riskUsd)}</b> (${c.riskPct.toFixed(2)}% of the account). The stop is ${c.stopPct.toFixed(2)}% away, so you ${side === "long" ? "buy" : "short"} <b>${F.qty(c.qty)} ${F.esc(unit)}</b>, a ${usd(c.qty * c.px)} position.</p>
    <p class="coach-line">Hit the target and you make <b class="up">${usd(c.riskUsd * c.rr)}</b> (${c.rr.toFixed(1)}R). Hit the stop and you lose <b class="down">${usd(c.riskUsd)}</b> (1R).</p>
    ${c.warns.map((w) => `<p class="coach-line warn">${F.esc(w)}</p>`).join("")}`;
}

function place() {
  const c = calc();
  if (!c || c.errs.length) return;
  const it = pick;
  book.n += 1;
  book.open.push({
    id: book.n, sym: it.symbol, name: it.name, market: it.market, side, qty: c.qty, entry: c.px, stop: c.stop, target: c.target,
    at: Date.now(), riskPct: c.riskPct, rr: c.rr, bias: it.a.bias, score: it.a.score,
  });
  book.cash -= c.qty * c.px;
  save();
  paintBook();
  flash(`Filled: ${side === "long" ? "bought" : "shorted"} ${F.qty(c.qty)} ${it.symbol} at ${F.price(c.px)}.`);
}

function flash(text) {
  const el = $("#pFlash");
  el.textContent = text; el.hidden = false;
  clearTimeout(flash.t); flash.t = setTimeout(() => { el.hidden = true; }, 4000);
}

// ---------- closing and grading ----------
function close(p, px, why) {
  book.open = book.open.filter((x) => x !== p);
  const pnl = pnlOf(p, px), r = rOf(p, px);
  book.cash += p.qty * p.entry + pnl;
  book.closed.unshift({ ...p, exit: px, exitAt: Date.now(), pnl, r, why });
  book.closed = book.closed.slice(0, 200);
  save();
}

function grade(t) {
  const out = [];
  if (t.why === "target") out.push([true, "Hit your target. That's the plan working."]);
  else if (t.why === "stop") out.push([true, "Stopped out. A small loss you planned for is a good loss."]);
  else if (t.r > 0) out.push([t.r >= 1, t.r >= 1 ? `Closed early at +${t.r.toFixed(1)}R. Fine if something changed.` : `Took profit early at +${t.r.toFixed(1)}R. Cutting winners short is how a good win rate still loses money.`]);
  else out.push([false, `Closed at ${t.r.toFixed(1)}R before the stop. If the plan was still valid, let the stop do its job.`]);
  out.push(t.riskPct <= 2.05 ? [true, `Risked ${t.riskPct.toFixed(1)}%.`] : [false, `Risked ${t.riskPct.toFixed(1)}%. Keep it at 1 to 2%.`]);
  out.push(t.rr >= 1.49 ? [true, `Target paid ${t.rr.toFixed(1)}x the risk.`] : [false, `Target only paid ${t.rr.toFixed(1)}x the risk. Aim for 1.5 or more.`]);
  if (t.bias === t.side) out.push([true, "Traded with Tape's read."]);
  else if (t.bias === "wait") out.push([false, "Tape said wait. You took a coin flip."]);
  else out.push([false, `Went ${t.side} against a ${t.bias} read.`]);
  return out;
}

// Called whenever new prices land. Uses the candles printed since entry, so a
// stop or target that was touched between refreshes still counts. Stop first.
export function tick() {
  if (!D) return;
  let changed = false;
  for (const p of [...book.open]) {
    const it = findItem(p.sym, p.market);
    if (!it) continue;
    const dir = dirOf(p.side);
    // candles that opened after the fill, then the latest price
    const bars = it.candles.filter((c) => c.t >= p.at).map((c) => ({ lo: dir > 0 ? c.l : c.h, hi: dir > 0 ? c.h : c.l }));
    bars.push({ lo: it.a.price, hi: it.a.price });
    for (const b of bars) {
      if ((b.lo - p.stop) * dir <= 0) { close(p, p.stop, "stop"); changed = true; break; }
      if ((b.hi - p.target) * dir >= 0) { close(p, p.target, "target"); changed = true; break; }
    }
  }
  if (changed) flash("A stop or target was hit. Check the journal.");
  // keep the ticket's item fresh
  const best = (D.usOpen() ? D.list()[0] : D.list().find((x) => x.market === "crypto")) || D.list()[0];
  if (pick && (chosen || pick.market === best?.market)) pick = findItem(pick.symbol, pick.market) || pick;
  else if (best) setPick(best);
  paintSelect();
  paintTicket();
  paintBook();
}

// ---------- painting ----------
function paintSelect() {
  const sel = $("#pSym");
  const list = D.list();
  const key = (x) => `${x.market}:${x.symbol}`;
  const want = pick ? key(pick) : "";
  const groups = [["crypto", "Coins"], ["stock", "Stocks"]].map(([m, label]) => {
    const xs = list.filter((x) => x.market === m);
    return xs.length ? `<optgroup label="${label}">${xs.map((x) => `<option value="${key(x)}">${F.esc(x.symbol)} · ${F.esc(x.name)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  if (sel.dataset.sig !== groups) { sel.innerHTML = groups; sel.dataset.sig = groups; }
  sel.value = want;
}

function paintBook() {
  const eq = equity();
  const tot = eq - book.start;
  const wins = book.closed.filter((t) => t.pnl > 0).length;
  const n = book.closed.length;
  const avgR = n ? book.closed.reduce((s, t) => s + t.r, 0) / n : 0;
  $("#pStats").innerHTML = `
    <div><span>Account</span><b>${usd(eq)}</b></div>
    <div><span>Total</span><b class="${F.dir(tot)}">${tot >= 0 ? "+" : "-"}${usd(tot)}</b><small class="${F.dir(tot)}">${F.change((tot / book.start) * 100)}</small></div>
    <div><span>Trades</span><b>${n}</b></div>
    <div><span>Win rate</span><b>${n ? Math.round((wins / n) * 100) + "%" : "–"}</b></div>
    <div><span>Average</span><b class="${n ? F.dir(avgR) : ""}">${n ? (avgR >= 0 ? "+" : "") + avgR.toFixed(2) + "R" : "–"}</b></div>`;

  const open = $("#pOpen");
  open.innerHTML = book.open.length ? book.open.map((p) => {
    const it = findItem(p.sym, p.market);
    const px = it ? it.a.price : p.entry;
    const pnl = pnlOf(p, px), r = rOf(p, px);
    return `<div class="pos">
      <div class="pos-id"><span class="chip ${p.side}">${p.side}</span><b>${F.esc(p.sym)}</b><span class="mono faint">${F.qty(p.qty)} @ ${F.price(p.entry)}</span></div>
      <div class="pos-now mono"><span class="faint">now</span> ${F.price(px)}</div>
      <div class="pos-pl mono ${F.dir(pnl)}">${pnl >= 0 ? "+" : "-"}${usd(pnl)} <small>${r >= 0 ? "+" : ""}${r.toFixed(2)}R</small></div>
      <div class="pos-lv mono"><span class="down">stop ${F.price(p.stop)}</span> <span class="up">target ${F.price(p.target)}</span></div>
      <button class="btn ghost small" type="button" data-close-pos="${p.id}">Close</button>
    </div>`;
  }).join("") : `<p class="empty">No open trades yet. Set one up on the ticket and place it.</p>`;
  $$("[data-close-pos]", open).forEach((b) => b.addEventListener("click", () => {
    const p = book.open.find((x) => x.id === +b.dataset.closePos);
    if (!p) return;
    const it = findItem(p.sym, p.market);
    if (p.market === "stock" && !D.usOpen()) { flash("The US market is closed. This closes at the next session's price."); return; }
    close(p, it ? it.a.price : p.entry, "manual");
    paintBook(); paintTicket();
  }));

  const j = $("#pJournal");
  j.innerHTML = book.closed.length ? book.closed.slice(0, 30).map((t) => `
    <details class="jr">
      <summary>
        <span class="chip ${t.side}">${t.side}</span><b>${F.esc(t.sym)}</b>
        <span class="mono faint">${F.price(t.entry)} → ${F.price(t.exit)}</span>
        <span class="jr-why faint">${{ stop: "stop hit", target: "target hit", manual: "closed by you" }[t.why]}</span>
        <span class="mono ${F.dir(t.pnl)} jr-pl">${t.pnl >= 0 ? "+" : "-"}${usd(t.pnl)} · ${t.r >= 0 ? "+" : ""}${t.r.toFixed(2)}R</span>
      </summary>
      <ul class="grade">${grade(t).map(([ok, s]) => `<li class="${ok ? "ok" : "no"}">${F.esc(s)}</li>`).join("")}</ul>
    </details>`).join("") : `<p class="empty">Closed trades land here, each one graded on how you traded it, not just whether it made money.</p>`;
}

// ---------- setup ----------
export function initPaper(deps) {
  D = deps;
  $("#pSym").addEventListener("change", (e) => {
    const [m, s] = e.target.value.split(":");
    const it = findItem(s, m);
    if (it) { chosen = true; setPick(it); }
  });
  $$("#pSide button").forEach((b) => b.addEventListener("click", () => {
    side = b.dataset.side;
    if (pick) {
      const d = defaults({ ...pick, a: { ...pick.a, bias: pick.a.bias === side ? side : "wait" } });
      $("#pStop").value = round(d.stop); $("#pTarget").value = round(d.target);
    }
    paintTicket();
  }));
  for (const id of ["#pStop", "#pTarget", "#pRisk"]) $(id).addEventListener("input", paintTicket);
  $("#pRisk").value = "1";
  $("#pForm").addEventListener("submit", (e) => { e.preventDefault(); place(); });
  $("#pReset").addEventListener("click", () => {
    if ($("#pReset").dataset.armed) { book = fresh(); save(); delete $("#pReset").dataset.armed; $("#pReset").textContent = "Reset account"; paintBook(); paintTicket(); flash("Fresh $10,000 account."); return; }
    $("#pReset").dataset.armed = "1"; $("#pReset").textContent = "Tap again to wipe everything";
    setTimeout(() => { delete $("#pReset").dataset.armed; $("#pReset").textContent = "Reset account"; }, 4000);
  });
  paintBook();
  paintTicket();
}

// From a detail sheet: put this ticker on the ticket.
export function practice(item) {
  const it = findItem(item.symbol, item.market);
  if (!it) return false;
  chosen = true;
  setPick(it);
  paintSelect();
  return true;
}

export const paperBook = () => book;
