// The night sky behind everything: twinkling stars and a few soft glowing motes.
export function startSky(canvas) {
  const ctx = canvas.getContext("2d");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let w = 0, h = 0, dpr = 1, stars = [], motes = [];
  const HUES = [330, 255, 12, 290];

  function seed() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = innerWidth; h = innerHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round((w * h) / 5200);
    stars = Array.from({ length: n }, () => ({
      x: Math.random() * w, y: Math.random() * h * 1.6, r: Math.random() < 0.08 ? 1.5 + Math.random() : 0.4 + Math.random() * 0.9,
      tw: Math.random() * Math.PI * 2, sp: 0.5 + Math.random() * 1.5, depth: 0.15 + Math.random() * 0.5,
    }));
    motes = Array.from({ length: 7 }, (_, i) => ({
      x: Math.random() * w, y: Math.random() * h * 1.6, r: 4 + Math.random() * 7, hue: HUES[i % HUES.length],
      vx: (Math.random() - 0.5) * 0.08, vy: (Math.random() - 0.5) * 0.06, depth: 0.3 + Math.random() * 0.5,
    }));
  }

  function frame(t) {
    ctx.clearRect(0, 0, w, h);
    const sy = scrollY;
    for (const s of stars) {
      const y = ((s.y - sy * s.depth) % (h * 1.6) + h * 1.6) % (h * 1.6);
      if (y > h + 4) continue;
      const a = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(s.tw + t * 0.001 * s.sp));
      ctx.globalAlpha = a;
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(s.x, y, s.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = "lighter";
    for (const m of motes) {
      if (!reduce) { m.x += m.vx; m.y += m.vy; }
      if (m.x < -40) m.x = w + 40; if (m.x > w + 40) m.x = -40;
      const y = ((m.y - sy * m.depth) % (h * 1.6) + h * 1.6) % (h * 1.6);
      const g = ctx.createRadialGradient(m.x, y, 0, m.x, y, m.r * 6);
      g.addColorStop(0, `hsla(${m.hue},100%,80%,.9)`);
      g.addColorStop(0.15, `hsla(${m.hue},100%,70%,.35)`);
      g.addColorStop(1, `hsla(${m.hue},100%,60%,0)`);
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(m.x, y, m.r * 6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    if (!reduce) requestAnimationFrame(frame);
  }

  seed();
  addEventListener("resize", () => {
    // Phones resize a little when the address bar slides; don't reshuffle the sky for that.
    if (innerWidth === w && Math.abs(innerHeight - h) < 160) return;
    seed(); if (reduce) frame(0);
  });
  if (reduce) { frame(0); addEventListener("scroll", () => frame(0), { passive: true }); }
  else requestAnimationFrame(frame);
}
