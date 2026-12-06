// "Show me": plays the current scramble on a 3D cube, move by move, in a panel under the scramble.
// Not a dialog and never holds focus: the timer keys keep working. It closes when the scramble changes
// (a solve was saved) and when the timer starts holding or running.
import { parseAlg, invert } from "./state.js";
import { createCube } from "./view.js";
import { describe } from "./notation.js";
import { icon } from "../icons.js";

const SPEEDS = [["Slow", 900], ["Normal", 550], ["Fast", 250]];
let panel = null; // {close()}

export function init() {
  const btn = document.getElementById("scramble-show");
  const root = document.getElementById("scramble-player-root");
  const scr = document.getElementById("scramble");
  if (!btn || !root || !scr) return;
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "scramble-player-root");
  btn.addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (panel) panel.close();
    else panel = open(root, scr, btn);
  });
}

function open(root, scr, btn) {
  const text = scr.textContent.trim();
  let moves = [];
  try { moves = parseAlg(text); } catch { moves = []; }
  root.innerHTML = `
    <div class="panel cube-panel cube-player" role="region" aria-label="Scramble player">
      <div class="cube-well"></div>
      <div class="cube-player__side">
        <div class="cube-player__head">
          <h3>The scramble, move by move</h3>
          <button type="button" class="icon-btn icon-btn--sm" data-close aria-label="Close the scramble player">${icon("close")}</button>
        </div>
        <p class="muted">Hold your cube with white on top and green in front.</p>
        <p class="cube-player__moves" data-moves></p>
        <p class="cube-player__now" aria-live="polite" data-now></p>
        <div class="cube-player__controls">
          <button type="button" class="icon-btn" data-prev aria-label="Previous move">${icon("chevron-right")}</button>
          <button type="button" class="btn btn--primary btn--sm" data-play></button>
          <button type="button" class="icon-btn" data-next aria-label="Next move">${icon("chevron-right")}</button>
          <label class="cube-player__speed">Speed
            <select class="select select--sm" data-speed>${SPEEDS.map(([n, ms]) =>
              `<option value="${ms}"${n === "Normal" ? " selected" : ""}>${n}</option>`).join("")}</select>
          </label>
        </div>
      </div>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const cube = createCube($(".cube-well"), { size: 96 });
  cube.setSpeed(Number($("[data-speed]").value));
  const playBtn = $("[data-play]");
  $("[data-moves]").innerHTML = moves.length
    ? moves.map((m, i) => `<span data-i="${i}">${m.text}</span>`).join(" ")
    : "There is no scramble to show yet.";

  let idx = 0, playing = false, closed = false, busy = Promise.resolve();
  function render() {
    root.querySelectorAll("[data-moves] span").forEach((s) => {
      s.classList.toggle("is-current", Number(s.dataset.i) === idx - 1);
      s.classList.toggle("is-done", Number(s.dataset.i) < idx - 1);
    });
    $("[data-now]").textContent = !moves.length ? "" : idx === 0
      ? `${moves.length} moves. Press Play.`
      : `Move ${idx} of ${moves.length}. ${describe(moves[idx - 1].text)}.`;
    playBtn.innerHTML = playing ? `${icon("pause")}Pause` : idx === moves.length && idx ? `${icon("rotate")}Play again` : `${icon("play")}Play`;
    playBtn.disabled = !moves.length;
    $("[data-prev]").disabled = idx === 0;
    $("[data-next]").disabled = idx === moves.length;
    root.querySelector(".cube-player").dataset.step = idx;
  }
  // one step at a time, in order, so the cube and the highlighted move never disagree
  const step = (d) => (busy = busy.then(async () => {
    if (closed) return;
    if (d > 0 && idx < moves.length) { idx++; render(); await cube.move(moves[idx - 1].text); }
    if (d < 0 && idx > 0) { const m = moves[idx - 1]; idx--; render(); await cube.move(invert(m.text)); }
  }));
  async function play() {
    if (idx === moves.length) { cube.reset(); idx = 0; }
    playing = true;
    render();
    while (playing && idx < moves.length) await step(1);
    playing = false;
    if (!closed) render();
  }

  root.addEventListener("click", onClick);
  function onClick(e) {
    const b = e.target.closest("button");
    if (!b) return;
    b.blur(); // Space must start the timer, never press a button
    if (b.hasAttribute("data-close")) close();
    else if (b.hasAttribute("data-play")) { if (playing) { playing = false; render(); } else play(); }
    else if (b.hasAttribute("data-next")) { playing = false; step(1); }
    else if (b.hasAttribute("data-prev")) { playing = false; step(-1); }
  }
  $("[data-speed]").addEventListener("change", (e) => {
    cube.setSpeed(Number(e.target.value));
    e.target.blur();
  });

  // close when the scramble changes or the timer starts. Only the timer's own numerals count: other parts of
  // the page (the guide's keyboard animation) reuse the class name "holding".
  const watch = new MutationObserver(() => {
    if (scr.textContent.trim() !== text || document.body.classList.contains("running") || document.querySelector("#side-time.holding, #time.holding")) close();
  });
  watch.observe(scr, { childList: true, characterData: true, subtree: true });
  watch.observe(document.body, { attributes: true, attributeFilter: ["class"], subtree: true });

  function close() {
    playing = false;
    closed = true;
    watch.disconnect();
    root.removeEventListener("click", onClick);
    cube.destroy();
    root.innerHTML = "";
    btn.setAttribute("aria-expanded", "false");
    panel = null;
  }
  btn.setAttribute("aria-expanded", "true");
  render();
  if (moves.length) play();
  return { close };
}
