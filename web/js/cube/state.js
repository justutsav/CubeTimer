// Pure cube logic: no DOM, no dependencies. Every move is derived from sticker geometry.
// Axes: x = towards R, y = towards U, z = towards F. A sticker is a position p plus an outward normal n.
// Facelet string: faces in the order U R F D L B, 9 stickers each, read as when looking straight at the face
// (U has B at the top, D has F at the top, the four side faces have U at the top).

const FACES = "URFDLB";
const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
// (row, col) on the face -> [x, y, z] of that sticker
const POS = {
  U: (r, c) => [c - 1, 1, r - 1],
  R: (r, c) => [1, 1 - r, 1 - c],
  F: (r, c) => [c - 1, 1 - r, 1],
  D: (r, c) => [c - 1, -1, 1 - r],
  L: (r, c) => [-1, 1 - r, c - 1],
  B: (r, c) => [1 - c, 1 - r, -1],
};
// One quarter turn, clockwise when looking at the +axis end of the axis (the way R, U and F turn).
const ROT = {
  x: ([x, y, z]) => [x, z, -y],
  y: ([x, y, z]) => [-z, y, x],
  z: ([x, y, z]) => [y, -x, z],
};
const AXIS = { x: 0, y: 1, z: 2 };

const key = (p, n) => `${p}|${n}`;
const STICKERS = [];
const INDEX = new Map();
for (const f of FACES) {
  for (let k = 0; k < 9; k++) {
    const s = { p: POS[f](Math.floor(k / 3), k % 3), n: NORMAL[f] };
    INDEX.set(key(s.p, s.n), STICKERS.push(s) - 1);
  }
}

export const SOLVED = [...FACES].map((f) => f.repeat(9)).join("");

// base -> [axis, layers, dir, face]. dir 1 = turns like R/U/F (clockwise seen from the +axis end), -1 = the opposite.
const ALL = [-1, 0, 1];
const INFO = {
  R: ["x", [1], 1, "R"], L: ["x", [-1], -1, "L"],
  U: ["y", [1], 1, "U"], D: ["y", [-1], -1, "D"],
  F: ["z", [1], 1, "F"], B: ["z", [-1], -1, "B"],
  r: ["x", [0, 1], 1, null], l: ["x", [-1, 0], -1, null], // r = R M', l = L M
  u: ["y", [0, 1], 1, null], d: ["y", [-1, 0], -1, null], // u = U E', d = D E
  f: ["z", [0, 1], 1, null], b: ["z", [-1, 0], -1, null], // f = F S,  b = B S'
  M: ["x", [0], -1, null], E: ["y", [0], -1, null], S: ["z", [0], 1, null], // follow L, D, F
  x: ["x", ALL, 1, null], y: ["y", ALL, 1, null], z: ["z", ALL, 1, null], // follow R, U, F
};
for (const f of "UDLRFB") INFO[f + "w"] = INFO[f.toLowerCase()];

export const MOVES = Object.freeze(Object.keys(INFO));

export function moveInfo(base) {
  const i = INFO[base];
  if (!i) throw new Error(`Unknown move "${base}"`);
  return { axis: i[0], layers: [...i[1]], dir: i[2], face: i[3] };
}

const TOKEN = /^([UDLRFB]w?|[udlrfb]|[MES]|[xyz])(2'?|')?$/;
const SUFFIX = ["", "2", "'"];

export function parseAlg(text) {
  const out = [];
  for (const t of String(text).split(/\s+/).filter(Boolean)) {
    const m = TOKEN.exec(t);
    if (!m) throw new Error(`Bad move "${t}"`);
    out.push({ base: m[1], turns: !m[2] ? 1 : m[2] === "'" ? 3 : 2, text: t });
  }
  return out;
}

const QUARTER = {}; // base -> one quarter turn as written, as a list of [from, to] facelet indices
function quarter(base) {
  if (QUARTER[base]) return QUARTER[base];
  const { axis, layers, dir } = moveInfo(base);
  const steps = dir === 1 ? 1 : 3;
  return (QUARTER[base] = STICKERS.map(({ p, n }, from) => {
    if (!layers.includes(p[AXIS[axis]])) return [from, from];
    for (let i = 0; i < steps; i++) { p = ROT[axis](p); n = ROT[axis](n); }
    return [from, INDEX.get(key(p, n))];
  }));
}

export function applyMove(state, move) {
  if (typeof state !== "string" || state.length !== 54) throw new Error("State must be a 54-character string");
  const { base, turns } = move ?? {};
  const q = quarter(base);
  for (let t = 0; t < turns; t++) {
    const next = new Array(54);
    for (const [from, to] of q) next[to] = state[from];
    state = next.join("");
  }
  return state;
}

export const applyAlg = (state, text) => parseAlg(text).reduce(applyMove, state);

export const invert = (text) =>
  parseAlg(text).reverse().map((m) => m.base + SUFFIX[(m.turns === 2 ? 2 : 4 - m.turns) - 1]).join(" ");
