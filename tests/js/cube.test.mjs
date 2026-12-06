import test from "node:test";
import assert from "node:assert/strict";
import { SOLVED, MOVES, parseAlg, applyMove, applyAlg, invert, moveInfo } from "../../web/js/cube/state.js";

const FACES = "URFDLB";
const face = (s, f) => s.slice(FACES.indexOf(f) * 9, FACES.indexOf(f) * 9 + 9);
const OPPOSITE = { U: "D", D: "U", R: "L", L: "R", F: "B", B: "F" };
const centre = (s, f) => face(s, f)[4];
// Solved up to recolouring: every face one colour, all six colours different.
const solvedUpToColours = (s) =>
  new Set([...FACES].map((f) => face(s, f))).size === 6 && [...FACES].every((f) => new Set(face(s, f)).size === 1);

test("SOLVED is 54 chars, 9 per face in U R F D L B order", () => {
  assert.equal(SOLVED, "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB");
});

// Independent hand-checked results (standard facelet convention).
test("R and U on a solved cube match known facelet strings", () => {
  assert.equal(applyAlg(SOLVED, "R"), "UUFUUFUUFRRRRRRRRRFFDFFDFFDDDBDDBDDBLLLLLLLLLUBBUBBUBB");
  assert.equal(applyAlg(SOLVED, "U"), "UUUUUUUUU" + "BBBRRRRRR" + "RRRFFFFFF" + "DDDDDDDDD" + "FFFLLLLLL" + "LLLBBBBBB");
});

test("every base move four times is the identity, and once is not", () => {
  for (const base of MOVES) {
    const m = { base, turns: 1 };
    let s = SOLVED;
    for (let i = 0; i < 4; i++) {
      s = applyMove(s, m);
      if (i < 3 && !"xyz".includes(base)) assert.notEqual(s, SOLVED, base);
    }
    assert.equal(s, SOLVED, base);
    assert.equal(applyMove(applyMove(SOLVED, m), { base, turns: 3 }), SOLVED, `${base} then ${base}'`);
    assert.equal(applyMove(SOLVED, { base, turns: 2 }), applyMove(applyMove(SOLVED, m), m), `${base}2`);
  }
});

test("known orders: (R U R' U') x6 and (R U) x105 are the identity, and no fewer", () => {
  for (const [alg, order] of [["R U R' U'", 6], ["R U", 105]]) {
    let s = SOLVED;
    for (let i = 1; i <= order; i++) {
      s = applyAlg(s, alg);
      assert.equal(s === SOLVED, i === order, `${alg} x${i}`);
    }
  }
});

test("M2 E2 S2 gives a checkerboard", () => {
  const s = applyAlg(SOLVED, "M2 E2 S2");
  for (const f of FACES) {
    const g = face(s, f);
    for (const i of [0, 2, 4, 6, 8]) assert.equal(g[i], f, `${f} centre/corner ${i}`);
    for (const i of [1, 3, 5, 7]) assert.equal(g[i], OPPOSITE[f], `${f} edge ${i}`);
  }
});

test("slices and rotations follow L, D, F and R, U, F", () => {
  // Centre that ends up on the named face after one turn.
  const after = (alg, f) => centre(applyAlg(SOLVED, alg), f);
  assert.equal(after("M", "U"), "B"); // like L: B goes up
  assert.equal(after("M", "F"), "U");
  assert.equal(after("E", "R"), "F"); // like D: front goes right
  assert.equal(after("S", "R"), "U"); // like F: up goes right
  assert.equal(after("x", "U"), "F"); // like R: front goes up
  assert.equal(after("y", "L"), "F"); // like U: front goes left
  assert.equal(after("z", "R"), "U"); // like F: up goes right
  assert.equal(applyAlg(SOLVED, "x"), applyAlg(SOLVED, "R M' L'"));
  assert.equal(applyAlg(SOLVED, "y"), applyAlg(SOLVED, "U E' D'"));
  assert.equal(applyAlg(SOLVED, "z"), applyAlg(SOLVED, "F S B'"));
});

test("x y z keep the cube solved up to recolouring; x x' is the identity", () => {
  for (const alg of ["x", "y", "z", "x y z", "x2 y' z", "z2 y x'"]) {
    assert.ok(solvedUpToColours(applyAlg(SOLVED, alg)), alg);
    assert.notEqual(applyAlg(SOLVED, alg), SOLVED, alg);
  }
  assert.equal(applyAlg(SOLVED, "x x'"), SOLVED);
  // a rotation does not change how a turn mixes the cube: x R x' is R (same axis)
  assert.equal(applyAlg(SOLVED, "x R x'"), applyAlg(SOLVED, "R"));
});

test("wide moves: r = R M', l = L M, u = U E', d = D E, f = F S, b = B S'", () => {
  for (const [wide, parts] of [["r", "R M'"], ["l", "L M"], ["u", "U E'"], ["d", "D E"], ["f", "F S"], ["b", "B S'"]]) {
    assert.equal(applyAlg(SOLVED, wide), applyAlg(SOLVED, parts), wide);
    assert.equal(applyAlg(SOLVED, wide.toUpperCase() + "w2"), applyAlg(SOLVED, wide + "2"));
  }
});

test("alg followed by its inverse is the identity for 50 random scrambles", () => {
  let seed = 12345; // fixed seed so a failure is reproducible
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const suffix = ["", "2", "'"];
  for (let i = 0; i < 50; i++) {
    const s = Array.from({ length: 5 + rnd(30) }, () => MOVES[rnd(MOVES.length)] + suffix[rnd(3)]).join(" ");
    assert.equal(applyAlg(applyAlg(SOLVED, s), invert(s)), SOLVED, s);
  }
});

test("invert", () => {
  assert.equal(invert("R U R'"), "R U' R'");
  assert.equal(invert("R2 Fw' x2'"), "x2 Fw R2");
  assert.equal(invert(""), "");
});

test("parseAlg", () => {
  assert.deepEqual(parseAlg("R2 U' Fw x"), [
    { base: "R", turns: 2, text: "R2" },
    { base: "U", turns: 3, text: "U'" },
    { base: "Fw", turns: 1, text: "Fw" },
    { base: "x", turns: 1, text: "x" },
  ]);
  assert.deepEqual(parseAlg("  "), []);
  assert.equal(parseAlg("R2'")[0].turns, 2);
  for (const bad of ["Q", "R3", "RR", "Rw2w", "rw", "R''", "m", "2R"]) assert.throws(() => parseAlg(bad), bad);
  assert.throws(() => applyMove(SOLVED, { base: "Q", turns: 1 }));
  assert.throws(() => applyMove("UUU", { base: "R", turns: 1 }));
});

test("moveInfo: axis, layers and direction for the view", () => {
  assert.deepEqual(moveInfo("R"), { axis: "x", layers: [1], dir: 1, face: "R" });
  assert.deepEqual(moveInfo("L"), { axis: "x", layers: [-1], dir: -1, face: "L" });
  assert.deepEqual(moveInfo("D"), { axis: "y", layers: [-1], dir: -1, face: "D" });
  assert.deepEqual(moveInfo("B"), { axis: "z", layers: [-1], dir: -1, face: "B" });
  assert.deepEqual(moveInfo("M"), { axis: "x", layers: [0], dir: -1, face: null });
  assert.deepEqual(moveInfo("r"), { axis: "x", layers: [0, 1], dir: 1, face: null });
  assert.deepEqual(moveInfo("Rw"), moveInfo("r"));
  assert.deepEqual(moveInfo("y"), { axis: "y", layers: [-1, 0, 1], dir: 1, face: null });
  assert.throws(() => moveInfo("Q"));
  for (const base of MOVES) {
    const i = moveInfo(base);
    assert.ok(["x", "y", "z"].includes(i.axis) && [1, -1].includes(i.dir) && i.layers.every((l) => [-1, 0, 1].includes(l)), base);
  }
});
