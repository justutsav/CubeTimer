// The notation lesson: every move as a button with a plain meaning, and one big cube that plays it.
// Moves chain from the cube's current state, like turning a real cube; Reset brings it back to solved.
import { parseAlg, applyAlg } from "./state.js";
import { createCube } from "./view.js";
import { icon } from "../icons.js";

const WHAT = {
  R: "the right face", L: "the left face", U: "the top face", D: "the bottom face", F: "the front face", B: "the back face",
  r: "the right two layers", l: "the left two layers", u: "the top two layers", d: "the bottom two layers",
  f: "the front two layers", b: "the back two layers",
  M: "the middle layer between left and right", E: "the middle layer between top and bottom",
  S: "the middle layer between front and back",
  x: "the whole cube", y: "the whole cube", z: "the whole cube",
};
const FOLLOWS = { r: "R", l: "L", u: "U", d: "D", f: "F", b: "B", M: "L", E: "D", S: "F", x: "R", y: "U", z: "F" };

/** One plain line for a move: "R: the right face, clockwise as you look at that face". */
export function describe(text) {
  const [{ base, turns }] = parseAlg(text);
  const key = base.endsWith("w") ? base[0].toLowerCase() : base;
  const what = WHAT[key], follows = FOLLOWS[key];
  let how;
  if (turns === 2) how = "a half turn";
  else if (follows) how = `turned the same way as ${follows}${turns === 3 ? "'" : ""}`;
  else how = `${turns === 3 ? "counter-clockwise" : "clockwise"} as you look at that face`;
  const alias = base.endsWith("w") ? ` (same as ${key})` : /^[rludfb]$/.test(base) ? ` (also written ${base.toUpperCase()}w)` : "";
  // e.g. "r: the right two layers (also written Rw), turned the same way as R"
  return `${text}: ${what}${alias}, ${how}`;
}

// the meaning alone, as a sentence: "The right face, clockwise as you look at that face"
const sentence = (m) => { const t = describe(m).slice(m.length + 2); return t[0].toUpperCase() + t.slice(1); };

const GROUPS = [
  ["Face turns", "One face, a quarter turn clockwise.", ["R", "L", "U", "D", "F", "B"]],
  ["Prime and double", "' turns the other way. 2 turns twice.", ["R'", "L'", "U'", "D'", "F'", "B'", "R2", "U2"]],
  ["Wide", "A small letter turns the face and the middle layer with it.", ["r", "l", "u", "d", "f", "b"]],
  ["Slices", "Only a middle layer turns.", ["M", "E", "S"]],
  ["Whole cube", "Turn the whole cube in your hands. Nothing changes on the puzzle.", ["x", "y", "z"]],
];

export function mountNotation(el) {
  el.classList.add("notation");
  el.innerHTML = `
    <div class="notation__lesson">
      <p class="notation__lead">A scramble is a list of moves. Each letter names a layer of the cube. Hold the cube with
        <b>white on top</b> and <b>green facing you</b>, and keep it that way.</p>
      <dl class="notation__marks">
        <div><dt class="mono">R</dt><dd>No mark: a quarter turn clockwise, as if you were looking straight at that face.</dd></div>
        <div><dt class="mono">R'</dt><dd>' (say "prime"): a quarter turn the other way, counter-clockwise.</dd></div>
        <div><dt class="mono">R2</dt><dd>2: a half turn. Two quarter turns, either way gives the same result.</dd></div>
      </dl>
      ${GROUPS.map(([title, note, moves]) => `
        <section class="notation__group">
          <h3>${title}</h3>
          <p class="muted">${note}</p>
          <div class="move-grid">${moves.map((m) =>
            `<button type="button" class="btn move" data-move="${m}" aria-label="Play ${m}: ${sentence(m)}">` +
            `<b>${m}</b><span>${sentence(m)}</span></button>`).join("")}</div>
        </section>`).join("")}
    </div>
    <aside class="notation__stage" aria-label="Cube">
      <div class="cube-well cube-well--lg"></div>
      <p class="notation__now" aria-live="polite"><b class="mono" data-now-move></b><span data-now-text>Pick a move to see it turn.</span></p>
      <div class="notation__tools">
        <button type="button" class="btn btn--sm" data-replay disabled>${icon("rotate")}Replay</button>
        <button type="button" class="btn btn--sm btn--ghost" data-reset>Reset cube</button>
      </div>
      <p class="notation__hint faint">Moves add up, like on a real cube: try R, then R' to undo it.</p>
    </aside>`;

  const cube = createCube(el.querySelector(".cube-well"), { size: 168 });
  const nowMove = el.querySelector("[data-now-move]"), nowText = el.querySelector("[data-now-text]");
  const replay = el.querySelector("[data-replay]");
  let last = null; // {text, before}

  function show(text) {
    nowMove.textContent = text;
    nowText.textContent = sentence(text);
    el.querySelectorAll(".move").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.move === text)));
  }
  function play(text) {
    // the cube state after everything already queued, so quick clicks still chain correctly
    const before = last ? applyAlg(last.before, last.text) : cube.state();
    last = { text, before };
    replay.disabled = false;
    show(text);
    cube.move(text);
  }

  el.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || !el.contains(b)) return;
    b.blur(); // Space must never press a button instead of the timer
    if (b.dataset.move) play(b.dataset.move);
    else if (b.hasAttribute("data-replay") && last) {
      cube.set(last.before);
      show(last.text);
      cube.move(last.text);
    } else if (b.hasAttribute("data-reset")) {
      cube.reset();
      last = null;
      replay.disabled = true;
      nowMove.textContent = "";
      nowText.textContent = "Pick a move to see it turn.";
      el.querySelectorAll(".move").forEach((m) => m.removeAttribute("aria-pressed"));
    }
  });
  return { cube, destroy: () => { cube.destroy(); el.innerHTML = ""; } };
}
