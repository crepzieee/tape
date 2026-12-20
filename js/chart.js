// A small candlestick chart on canvas, with indicator lines and the trade plan drawn on top.
import { price as fp } from "./fmt.js";

const C = {
  up: "#4fe3a0", down: "#ff6b6b", grid: "rgba(236,235,228,.06)", text: "rgba(236,235,228,.45)",
  entry: "rgba(127,176,255,.14)", entryLine: "#7fb0ff", stop: "#ff6b6b", target: "#4fe3a0", wait: "#ffb547",
};

export function createChart(canvas, tip) {
  const ctx = canvas.getContext("2d");
  let model = null, hover = -1, geo = null;

  function draw() {
    if (!model) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const { candles, lines = [], plan, timeFmt, marks = [], points = [] } = model;
    const padR = 74, padB = 26, padT = 16, padL = 10;
    const cw = W - padL - padR, ch = H - padT - padB;
    let lo = Infinity, hi = -Infinity;
    for (const c of candles) { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); }
    const span0 = hi - lo || hi * 0.01 || 1;
    const levels = [...planLevels(plan), ...marks.map((m) => m.v)].filter((v) => v > lo - span0 * 0.6 && v < hi + span0 * 0.6);
    for (const v of levels) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = (hi - lo) * 0.06 || 1;
    lo -= pad; hi += pad;
    const n = candles.length;
    const step = cw / n;
    const X = (i) => padL + step * (i + 0.5);
    const Y = (v) => padT + (1 - (v - lo) / (hi - lo)) * ch;
    geo = { X, Y, step, padL, n, W, H, padR, padT, ch };

    // grid + price axis
    ctx.font = "11px 'Geist Mono', ui-monospace, monospace";
    ctx.textBaseline = "middle";
    const ticks = niceTicks(lo, hi, 5);
    for (const t of ticks) {
      const y = Math.round(Y(t)) + 0.5;
      ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR + 6, y); ctx.stroke();
      ctx.fillStyle = C.text; ctx.textAlign = "left";
      ctx.fillText(fp(t), W - padR + 10, y);
    }
    // time axis
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    const every = Math.max(1, Math.round(n / Math.max(2, Math.floor(cw / 110))));
    for (let i = every; i < n; i += every) ctx.fillText(timeFmt(candles[i].t), X(i), H - 8);

    // entry zone under the candles
    if (plan && plan.side !== "wait" && Number.isFinite(plan.entryLo)) {
      ctx.fillStyle = C.entry;
      const y1 = Y(plan.entryHi), y2 = Y(plan.entryLo);
      ctx.fillRect(padL, y1, cw, Math.max(2, y2 - y1));
    }

    // candles
    const bw = Math.max(1, Math.min(10, step * 0.62));
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const col = c.c >= c.o ? C.up : C.down;
      const x = X(i);
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, Y(c.h)); ctx.lineTo(Math.round(x) + 0.5, Y(c.l)); ctx.stroke();
      const top = Y(Math.max(c.o, c.c)), bot = Y(Math.min(c.o, c.c));
      ctx.fillStyle = col;
      ctx.globalAlpha = c.c >= c.o ? 0.9 : 0.85;
      ctx.fillRect(x - bw / 2, top, bw, Math.max(1, bot - top));
      ctx.globalAlpha = 1;
    }

    // indicator lines, clipped to the plot so off-scale values don't spill over the axis
    ctx.save();
    ctx.beginPath(); ctx.rect(padL, padT - 4, cw, ch + 8); ctx.clip();
    for (const L of lines) {
      ctx.strokeStyle = L.color; ctx.lineWidth = L.width || 1.5; ctx.setLineDash(L.dash || []);
      ctx.beginPath();
      let started = false;
      L.values.forEach((v, i) => {
        if (!Number.isFinite(v)) { started = false; return; }
        const y = Y(v);
        if (!started) { ctx.moveTo(X(i), y); started = true; } else ctx.lineTo(X(i), y);
      });
      ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();

    // plan lines with labels on the axis
    // Plan lines: name on the left, price tag on the axis. Tags get nudged apart so they never overlap.
    const tags = [];
    const tag = (v, label, color) => {
      if (!Number.isFinite(v) || v < lo || v > hi) return;
      const y = Math.round(Y(v)) + 0.5;
      ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = "600 10px 'Geist Mono', ui-monospace, monospace";
      ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.fillStyle = color;
      ctx.fillText(label, padL + 6, y - 3);
      tags.push({ y, v, color });
    };
    if (plan) {
      if (plan.side === "wait") {
        tag(plan.above, "LONG ABOVE", C.wait);
        tag(plan.below, "SHORT BELOW", C.wait);
      } else {
        tag(plan.stop, "STOP", C.stop);
        tag(plan.t1, "TARGET 1", C.target);
        tag(plan.t2, "TARGET 2", C.target);
        tag(plan.entry, "ENTRY", C.entryLine);
      }
    }
    for (const m of marks) tag(m.v, m.label, m.color);
    const lastC = candles[n - 1];
    tags.push({ y: Math.round(Y(lastC.c)) + 0.5, v: lastC.c, color: "#ecebe4", last: true });
    tags.sort((p, q) => p.y - q.y);
    const GAP = 21;
    for (let i = 1; i < tags.length; i++) if (tags[i].y - tags[i - 1].y < GAP) tags[i].y = tags[i - 1].y + GAP;
    for (let i = tags.length - 1; i >= 0; i--) {
      const maxY = (i === tags.length - 1 ? padT + ch + 8 : tags[i + 1].y - GAP);
      if (tags[i].y > maxY) tags[i].y = maxY;
    }
    ctx.font = "600 11px 'Geist Mono', ui-monospace, monospace";
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    for (const t of tags) {
      ctx.fillStyle = t.color;
      roundRect(ctx, W - padR + 2, t.y - 10, padR - 4, 20, 6); ctx.fill();
      ctx.fillStyle = "#0c0d0c";
      ctx.fillText(fp(t.v), W - padR + 7, t.y);
    }
    ctx.font = "11px 'Geist Mono', ui-monospace, monospace";

    // trade arrows: buys under the bar pointing up, sells over the bar pointing down
    for (const p of points) {
      if (p.i < 0 || p.i >= n) continue;
      const c = candles[p.i], x = X(p.i), buy = p.kind === "buy";
      const y = buy ? Y(c.l) + 8 : Y(c.h) - 8, s = Math.max(5, Math.min(8, step * 0.6));
      ctx.fillStyle = buy ? C.up : C.down;
      ctx.beginPath();
      if (buy) { ctx.moveTo(x, y); ctx.lineTo(x - s, y + s * 1.4); ctx.lineTo(x + s, y + s * 1.4); }
      else { ctx.moveTo(x, y); ctx.lineTo(x - s, y - s * 1.4); ctx.lineTo(x + s, y - s * 1.4); }
      ctx.closePath(); ctx.fill();
    }

    // crosshair
    if (hover >= 0 && hover < n) {
      const x = Math.round(X(hover)) + 0.5;
      ctx.strokeStyle = "rgba(236,235,228,.25)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ch); ctx.stroke();
    }
  }

  function showTip(i) {
    if (!tip || !model) return;
    if (i < 0) { tip.hidden = true; return; }
    const c = model.candles[i];
    const ch = ((c.c - c.o) / c.o) * 100;
    tip.hidden = false;
    tip.textContent = `${model.timeFmt(c.t, true)}  O ${fp(c.o)}  H ${fp(c.h)}  L ${fp(c.l)}  C ${fp(c.c)}  ${ch >= 0 ? "+" : ""}${ch.toFixed(2)}%`;
  }

  function onMove(e) {
    if (!geo) return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const i = Math.floor((x - geo.padL) / geo.step);
    const next = i >= 0 && i < geo.n && x < geo.W - geo.padR ? i : -1;
    if (next !== hover) { hover = next; draw(); showTip(hover); }
  }
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", () => { hover = -1; draw(); showTip(-1); });
  const ro = new ResizeObserver(() => draw());
  ro.observe(canvas);

  return {
    set(m) { model = m; hover = -1; showTip(-1); draw(); },
  };
}

function planLevels(plan) {
  if (!plan) return [];
  if (plan.side === "wait") return [plan.above, plan.below];
  return [plan.entryLo, plan.entryHi, plan.stop, plan.t1, plan.t2];
}

function niceTicks(lo, hi, count) {
  const span = hi - lo;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// Small candlestick strip with no axes, for cards. Redraws on resize.
export function miniCandles(canvas, candles, { line } = {}) {
  const draw = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H || !candles?.length) return;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    let lo = Infinity, hi = -Infinity;
    for (const c of candles) { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); }
    for (const v of line || []) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const span = hi - lo || 1;
    const Y = (v) => 2 + (1 - (v - lo) / span) * (H - 4);
    const step = W / candles.length;
    const bw = Math.max(1, step * 0.6);
    candles.forEach((c, i) => {
      const x = step * (i + 0.5);
      ctx.strokeStyle = ctx.fillStyle = c.c >= c.o ? C.up : C.down;
      ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.moveTo(x, Y(c.h)); ctx.lineTo(x, Y(c.l)); ctx.lineWidth = 1; ctx.stroke();
      const t = Y(Math.max(c.o, c.c)), b = Y(Math.min(c.o, c.c));
      ctx.fillRect(x - bw / 2, t, bw, Math.max(1, b - t));
    });
    ctx.globalAlpha = 1;
    if (line) {
      ctx.strokeStyle = "rgba(255,181,71,.7)"; ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
      ctx.beginPath();
      let on = false;
      line.forEach((v, i) => {
        if (!Number.isFinite(v)) { on = false; return; }
        const x = step * (i + 0.5);
        on ? ctx.lineTo(x, Y(v)) : ctx.moveTo(x, Y(v)); on = true;
      });
      ctx.stroke(); ctx.setLineDash([]);
    }
  };
  draw();
  new ResizeObserver(draw).observe(canvas);
}
