import { $, api } from "./api.js";
import { state } from "./state.js";
import { scopeUrl } from "./sessions.js";
import { fmt, fmtAvg, fmtSolve } from "./format.js";

// ---------- charts (hand-drawn SVG)
const NS = "http://www.w3.org/2000/svg";
function el(tag, attrs, parent) {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}
function niceTicks(lo, hi, count = 5) {
  const step0 = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= step0) || step0;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}
function chartFrame(svg) {
  svg.innerHTML = "";
  const W = svg.clientWidth || 800, H = svg.clientHeight || 300;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  return { W, H, m: { l: 48, r: 44, t: 14, b: 26 } };
}
export async function drawStats() {
  let data = { solves: state.solves, summary: state.summary };
  const scope = $("#stats-scope").value;
  if (scope !== "current") data = await api("GET", scopeUrl(scope));
  state.statsSolves = data.solves;
  const s = data.summary;
  $("#tiles").innerHTML = [
    ["best single", s.best], ["best ao5", s.best_ao5], ["best ao12", s.best_ao12], ["mean", s.mean], ["current ao100", s.ao100],
  ].map(([k, v]) => `<div><small>${k}</small><b>${k === "best single" ? fmt(v) : fmtAvg(v)}</b></div>`).join("") + `<div><small>solves</small><b>${s.count || 0}</b></div>`;
  drawTimes();
  drawHist();
}
function drawTimes() {
  const svg = $("#svg-times"), tip = $("#chart-times .tip");
  const { W, H, m } = chartFrame(svg);
  const rows = state.statsSolves.map((s, i) => ({ s, i, eff: s.eff, ao5: s.ao5, ao12: s.ao12 }));
  const nums = rows.flatMap((r) => [r.eff, r.ao5, r.ao12]).filter((v) => typeof v === "number");
  if (!nums.length) {
    el("text", { x: W / 2, y: H / 2, "text-anchor": "middle", fill: "var(--ink-3)", "font-size": 13 }, svg).textContent = "No solves yet";
    return;
  }
  // loops, not Math.min(...nums): a spread of 100,000 numbers overflows the call stack (a long imported history)
  let lo = nums.reduce((a, b) => (b < a ? b : a)) / 1000, hi = nums.reduce((a, b) => (b > a ? b : a)) / 1000;
  const pad = Math.max((hi - lo) * 0.08, 0.5);
  lo = Math.max(0, lo - pad); hi += pad;
  const n = rows.length;
  const x = (i) => m.l + (n === 1 ? (W - m.l - m.r) / 2 : (i / (n - 1)) * (W - m.l - m.r));
  const y = (ms) => m.t + (1 - (ms / 1000 - lo) / (hi - lo)) * (H - m.t - m.b);
  for (const t of niceTicks(lo, hi)) {
    el("line", { x1: m.l, x2: W - m.r, y1: y(t * 1000), y2: y(t * 1000), stroke: "var(--chart-grid)", "stroke-width": 1 }, svg);
    el("text", { x: m.l - 8, y: y(t * 1000) + 4, "text-anchor": "end", fill: "var(--ink-2)", "font-size": 11 }, svg).textContent = `${+t.toFixed(2)}s`;
  }
  el("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: "var(--chart-axis)" }, svg);
  for (const t of niceTicks(1, n, Math.min(8, n))) {
    if (t % 1) continue;
    el("text", { x: x(t - 1), y: H - 8, "text-anchor": "middle", fill: "var(--ink-2)", "font-size": 11 }, svg).textContent = t;
  }
  const line = (key, color, label) => {
    let d = "", last = null;
    rows.forEach((r) => {
      const v = r[key];
      if (typeof v !== "number") { last = null; return; }
      d += `${last === null ? "M" : "L"}${x(r.i).toFixed(1)},${y(v).toFixed(1)}`;
      last = r;
    });
    if (!d) return;
    el("path", { d, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    const end = [...rows].reverse().find((r) => typeof r[key] === "number");
    el("text", { x: x(end.i) + 6, y: y(end[key]) + 4, fill: "var(--ink-2)", "font-size": 11 }, svg).textContent = label;
  };
  rows.forEach((r) => {
    if (r.eff === "DNF") {
      el("line", { x1: x(r.i), x2: x(r.i), y1: m.t - 6, y2: m.t + 2, stroke: "var(--hold)", "stroke-width": 2 }, svg);
      return;
    }
    const pb = r.s.pb_now.includes("single");
    el("circle", { cx: x(r.i), cy: y(r.eff), r: pb ? 6 : 5, fill: "var(--series-single)", stroke: pb ? "var(--ink)" : "var(--chart-surface)", "stroke-width": 2 }, svg);
  });
  line("ao12", "var(--series-ao12)", "ao12");
  line("ao5", "var(--series-ao5)", "ao5");
  const cross = el("line", { y1: m.t, y2: H - m.b, stroke: "var(--ink-3)", "stroke-width": 1, visibility: "hidden" }, svg);
  svg.onmousemove = (ev) => {
    const rect = svg.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - m.l) / (W - m.l - m.r)) * (n - 1))));
    const r = rows[i];
    cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.innerHTML = `solve ${i + 1}: <b>${fmtSolve(r.s)}</b><br>ao5 ${fmtAvg(r.ao5)} · ao12 ${fmtAvg(r.ao12)}`;
    const left = (x(i) / W) * rect.width;
    tip.style.left = `${Math.min(left + 24, rect.width - 160)}px`;
    tip.style.top = "48px";
  };
  svg.onmouseleave = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); };
}
function drawHist() {
  const svg = $("#svg-hist"), tip = $("#chart-hist .tip");
  const { W, H, m } = chartFrame(svg);
  const secs = state.statsSolves.map((s) => s.eff).filter((v) => typeof v === "number").map((v) => Math.floor(v / 1000));
  if (!secs.length) {
    el("text", { x: W / 2, y: H / 2, "text-anchor": "middle", fill: "var(--ink-3)", "font-size": 13 }, svg).textContent = "No solves yet";
    return;
  }
  const lo = secs.reduce((a, b) => (b < a ? b : a)), hi = secs.reduce((a, b) => (b > a ? b : a));
  const bins = Array.from({ length: hi - lo + 1 }, (_, k) => ({ s: lo + k, c: 0 }));
  secs.forEach((s) => bins[s - lo].c++);
  const maxC = bins.reduce((a, b) => (b.c > a ? b.c : a), 0);
  const bw = (W - m.l - m.r) / bins.length;
  const y = (c) => m.t + (1 - c / maxC) * (H - m.t - m.b);
  for (const t of niceTicks(0, maxC, Math.min(4, maxC))) {
    if (t % 1) continue;
    el("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), stroke: "var(--chart-grid)" }, svg);
    el("text", { x: m.l - 8, y: y(t) + 4, "text-anchor": "end", fill: "var(--ink-2)", "font-size": 11 }, svg).textContent = t;
  }
  const every = Math.ceil(bins.length / 12);
  bins.forEach((b, k) => {
    const x0 = m.l + k * bw + 1, w = Math.max(bw - 2, 1), top = y(b.c), h = H - m.b - top;
    if (b.c) {
      const r = Math.min(4, w / 2, h);
      el("path", { d: `M${x0},${H - m.b}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + w - r}Q${x0 + w},${top} ${x0 + w},${top + r}V${H - m.b}Z`, fill: "var(--series-hist)" }, svg);
    }
    if (k % every === 0) el("text", { x: x0 + w / 2, y: H - 8, "text-anchor": "middle", fill: "var(--ink-2)", "font-size": 11 }, svg).textContent = `${b.s}s`;
    const hit = el("rect", { x: x0 - 1, y: m.t, width: bw, height: H - m.t - m.b, fill: "transparent" }, svg);
    hit.onmouseenter = () => {
      const rect = svg.getBoundingClientRect();
      tip.hidden = false;
      tip.innerHTML = `${b.s}–${b.s + 1} s: <b>${b.c}</b> solve${b.c === 1 ? "" : "s"}`;
      tip.style.left = `${Math.min(((x0 + w) / W) * rect.width + 8, rect.width - 140)}px`;
      tip.style.top = "48px";
    };
    hit.onmouseleave = () => (tip.hidden = true);
  });
  el("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: "var(--chart-axis)" }, svg);
}
window.addEventListener("resize", () => state.tab === "stats" && drawStats());
$("#stats-scope").addEventListener("change", (e) => { e.target.blur(); drawStats(); });
