// The 3D view must turn the way state.js says. Apply the exact rotation the view animates to every sticker's
// position and normal and check the result is applyMove()'s permutation; then check what a viewer sees.
import test from "node:test";
import assert from "node:assert/strict";
import { SOLVED, MOVES, parseAlg, applyMove } from "../../web/js/cube/state.js";
import { FACELETS, FACE_ROT, VIEWS, rotateCss, toCss, fromCss, turnOf, viewFor, refFace, project } from "../../web/js/cube/view.js";

const round = (v) => v.map((x) => Math.round(x) + 0); // + 0 turns -0 into 0
const key = (p, n) => `${round(p)}|${round(n)}`;
const AT = new Map(FACELETS.map((s, i) => [key(s.p, s.n), i]));
// 54 different labels, so any wrong sticker shows up
const LABELLED = Array.from({ length: 54 }, (_, i) => String.fromCharCode(48 + i)).join("");
assert.equal(new Set(LABELLED).size, SOLVED.length);

function animated(state, move) {
  const t = turnOf(move);
  const next = [...state];
  FACELETS.forEach(({ p, n }, i) => {
    if (!t.layers.includes(p[t.index])) return;
    const q = fromCss(rotateCss(t.axis, t.deg, toCss(p)));
    const m = fromCss(rotateCss(t.axis, t.deg, toCss(n)));
    const j = AT.get(key(q, m));
    assert.notEqual(j, undefined, `${move.text}: sticker ${i} lands nowhere`);
    next[j] = state[i];
  });
  return next.join("");
}

const ALL_TEXTS = MOVES.flatMap((b) => [b, b + "'", b + "2"]);

test("every move the view animates (faces, primes, doubles, wide, slices, x y z) gives applyMove's result", () => {
  assert.equal(ALL_TEXTS.length, 72); // 24 bases incl. Uw..Bw, 3 forms each
  for (const text of ALL_TEXTS) {
    const [m] = parseAlg(text);
    assert.equal(animated(LABELLED, m), applyMove(LABELLED, m), text);
  }
});

test("a whole scramble animated move by move matches applyAlg", () => {
  const alg = "R U2 F' L2 D B2 U' R2 F2 L' U R' D2 B M E' S2 r' u d2 x y' z2";
  let a = LABELLED, b = LABELLED;
  for (const m of parseAlg(alg)) { a = animated(a, m); b = applyMove(b, m); }
  assert.equal(a, b);
});

test("each face plane is rotated to face outward on its own side", () => {
  for (const [f, [ax, deg]] of Object.entries(FACE_ROT)) {
    const n = FACELETS.find((s) => s.face === f).n;
    assert.deepEqual(round(rotateCss(ax, deg, [0, 0, 1])), round(toCss(n)), f);
  }
});

const screen = (view, s) => ({ pos: project(view, toCss(s.p)), normal: project(view, toCss(s.n)) });

test("home view shows exactly U, F and R, read in state order", () => {
  const visible = new Set(FACELETS.filter((s) => screen("home", s).normal[2] > 0).map((s) => s.face));
  assert.deepEqual([...visible].sort(), ["F", "R", "U"]);
  for (const f of "UFR") {
    const at = (r, c) => screen("home", FACELETS.find((s) => s.face === f && s.row === r && s.col === c)).pos;
    // row 0 is drawn above row 2 and column 0 left of column 2, as the facelet string is read
    for (let k = 0; k < 3; k++) {
      assert.ok(at(0, k)[1] < at(2, k)[1], `${f}: row 0 above row 2 at col ${k}`);
      assert.ok(at(k, 0)[0] < at(k, 2)[0], `${f}: col 0 left of col 2 at row ${k}`);
    }
  }
  // the up face is on top of the picture, front faces the viewer more than right does
  const centre = (f) => screen("home", FACELETS.find((s) => s.face === f && s.row === 1 && s.col === 1));
  assert.ok(centre("U").pos[1] < centre("F").pos[1]);
  assert.ok(centre("F").normal[2] > centre("R").normal[2]);
});

test("for L, D and B moves the view swings so that face is the one facing the viewer most", () => {
  for (const f of "LDB") {
    const facing = [..."URFDLB"].sort((a, b) =>
      screen(f, FACELETS.find((s) => s.face === b)).normal[2] - screen(f, FACELETS.find((s) => s.face === a)).normal[2]);
    assert.equal(facing[0], f, `view ${f}: ${facing.join("")}`);
  }
  for (const [base, v] of [["R", "home"], ["U", "home"], ["F", "home"], ["L", "L"], ["D", "D"], ["B", "B"], ["Lw", "L"],
    ["b", "B"], ["M", "L"], ["E", "D"], ["S", "home"], ["x", "home"], ["y", "home"], ["z", "home"]]) {
    assert.equal(viewFor(base), v, base);
  }
  assert.equal(refFace("Rw"), "R");
  assert.deepEqual(Object.keys(VIEWS).sort(), ["B", "D", "L", "home"]);
});
