import { $, api, showBanner } from "./api.js";
import { state } from "./state.js";
import { fmt, fmtSolve } from "./format.js";
import { cams } from "./cams/index.js";
import { lastSolve, loadSolves, showLast } from "./solves.js";
import { setEditing } from "./canvas.js";

// ---------- scramble
export async function nextScramble() {
  state.scramble = (await api("GET", "/api/scramble")).scramble;
  $("#scramble").textContent = state.scramble;
}

// ---------- timer
const timeEls = [$("#time"), $("#side-time")]; // canvas timer box + side panel
export const setTime = (t) => timeEls.forEach((e) => {
  e.textContent = t;
  e.dataset.min = t.includes(":") ? Math.min(t.indexOf(":"), 3) : 0; // digits of minutes: the side column shrinks a long time to fit
});
function setTimer(s) {
  state.timer = s;
  timeEls.forEach((e) => { e.classList.toggle("holding", s === "holding"); e.classList.toggle("armed", s === "armed"); });
  document.body.classList.toggle("running", s === "running");
}
function cancelHold() {
  clearTimeout(state.holdTimer);
  if (state.timer === "holding" || state.timer === "armed") {
    setTimer("idle");
    cams.timerState("idle"); // released too early: recording dropped
  }
}
function tick() {
  if (state.timer !== "running") return;
  setTime(fmt(performance.now() - state.t0, 1));
  requestAnimationFrame(tick);
}
function startTimer() {
  state.t0 = performance.now();
  state.startedAt = Date.now();
  setTimer("running");
  state.newPb = false;
  cams.timerState("running");
  requestAnimationFrame(tick);
}
async function stopTimer() {
  const elapsed = Math.round(performance.now() - state.t0);
  setTimer("idle");
  setTime(fmt(elapsed));
  const take = cams.solveEnded(); // this solve's recordings, taken now: the next hold may begin before the save answers
  const body = {
    profile_id: state.profileId, time_ms: elapsed, penalty: "", scramble: state.scramble,
    started_at: state.startedAt, stopped_at: state.startedAt + elapsed, recorded: take.recorded,
  };
  nextScramble();
  try {
    const r = await api("POST", "/api/solves", body);
    state.newPb = r.pb.includes("single");
    take.saved(r.id).catch((err) => showBanner(err.message));
  } catch (err) {
    take.dropped();
    showBanner(`Solve not saved: ${err.message}`);
  }
  await loadSolves();
}
async function togglePenalty(p) {
  const s = lastSolve();
  if (!s) return;
  await api("PATCH", `/api/solves/${s.id}`, { penalty: s.penalty === p ? "" : p });
  await loadSolves();
  setTime(fmtSolve(lastSolve()));
}
function askDelete() {
  if (lastSolve()) $("#del-confirm").hidden = false;
}
async function confirmDelete(yes) {
  $("#del-confirm").hidden = true;
  if (!yes || !lastSolve()) return;
  await api("DELETE", `/api/solves/${lastSolve().id}`);
  await loadSolves();
  showLast();
}
$("#act-plus2").addEventListener("click", (e) => { e.currentTarget.blur(); togglePenalty("+2"); });
$("#act-dnf").addEventListener("click", (e) => { e.currentTarget.blur(); togglePenalty("DNF"); });
$("#act-del").addEventListener("click", (e) => { e.currentTarget.blur(); askDelete(); });
$("#del-yes").addEventListener("click", () => confirmDelete(true));
$("#del-no").addEventListener("click", () => confirmDelete(false));

const typing = (e) => e.target.matches("input, select, textarea");
const blocked = () => document.querySelector("dialog[open], [data-blocks-timer]"); // a dialog or overlay is on top
window.addEventListener("keydown", (e) => {
  if (state.tab !== "timer" || typing(e) || blocked() || !$("#player").hidden || !$("#cropper").hidden) return;
  if (document.body.classList.contains("editing")) {
    if (e.key === "Escape") setEditing(false);
    return; // no timer while arranging the canvas
  }
  if (state.timer === "running") {
    e.preventDefault();
    if (!e.repeat) stopTimer();
    return;
  }
  if (!$("#del-confirm").hidden) {
    if (e.key === "Enter") confirmDelete(true);
    if (e.key === "Escape") confirmDelete(false);
    e.preventDefault();
    return;
  }
  if (e.code === "Space") {
    e.preventDefault();
    if (e.repeat || state.timer !== "idle") return;
    setTimer("holding");
    cams.timerState("holding");
    state.holdTimer = setTimeout(() => state.timer === "holding" && setTimer("armed"), 300);
    return;
  }
  if (e.key === "Escape") return cancelHold();
  if (state.timer !== "idle" || e.repeat) return;
  if (e.key === "2") togglePenalty("+2");
  else if (e.key === "d" || e.key === "D") togglePenalty("DNF");
  else if (e.key === "Backspace") { e.preventDefault(); askDelete(); }
});
window.addEventListener("keyup", (e) => {
  if (e.code !== "Space" || state.tab !== "timer") return;
  if (blocked()) return cancelHold(); // a dialog opened mid-hold: drop the hold instead of starting behind it
  e.preventDefault();
  if (state.timer === "armed") startTimer();
  else cancelHold();
});
window.addEventListener("blur", cancelHold);
document.addEventListener("visibilitychange", () => document.hidden && cancelHold());
