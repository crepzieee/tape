export function price(p) {
  if (!Number.isFinite(p)) return "–";
  const a = Math.abs(p);
  if (a >= 1000) return p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a >= 1) return p.toFixed(2);
  if (a >= 0.01) return p.toFixed(4);
  return p.toPrecision(4);
}

export function money(p) {
  if (!Number.isFinite(p)) return "–";
  return "$" + price(p);
}

export function change(x, digits = 2) {
  if (!Number.isFinite(x)) return "–";
  return (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(digits) + "%";
}

export function dir(x) {
  return x > 0.005 ? "up" : x < -0.005 ? "down" : "flat";
}

export function compact(n) {
  if (!Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e12) return (n / 1e12).toFixed(1) + "T";
  if (a >= 1e9) return (n / 1e9).toFixed(1) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return n.toFixed(0);
}

export function qty(n) {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 100) return Math.floor(n).toLocaleString("en-US");
  if (n >= 1) return n.toFixed(2).replace(/\.?0+$/, "");
  return n.toPrecision(3);
}

export function ago(date) {
  if (!date) return "";
  const s = Math.max(0, (Date.now() - date.getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Tiny SVG sparkline path for a series of numbers in a w x h box.
export function sparkPath(values, w = 100, h = 30, extra = []) {
  const v = values.filter(Number.isFinite);
  if (v.length < 2) return { line: "", fill: "" };
  const all = v.concat(extra.filter(Number.isFinite));
  const lo = Math.min(...all), hi = Math.max(...all);
  const span = hi - lo || 1;
  const X = (i) => (i / (values.length - 1)) * w;
  const Y = (x) => h - ((x - lo) / span) * h;
  let line = "";
  values.forEach((x, i) => {
    if (!Number.isFinite(x)) return;
    line += (line ? "L" : "M") + X(i).toFixed(1) + " " + Y(x).toFixed(1);
  });
  const fill = line + `L${w} ${h}L0 ${h}Z`;
  return { line, fill, Y };
}
