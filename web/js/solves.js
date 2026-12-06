import { $, api, esc, showBanner, confirmClick } from "./api.js";
import { state } from "./state.js";
import { fmt, fmtAvg, fmtSolve } from "./format.js";
import { drawStats } from "./stats.js";
import { openPlayer } from "./player.js";
import { loadSessions, scopeUrl } from "./sessions.js";
import { setTime } from "./timer.js";
import { icon } from "./icons.js";

export const lastSolve = () => state.solves[state.solves.length - 1];
// ---------- solves + summary
export const showLast = () => setTime(lastSolve() ? fmtSolve(lastSolve()) : "0.00");
// state.solves is always this run's session (the timer view); state.shown is what the Solves tab's scope picks.
export async function loadSolves() {
  const data = await api("GET", scopeUrl("current"));
  state.solves = data.solves;
  state.summary = data.summary;
  state.sessionId = data.session_id;
  await loadSessions();
  const scope = $("#solves-scope").value;
  state.shown = scope === "current" ? data.solves : (await api("GET", scopeUrl(scope))).solves;
  state.selected = new Set([...state.selected].filter((id) => state.shown.some((s) => s.id === id)));
  renderSummary();
  renderSolves();
  if (state.tab === "stats") drawStats();
}
export function renderSummary() {
  const s = state.summary;
  for (const id of ["#act-plus2", "#act-dnf", "#act-del"]) $(id).disabled = !lastSolve(); // nothing to change yet
  $("#stats-text").innerHTML = `ao5 <b>${fmtAvg(s.ao5)}</b>&nbsp;&nbsp; ao12 <b>${fmtAvg(s.ao12)}</b>`;
  $("#pb-text").innerHTML = `${state.newPb ? "NEW PB" : "PB"} <b>${fmt(s.pb_single)}</b>`; // all-time best, not this session's
  $("#pb-text").classList.toggle("new", !!state.newPb);
  $("#side-stats").innerHTML = (state.newPb ? '<span class="new">NEW PB</span>' : "") +
    [["ao5", fmtAvg(s.ao5)], ["ao12", fmtAvg(s.ao12)], ["ao100", fmtAvg(s.ao100)], ["PB", fmt(s.pb_single)], ["mean", s.count === 1 ? fmt(s.mean) : fmtAvg(s.mean)], ["solves", s.count || 0]] // one solve: its own time, cut like a single
      .map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join("");
}
export function renderSolves() {
  const rows = state.shown.map((s, i) => ({ s, n: i + 1 })).reverse();
  $("#solves-empty").hidden = rows.length > 0;
  $("#solves-body").innerHTML = rows.map(({ s, n }) => `
    <tr data-id="${s.id}">
      <td><input type="checkbox" data-sel="${s.id}" ${state.selected.has(s.id) ? "checked" : ""} aria-label="select solve ${n}"></td>
      <td>${n}</td>
      <td>${s.clips.some((c) => c.status === "ok" || c.status === "short") ? `<span class="play" role="img" aria-label="Has video" title="Has video">${icon("play", 12)}</span>` : ""}${fmtSolve(s)}${s.pb_now.length ? `<span class="pb">PB ${s.pb_now.join(" · ")}</span>` : ""}${s.note ? `<div class="muted" style="font-size:12px">${esc(s.note)}</div>` : ""}</td>
      <td>${fmtAvg(s.ao5)}</td><td>${fmtAvg(s.ao12)}</td>
      <td><button class="star ${s.starred ? "on" : ""}" data-star="${s.id}" aria-label="Star" aria-pressed="${!!s.starred}">${icon(s.starred ? "star-filled" : "star")}</button></td>
      <td>${s.clips.map((c) => `<span class="clipdot ${c.status}" title="${esc(c.camera_id)}: ${c.status}"></span>`).join("") || '<span class="muted">—</span>'}</td>
      <td class="muted">${new Date(s.started_at).toLocaleString()}</td>
      <td class="scr">${esc(s.scramble)}</td>
    </tr>`).join("");
  renderSelBar();
}
const sessionLabel = (x) => (x.id === state.sessionId ? "This session" : x.name);
function renderSelBar() {
  const n = state.selected.size, del = $("#sel-del");
  if (del.dataset.armed) { delete del.dataset.armed; del.textContent = "Delete"; }
  $("#sel-bar").hidden = !n;
  $("#sel-all").checked = n > 0 && n === state.shown.length;
  if (!n) return;
  $("#sel-count").textContent = `${n} selected · `;
  const scope = $("#solves-scope").value, viewed = scope === "current" ? state.sessionId : Number(scope); // NaN for "all": nothing disabled
  $("#move-to").innerHTML = `<option value="">Move to…</option>` + state.profiles.map((p) =>
    `<optgroup label="${esc(p.name)}">${state.sessions.filter((x) => x.profile_id === p.id && (x.solve_count > 0 || x.id === state.sessionId)).map((x) =>
      `<option value="${x.id}" ${x.id === viewed ? "disabled" : ""}>${esc(p.name)} › ${esc(sessionLabel(x))}</option>`).join("")}</optgroup>`).join("");
}
let lastTicked = null; // Shift-click ticks every row between this one and the clicked one
$("#solves-scope").addEventListener("change", (e) => { e.target.blur(); state.selected.clear(); loadSolves(); });
$("#solves-body").addEventListener("click", async (e) => {
  const box = e.target.closest("[data-sel]");
  if (box) {
    const id = Number(box.dataset.sel), ids = [...document.querySelectorAll("#solves-body [data-sel]")].map((b) => Number(b.dataset.sel));
    const range = e.shiftKey && lastTicked !== null && ids.includes(lastTicked)
      ? ids.slice(Math.min(ids.indexOf(lastTicked), ids.indexOf(id)), Math.max(ids.indexOf(lastTicked), ids.indexOf(id)) + 1) : [id];
    range.forEach((x) => (box.checked ? state.selected.add(x) : state.selected.delete(x)));
    lastTicked = id;
    box.blur();
    return renderSolves();
  }
  const star = e.target.closest("[data-star]");
  if (star) {
    const s = state.shown.find((x) => x.id === Number(star.dataset.star));
    await api("PATCH", `/api/solves/${s.id}`, { starred: !s.starred });
    star.blur();
    return loadSolves();
  }
  const tr = e.target.closest("tr[data-id]");
  if (tr) openPlayer(state.shown.find((x) => x.id === Number(tr.dataset.id)));
});

$("#sel-all").addEventListener("change", (e) => {
  state.selected = new Set(e.target.checked ? state.shown.map((s) => s.id) : []);
  e.target.blur();
  renderSolves();
});
$("#sel-clear").addEventListener("click", (e) => { e.currentTarget.blur(); state.selected.clear(); renderSolves(); });
$("#move-to").addEventListener("change", async (e) => {
  const to = Number(e.target.value), ids = [...state.selected];
  e.target.blur();
  if (!to) return;
  const dest = state.sessions.find((x) => x.id === to), who = state.profiles.find((p) => p.id === dest.profile_id);
  try {
    await Promise.all(ids.map((id) => api("PATCH", `/api/solves/${id}`, { session_id: to })));
    $("#import-msg").textContent = `Moved ${ids.length} solve${ids.length === 1 ? "" : "s"} to ${who.name} › ${sessionLabel(dest)}.`;
  } catch (err) {
    showBanner(`Move failed: ${err.message}`);
  }
  state.selected.clear();
  await loadSolves();
});
$("#sel-del").addEventListener("click", async (e) => {
  const b = e.currentTarget, ids = [...state.selected];
  b.blur();
  if (!confirmClick(b, `Click again: delete ${ids.length} solve${ids.length === 1 ? "" : "s"} + video`)) return;
  try { await Promise.all(ids.map((id) => api("DELETE", `/api/solves/${id}`))); } catch (err) { showBanner(`Delete failed: ${err.message}`); }
  state.selected.clear();
  await loadSolves();
  showLast();
});

// ---------- import
$("#import-btn").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const r = await api("POST", `/api/import?profile=${state.profileId}`, f);
    $("#import-msg").textContent = `Imported ${r.solves} solves into ${r.session_ids.length} session(s).`;
    await loadSessions();
    $("#solves-scope").value = r.session_ids[r.session_ids.length - 1]; // show what was just imported (stays on "This session" if it has no solves)
    await loadSolves();
  } catch (err) {
    $("#import-msg").textContent = `Import failed: ${err.message}`;
  }
  e.target.value = "";
});
