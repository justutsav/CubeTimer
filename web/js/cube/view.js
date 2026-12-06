// 3D cube view: 27 cubies drawn with CSS 3D transforms, no library.
// The cube rests in one home view (white up, green front, showing U F R). A turn of a face you cannot see from
// there (L, D, B and the moves that follow them) swings the view to that face, turns, and swings back.
// After every turn the transforms are reset and the stickers are redrawn from the logical state, so the
// picture can never drift from state.js. The root carries data-state (the 54-character facelet string).
//
// The geometry below is pure (no DOM at import time) and is checked by tests/js/cubeview.test.mjs.
import { SOLVED, parseAlg, applyMove, moveInfo } from "./state.js";

// ---------- pure geometry
// State axes (state.js): x towards R, y towards U, z towards F. CSS axes: x right, y DOWN, z towards the viewer.
export const toCss = ([x, y, z]) => [x, -y, z];
export const fromCss = ([x, y, z]) => [x, -y, z];

const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
// (row, col) as read looking straight at the face -> cubie position, in state.js facelet order.
const POS = {
  U: (r, c) => [c - 1, 1, r - 1],
  R: (r, c) => [1, 1 - r, 1 - c],
  F: (r, c) => [c - 1, 1 - r, 1],
  D: (r, c) => [c - 1, -1, 1 - r],
  L: (r, c) => [-1, 1 - r, c - 1],
  B: (r, c) => [1 - c, 1 - r, -1],
};
/** Facelet i of the state string -> {face, row, col, p (cubie position), n (outward normal)}, state axes. */
export const FACELETS = [..."URFDLB"].flatMap((face) =>
  Array.from({ length: 9 }, (_, k) => ({ face, row: Math.floor(k / 3), col: k % 3, p: POS[face](Math.floor(k / 3), k % 3), n: NORMAL[face] })),
);

/** The rotation that turns a plane facing the viewer (+z in CSS) into the face with this letter. */
export const FACE_ROT = { U: ["X", 90], D: ["X", -90], R: ["Y", 90], L: ["Y", -90], F: ["Y", 0], B: ["Y", 180] };

/** CSS rotateX/rotateY/rotateZ(deg) applied to a point in CSS axes (matrices from the CSS Transforms spec). */
export function rotateCss(axis, deg, [x, y, z]) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  if (axis === "X") return [x, y * c - z * s, y * s + z * c];
  if (axis === "Y") return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

// A quarter turn with dir 1 (the way R, U, F turn) is rotateX(+90), rotateY(-90), rotateZ(+90) in CSS.
const CSS_SIGN = { x: 1, y: -1, z: 1 };
/** The rotation the view animates for one parsed move: rotate<axis>(deg) on the cubies whose coordinate is in layers. */
export function turnOf({ base, turns }) {
  const { axis, layers, dir } = moveInfo(base);
  const quarters = turns === 3 ? -1 : turns; // R' turns back one quarter, R2 forward two
  return { axis: axis.toUpperCase(), index: "xyz".indexOf(axis), layers, deg: CSS_SIGN[axis] * dir * quarters * 90 };
}

/** The face whose sense of turning a move follows (M follows L, x follows R, r follows R, ...). */
export function refFace(base) {
  const i = moveInfo(base);
  if (i.face) return i.face;
  if (base.endsWith("w")) return base[0]; // Rw is r
  return { r: "R", l: "L", u: "U", d: "D", f: "F", b: "B", M: "L", E: "D", S: "F", x: "R", y: "U", z: "F" }[base];
}

// View angles: the cube is turned by rotateY(y) first, then tilted by rotateX(x).
export const VIEWS = {
  home: { x: -28, y: -38 }, // U F R, the orientation a scramble is read in
  L: { x: -28, y: 52 },
  D: { x: 50, y: -38 },
  B: { x: -28, y: -142 },
};
export const viewFor = (base) => (VIEWS[refFace(base)] ? refFace(base) : "home");
/** Where a point (CSS axes) ends up on screen under a view: x right, y down, z towards the viewer. */
export const project = (view, p) => rotateCss("X", VIEWS[view].x, rotateCss("Y", VIEWS[view].y, p));

// ---------- DOM
const ARROW = (() => {
  // A 270-degree arc, clockwise as drawn (SVG y points down), with its head at the end.
  const r = 30, a0 = (120 * Math.PI) / 180, a1 = (30 * Math.PI) / 180;
  const pt = (a, rr = r) => [50 + rr * Math.cos(a), 50 + rr * Math.sin(a)].map((v) => v.toFixed(1));
  const [sx, sy] = pt(a0), [ex, ey] = pt(a1 - 0.18);
  const tip = pt(a1 + 0.22), h1 = pt(a1 - 0.12, r + 11), h2 = pt(a1 - 0.12, r - 11);
  const arc = `M${sx} ${sy}A${r} ${r} 0 1 1 ${ex} ${ey}`;
  const head = `${tip.join(" ")} ${h1.join(" ")} ${h2.join(" ")}`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><g class="cube-arrow__arc">` +
    `<path d="${arc}" class="cube-arrow__halo"/><polygon points="${head}" class="cube-arrow__halo"/>` +
    `<path d="${arc}" class="cube-arrow__line"/><polygon points="${head}" class="cube-arrow__head"/></g>` +
    `<text x="50" y="50" class="cube-arrow__two">2</text></svg>`;
})();

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const viewTf = (v) => `rotateX(${VIEWS[v].x}deg) rotateY(${VIEWS[v].y}deg)`;
const SWING_MS = 450;
const EASE = "cubic-bezier(0.45, 0, 0.25, 1)";

/**
 * Builds a cube inside el. size = edge length of the cube in px.
 * Returns {root, state(), reset(), set(state), move(text, {animate, keepView}) -> Promise, play(alg, {onStep}) -> Promise<bool>,
 * setSpeed(ms per quarter turn), destroy()}.
 */
export function createCube(el, { size = 120 } = {}) {
  const u = size / 3;
  const root = document.createElement("div");
  root.className = "cube3d";
  root.style.setProperty("--u", `${u}px`);
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", "Cube, white on top, green in front");
  const view = document.createElement("div");
  view.className = "cube3d__view";
  root.append(view);

  const cubies = []; // {el, p, tf}
  const stickers = new Array(54);
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    const p = [x, y, z], [cx, cy, cz] = toCss(p);
    const c = document.createElement("div");
    c.className = "cubie";
    const tf = `translate3d(${cx * u}px, ${cy * u}px, ${cz * u}px)`;
    c.style.transform = tf;
    for (const [f, [ax, deg]] of Object.entries(FACE_ROT)) {
      const face = document.createElement("div");
      face.className = "cubie__face";
      face.style.transform = `rotate${ax}(${deg}deg) translateZ(${u / 2}px)`;
      const i = FACELETS.findIndex((s) => s.face === f && s.p.every((v, k) => v === p[k]));
      if (i >= 0) {
        const s = document.createElement("i");
        s.className = "sticker";
        s.dataset.i = i;
        face.append(s);
        stickers[i] = s;
      }
      c.append(face);
    }
    view.append(c);
    cubies.push({ el: c, p, tf });
  }
  const arrows = {};
  for (const [f, [ax, deg]] of Object.entries(FACE_ROT)) {
    const a = document.createElement("div");
    a.className = "cube-arrow";
    a.style.transform = `rotate${ax}(${deg}deg) translateZ(${1.5 * u + Math.max(2, u * 0.06)}px)`;
    a.innerHTML = ARROW;
    view.append(a);
    arrows[f] = a;
  }
  el.append(root);

  let state = SOLVED, at = "home", quarterMs = 700, gen = 0, chain = Promise.resolve();
  const running = new Set();

  function draw(s) {
    state = s;
    stickers.forEach((el, i) => { el.dataset.f = s[i]; });
    root.dataset.state = s;
  }
  function setView(v) {
    at = v;
    view.style.transform = viewTf(v);
  }
  function showArrow(m) {
    for (const a of Object.values(arrows)) a.classList.remove("is-on", "is-ccw", "is-two");
    if (!m) return;
    const { dir } = moveInfo(m.base), f = refFace(m.base);
    // dir is relative to the +axis end; seen from an L, D or B side the same turn looks the other way.
    const positiveSide = "RUF".includes(f), sense = m.turns === 3 ? -dir : dir;
    const cw = (sense === 1) === positiveSide;
    arrows[f].classList.add("is-on");
    arrows[f].classList.toggle("is-ccw", m.turns !== 2 && !cw);
    arrows[f].classList.toggle("is-two", m.turns === 2);
  }
  function stop() {
    gen++;
    for (const a of running) a.cancel();
    running.clear();
    root.classList.remove("is-moving");
    for (const c of cubies) c.el.classList.remove("is-turning");
    showArrow(null);
  }
  const animate = (target, frames, ms) => {
    const a = target.animate(frames, { duration: ms, easing: EASE, fill: "forwards" });
    running.add(a);
    return a.finished.catch(() => {}).then(() => running.delete(a) && a);
  };
  async function swing(v, g) {
    if (at === v || g !== gen) return;
    const a = await animate(view, [{ transform: viewTf(at) }, { transform: viewTf(v) }], SWING_MS);
    if (g !== gen) return;
    setView(v);
    a?.cancel();
  }

  async function run(m, g, { animate: anim = true, keepView = false } = {}) {
    if (g !== gen) return;
    const after = applyMove(state, m), v = viewFor(m.base);
    if (!anim || reduced()) {
      // No motion: the state snaps, the view jumps to where the turn can be seen, the arrow stays to show the way.
      setView(anim ? v : "home");
      draw(after);
      showArrow(anim ? m : null);
      return;
    }
    await swing(v, g);
    if (g !== gen) return;
    const t = turnOf(m);
    const turning = cubies.filter((c) => t.layers.includes(c.p[t.index]));
    showArrow(m);
    root.classList.add("is-moving");
    turning.forEach((c) => c.el.classList.add("is-turning"));
    const ms = quarterMs * (m.turns === 2 ? 1.6 : 1);
    const anims = await Promise.all(turning.map((c) =>
      animate(c.el, [{ transform: `rotate${t.axis}(0deg) ${c.tf}` }, { transform: `rotate${t.axis}(${t.deg}deg) ${c.tf}` }], ms)));
    if (g !== gen) return;
    draw(after); // redraw from the logical state, then drop the transforms, in one frame
    anims.forEach((a) => a?.cancel());
    root.classList.remove("is-moving");
    turning.forEach((c) => c.el.classList.remove("is-turning"));
    showArrow(null);
    if (!keepView) await swing("home", g);
  }

  function move(text, opts) {
    const g = gen, moves = parseAlg(text);
    chain = chain.catch(() => {}).then(async () => { for (const m of moves) await run(m, g, opts); });
    return chain;
  }

  setView("home");
  draw(SOLVED);
  return {
    root,
    state: () => state,
    reset() { stop(); setView("home"); draw(SOLVED); },
    set(s) { stop(); setView("home"); draw(s); },
    move,
    /** Plays alg move by move. onStep(i, move) runs before each move; returning false stops. Resolves true when finished. */
    async play(alg, { onStep } = {}) {
      const moves = parseAlg(alg), g = gen;
      for (let i = 0; i < moves.length; i++) {
        if (g !== gen) return false;
        if (onStep?.(i, moves[i]) === false) { await swing("home", g); return false; }
        const next = moves[i + 1];
        await move(moves[i].text, { keepView: !!next && viewFor(next.base) === viewFor(moves[i].base) });
      }
      return g === gen;
    },
    setSpeed(ms) { quarterMs = ms; },
    destroy() { stop(); root.remove(); },
  };
}
