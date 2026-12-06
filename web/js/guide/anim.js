// Guide animations: short looping walkthroughs drawn as inline SVG of the real controls.
// Each one is a list of steps over one SVG. Elements in the SVG say how they look at each step:
//   data-on="1-3,5"         visible only at these steps
//   data-at="0:0,40|7:0,0"  translate(x, y) from that step on (CSS transition does the move)
//   data-text="0:0.00|3:12.43"  text from that step on
//   data-cls="0:down|2:"    one extra class from that step on ("" = none)
// A step: { cap, ms, at: [x, y] (pointer position; none = pointer hidden), tap: taps (0 = none),
//           ptr: "mouse" | "finger", li: number of the written step it shows, count: [selector, from, to] }.
// Plays only while on screen, never while body.running, never under prefers-reduced-motion
// (a numbered list of still frames is shown instead).
import { icon } from "../icons.js";

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const players = new Set();
const kickAll = () => players.forEach((p) => p.kick());
reduce.addEventListener("change", kickAll);
document.addEventListener("visibilitychange", kickAll);
const seen = new IntersectionObserver((entries) => entries.forEach((e) => {
  const p = e.target._player;
  if (p) { p.seen = e.isIntersecting; p.kick(); }
}));

// ---------- drawing helpers (all colours come from tokens through the classes in guide.css)
const R = (x, y, w, h, cls, rx = 0, extra = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${cls}" ${extra}/>`;
const T = (x, y, size, text, cls = "", extra = "") => `<text x="${x}" y="${y}" font-size="${size}" class="${cls}" ${extra}>${text}</text>`;
const mid = 'text-anchor="middle"';

/** A cube seen from above, white top, green front, red right (like the logo). */
function cube(cx, cy, s) {
  const k = 0.866 * s, h = s / 2, g = 0.1;
  const face = (o, a, b, fill) => {
    let out = "";
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const p = (u, v) => `${(o[0] + a[0] * u + b[0] * v).toFixed(1)},${(o[1] + a[1] * u + b[1] * v).toFixed(1)}`;
      const u0 = (i + g) / 3, u1 = (i + 1 - g) / 3, v0 = (j + g) / 3, v1 = (j + 1 - g) / 3;
      out += `<polygon points="${p(u0, v0)} ${p(u1, v0)} ${p(u1, v1)} ${p(u0, v1)}" style="fill:var(${fill})"/>`;
    }
    return out;
  };
  const body = `<polygon points="${cx},${cy - s} ${cx + k},${cy - h} ${cx + k},${cy + h} ${cx},${cy + s} ${cx - k},${cy + h} ${cx - k},${cy - h}" style="fill:var(--cube-body)"/>`;
  return body + face([cx - k, cy - h], [k, -h], [k, h], "--cube-u") + face([cx - k, cy - h], [k, h], [0, s], "--cube-f") + face([cx, cy], [k, -h], [0, s], "--cube-r");
}

/** A QR-looking square (not a real code): three finder squares and a fixed scatter of modules. */
function qr(x, y, size) {
  const n = 21, m = size / n;
  let seed = 7, out = R(x - m, y - m, size + 2 * m, size + 2 * m, "f-surf");
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const finder = (fx, fy) => R(x + fx * m, y + fy * m, 7 * m, 7 * m, "f-ink") + R(x + (fx + 1) * m, y + (fy + 1) * m, 5 * m, 5 * m, "f-surf") + R(x + (fx + 2) * m, y + (fy + 2) * m, 3 * m, 3 * m, "f-ink");
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const inFinder = (i < 8 && j < 8) || (i > 12 && j < 8) || (i < 8 && j > 12);
    if (!inFinder && rnd() < 0.45) out += R((x + i * m).toFixed(1), (y + j * m).toFixed(1), m.toFixed(2), m.toFixed(2), "f-ink");
  }
  return `<g class="a-light">${out}${finder(0, 0)}${finder(14, 0)}${finder(0, 14)}</g>`;
}

/** A keyboard key; the pressed look is a second layer faded in, so only opacity animates. */
function key(x, y, w, label, cls = "", data = "") {
  const lab = (c) => (label ? T(x + w / 2, y + 14.5, 9, label, c, mid) : "");
  return `<g class="key ${cls}" ${data}>${R(x, y, w, 21, "key__cap", 4)}${lab(label.length > 1 ? "f-ink2 mono" : "f-ink mono")}` +
    `<g class="key__on">${R(x, y, w, 21, "f-ink", 4)}${lab("f-bg mono")}</g></g>`;
}
const button = (x, y, w, label, cls = "", h = 18) =>
  R(x, y, w, h, cls === "primary" ? "f-primary" : "f-surf s-control", 4) + T(x + w / 2, y + h / 2 + 3.2, 9, label, cls === "primary" ? "f-onprimary w5" : "f-ink w5", mid);
const plusBtn = (x, y, w, label) => R(x, y, w, 18, "f-surf s-control", 4) +
  `<path d="M${x + 8} ${y + 9}h6M${x + 11} ${y + 6}v6" class="s-ink" stroke-width="1.2"/>` + T(x + 17, y + 12.2, 9, label, "f-ink w5");
const camLabel = (x, y, text) => R(x, y, text.length * 4.9 + 10, 13, "f-chip", 2) + T(x + 5, y + 9.5, 9, text, "f-white");

// ---------- 1. the keys: hold Space, let go, any key stops, 2 and D
function keysScene() {
  const row1 = [["Esc", 30], ["1", 22], ["2", 22], ["3", 22], ["4", 22], ["5", 22], ["6", 22], ["Backspace", 62]];
  const row2 = ["A", "S", "D", "F", "G", "H", "J", "K", "L"];
  let keys = "", x = 26;
  for (const [l, w] of row1) {
    const data = l === "2" ? 'data-cls="0:|4:tap|5:"' : "";
    keys += key(x, 108, w, l === "1" || +l > 2 ? "" : l, "", data);
    x += w + 4;
  }
  row2.forEach((l, i) => { keys += key(38 + i * 26, 133, 22, l === "D" ? "D" : "", "", l === "D" ? 'data-cls="0:|5:tap"' : ""); });
  keys += key(82, 158, 156, "Space", "", 'data-cls="0:down|2:|3:tap|4:"');
  return R(16, 10, 288, 84, "f-surf s-rule", 8) +
    T(160, 62, 38, "0.00", "num k-num", `${mid} data-text="0:0.00|3:12.43|4:14.43+|5:DNF(12.43)" data-cls="0:holding|1:armed|2:"`) +
    T(160, 82, 9, "", "f-ink2", `${mid} data-text="0:Keep holding…|1:Let go to start|2:Press any key to stop|3:Saved|4:2 seconds added|5:Did not finish"`) +
    R(16, 100, 288, 88, "f-surf s-rule", 8) + keys;
}
const keys = {
  label: "The timer keys: hold Space until the time turns green, let go to start, press any key to stop, then 2 or D",
  w: 320, h: 200, svg: keysScene(),
  steps: [
    { cap: "Hold Space. The time turns red.", ms: 1300, li: 2 },
    { cap: "After 0.3 seconds it turns green.", ms: 1300, li: 2 },
    { cap: "Let go. The timer runs.", ms: 2000, li: 3, count: [".k-num", 0, 12.43] },
    { cap: "Press any key to stop.", ms: 1600, li: 4 },
    { cap: "Press 2 to add 2 seconds.", ms: 1600, li: 5 },
    { cap: "Press D for did not finish.", ms: 2000, li: 5 },
  ],
};

// the side panel of the Timer tab in miniature: the time and the camera list
const side = (cam) => `${T(274, 32, 18, "0.00", "num w2", mid)}${T(242, 54, 9, "Cameras", "f-ink2")}` +
  `<g data-on="${cam}"><circle cx="246" cy="67" r="3" class="f-armed"/>${T(253, 70, 9, "Built-in", "f-ink")}</g>` +
  `<g data-on="0-${cam - 1}">${T(242, 70, 9, "None yet", "f-ink3")}</g>`;

function computerScene() {
  return R(10, 10, 220, 124, "f-stage", 4) +
    `<g class="a-dark" data-on="0-2">${T(120, 68, 10, "No camera yet", "f-ink2", mid)}${T(120, 82, 9, "Click Add camera to add one", "f-ink3", mid)}</g>` +
    `<g class="a-dark pop" data-on="3">${R(10, 10, 220, 124, "f-s2", 4)}${cube(120, 68, 34)}${camLabel(16, 115, "Built-in camera")}</g>` +
    side(3) +
    R(10, 142, 64, 18, "f-surf s-field", 4) + T(16, 154, 9, "Default", "f-ink") +
    button(80, 142, 52, "Edit layout") + plusBtn(138, 142, 72, "Add camera") +
    // the browser's own permission question
    `<g class="pop" data-on="1">${R(14, 14, 156, 62, "f-surf s-rule pop-shadow", 8)}${T(24, 32, 10, "Use your camera?", "f-ink w6")}` +
    `${T(24, 46, 9, "This page wants to use it.", "f-ink2")}${button(78, 52, 40, "Block")}${button(122, 52, 40, "Allow", "primary")}</g>` +
    // the Add camera dialog
    `<g class="pop" data-on="2">${R(0, 0, 320, 200, "f-scrim")}${R(46, 22, 196, 116, "f-surf", 8)}${T(58, 42, 11, "Add camera", "f-ink w6")}` +
    `<g class="a-dark">${R(58, 52, 52, 30, "f-stage", 3)}${cube(84, 67, 11)}</g>` +
    `${T(118, 64, 9, "Built-in camera", "f-ink w5")}${T(118, 76, 9, "Live", "f-ink2")}${button(200, 58, 32, "Add", "primary")}` +
    `${R(58, 92, 174, 1, "f-rule")}<g transform="translate(58 102)">${qr(4, 4, 22)}</g>${T(98, 112, 9, "Phone", "f-ink w5")}${T(98, 124, 9, "Scan the code with it", "f-ink2")}</g>`;
}
const computer = {
  label: "Adding this computer's camera: click Add camera, allow the camera, click Add",
  w: 320, h: 172, svg: computerScene(),
  steps: [
    { cap: "Click Add camera.", at: [171, 151], tap: 1, ms: 1500, li: 1 },
    { cap: "The browser asks first. Click Allow.", at: [142, 61], tap: 1, ms: 1600, li: 2 },
    { cap: "Click Add next to the camera.", at: [216, 67], tap: 1, ms: 1600, li: 3 },
    { cap: "Its picture appears.", ms: 2200, li: 4 },
  ],
};

// ---------- phone by QR code
function qrScene() {
  const phone = R(226, 20, 86, 166, "f-surf s-ink", 13, 'stroke-width="1.5"') + R(259, 26, 20, 3, "f-rule", 1.5);
  return R(8, 16, 204, 140, "f-surf s-rule", 6) + R(0, 156, 220, 8, "f-s2 s-rule", 4) +
    R(16, 24, 188, 104, "f-stage", 3) +
    `<g class="a-dark" data-on="0-3">${T(110, 80, 9, "Your cameras show here", "f-ink3", mid)}</g>` +
    `<g class="a-dark pop" data-on="4">${R(20, 28, 180, 96, "f-s2", 2)}${cube(110, 74, 28)}${camLabel(24, 107, "Phone")}</g>` +
    plusBtn(16, 133, 72, "Add camera") +
    `<g class="pop" data-on="1-3">${R(30, 30, 160, 92, "f-surf s-rule", 6)}${T(40, 46, 10, "Add camera", "f-ink w6")}` +
    `${qr(42, 56, 50)}${T(104, 66, 10, "Phone", "f-ink w5")}${T(104, 80, 9, "Scan with the", "f-ink2")}${T(104, 92, 9, "phone's camera", "f-ink2")}</g>` +
    phone +
    `<g data-on="0-1">${R(232, 34, 74, 146, "f-s2", 3)}${T(269, 104, 9, "Camera app", "f-ink2", mid)}</g>` +
    `<g class="a-dark" data-on="2">${R(232, 34, 74, 146, "f-stage", 3)}<g transform="translate(-3 0)">${qr(255, 78, 30)}</g>` +
    `<path d="M246 70v-6h6M286 64h6v6M246 116v6h6M286 122h6v-6" class="s-white" stroke-width="1.5" fill="none"/>` +
    `<g class="pop">${R(240, 148, 58, 18, "f-surf", 9)}${T(269, 160, 9, "Open link", "f-ink w5", mid)}</g></g>` +
    `<g data-on="3">${R(232, 34, 74, 146, "f-bg", 3)}${T(269, 84, 10, "Cube Timer", "f-ink w6", mid)}` +
    `${R(236, 100, 66, 20, "f-primary", 10)}${T(269, 113.5, 9, "Start camera", "f-onprimary w5", mid)}</g>` +
    `<g data-on="4">${R(232, 34, 74, 146, "f-bg", 3)}<g class="a-dark">${R(236, 44, 66, 90, "f-stage", 3)}${cube(269, 86, 16)}</g>` +
    `<circle cx="248" cy="152" r="3" class="f-armed"/>${T(255, 155, 9, "Connected", "f-ink")}</g>`;
}
const qrPhone = {
  label: "Connecting a phone by QR code: click Add camera, scan the code with the phone, tap Start camera, the picture appears",
  w: 320, h: 200, svg: qrScene(),
  steps: [
    { cap: "Click Add camera.", at: [49, 142], tap: 1, ms: 1500, li: 1 },
    { cap: "A QR code appears.", ms: 1500, li: 1 },
    { cap: "Scan it with the phone. Tap the link.", at: [269, 157], ptr: "finger", tap: 1, ms: 1900, li: 2 },
    { cap: "Tap Start camera, then Allow.", at: [269, 110], ptr: "finger", tap: 1, ms: 1900, li: 3 },
    { cap: "The phone's picture appears.", ms: 2400, li: 4 },
  ],
};

// ---------- Android: Developer options and USB debugging (phone screens)
const back = `<path d="M30 42l-6 6 6 6M24 48h14" class="s-ink" stroke-width="1.6" fill="none"/>`;
const rows = (y0, h, labels, hi) => labels.map((l, i) =>
  (i === hi ? R(14, y0 + i * h, 152, h, "f-accentbg") : "") + T(24, y0 + i * h + h / 2 + 3.5, 10, l, "f-ink") +
  R(24, y0 + (i + 1) * h, 132, 0.6, "f-rule")).join("");
const sw = (y, cls, data) => `<g class="sw ${cls}" ${data}>${R(134, y, 22, 12, "sw__track", 6)}<circle cx="140" cy="${y + 6}" r="4" class="sw__knob"/></g>`;
const screen = (on, body) => `<g data-on="${on}">${R(14, 24, 152, 270, "f-bg")}${body}</g>`;

function devScene() {
  const settings = ["Network & internet", "Connected devices", "Apps", "Notifications", "Battery", "Display", "System", "About phone"];
  const about = ["Phone name", "Model", "Android version", "Status", "Legal information", "Build number"];
  const system = ["Languages", "Gestures", "Date & time", "Developer options", "Reset options"];
  return `<g class="cable" data-at="0:0,46|7:0,0"><path d="M90 340v-28" class="s-ink" stroke-width="4" fill="none"/>${R(83, 300, 14, 14, "f-ink", 2)}</g>` +
    R(6, 4, 168, 300, "f-surf s-ink", 22, 'stroke-width="2"') + R(72, 12, 36, 4, "f-rule", 2) +
    screen("0,4", T(22, 54, 16, "Settings", "f-ink w6") + R(22, 64, 136, 20, "f-s2", 10) + T(34, 77, 9, "Search settings", "f-ink3") +
      `<g data-on="0">${rows(92, 25, settings, 7)}</g><g data-on="4">${rows(92, 25, settings, 6)}</g>`) +
    screen("1-3", back + T(22, 80, 14, "About phone", "f-ink w6") + rows(92, 28, about, 5) +
      `<g class="pop" data-on="1">${R(22, 258, 136, 30, "f-ink", 15)}${T(90, 270, 9, "You are now 3 steps away", "f-bg", mid)}${T(90, 281, 9, "from being a developer.", "f-bg", mid)}</g>` +
      `<g class="pop" data-on="2">${R(28, 262, 124, 22, "f-ink", 11)}${T(90, 276, 9, "You are now a developer!", "f-bg", mid)}</g>`) +
    screen("5", back + T(22, 80, 14, "System", "f-ink w6") + rows(92, 28, system, 3)) +
    screen("6-8", back + T(22, 80, 14, "Developer options", "f-ink w6") +
      R(18, 92, 144, 28, "f-s2", 14) + T(28, 109.5, 10, "Use developer options", "f-ink w5") + sw(100, "on", "") +
      rows(128, 30, ["Stay awake", "USB debugging", "Wireless debugging"], -1) +
      sw(137, "", "") + sw(167, "", 'data-cls="0:|6:on"') + sw(197, "", "")) +
    `<g class="pop" data-on="8">${R(14, 24, 152, 270, "f-scrim")}${R(22, 92, 136, 140, "f-surf", 12)}` +
      `${T(32, 114, 12, "Allow USB", "f-ink w6")}${T(32, 129, 12, "debugging?", "f-ink w6")}` +
      `${T(32, 147, 9, "The computer's RSA key", "f-ink2")}${T(32, 158, 9, "fingerprint is:", "f-ink2")}${R(32, 164, 112, 5, "f-rule", 2)}` +
      `${R(32, 178, 9, 9, "f-accent", 2)}<path d="M34 182.5l2 2 3.5-4" class="s-bg" stroke-width="1.3" fill="none"/>` +
      `${T(46, 186, 9, "Always allow from", "f-ink")}${T(46, 197, 9, "this computer", "f-ink")}` +
      `${T(84, 220, 10, "Cancel", "f-accent w5")}${T(128, 220, 10, "Allow", "f-accent w5")}</g>` +
    screen("9", T(90, 120, 15, "Cube Timer", "f-ink w6", mid) + T(90, 138, 9, "Tap to film your solves", "f-ink2", mid) +
      R(46, 156, 88, 28, "f-primary", 14) + T(90, 174, 10, "Start camera", "f-onprimary w5", mid));
}
const usb = {
  label: "Turning on Developer options and USB debugging on an Android phone",
  w: 180, h: 340, phone: true, svg: devScene(),
  steps: [
    { cap: "Open Settings. Tap About phone.", at: [90, 280], tap: 1, ms: 1600, li: 1 },
    { cap: "Tap Build number seven times.", at: [90, 246], tap: 7, ms: 3400, li: 2 },
    { cap: "You are now a developer.", at: [90, 246], ms: 1700, li: 2 },
    { cap: "Go back.", at: [30, 48], tap: 1, ms: 1300, li: 3 },
    { cap: "Tap System.", at: [90, 254], tap: 1, ms: 1400, li: 3 },
    { cap: "Tap Developer options.", at: [90, 190], tap: 1, ms: 1500, li: 3 },
    { cap: "Turn on USB debugging.", at: [145, 173], tap: 1, ms: 1700, li: 4 },
    { cap: "Plug the phone into this computer.", ms: 1800, li: 5 },
    { cap: "Allow USB debugging? Tap Allow.", at: [140, 216], tap: 1, ms: 1900, li: 6 },
    { cap: "Tap Start camera.", at: [90, 170], tap: 1, ms: 2200, li: 7 },
  ],
};

// ---------- layouts: edit, drag a box, undo, save as
function layoutScene() {
  const outline = (x, y, w, h) => R(x, y, w, h, "dash", 2);
  const handles = (x, y, w, h) => [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([a, b]) => R(a - 2.5, b - 2.5, 5, 5, "f-white s-accent", 1)).join("");
  return R(10, 10, 220, 124, "f-stage", 4) +
    `<g class="a-dark">${R(16, 16, 128, 76, "f-s2", 2)}${cube(80, 54, 22)}${camLabel(20, 77, "Camera 1")}` +
    R(16, 98, 208, 30, "f-s2", 2) + T(120, 120, 20, "12.43", "num w2 f-ink", mid) +
    `<g data-on="1-5">${outline(16, 16, 128, 76)}${outline(16, 98, 208, 30)}</g>` +
    `<g class="move" data-at="0:0,0|2:-44,34|3:0,0">${R(150, 16, 74, 76, "f-s2", 2)}${cube(187, 52, 15)}${camLabel(154, 77, "Camera 2")}` +
    `<g data-on="1-5">${R(150, 16, 74, 76, "f-none s-accent", 2, 'stroke-width="1.5"')}${handles(150, 16, 74, 76)}</g></g></g>` +
    // side: normal, then the elements panel
    `<g data-on="0">${T(274, 32, 18, "12.43", "num w2", mid)}${T(242, 54, 9, "ao5", "f-ink2")}${T(306, 54, 9, "13.02", "num f-ink", 'text-anchor="end"')}` +
    `${T(242, 68, 9, "ao12", "f-ink2")}${T(306, 68, 9, "13.87", "num f-ink", 'text-anchor="end"')}</g>` +
    `<g data-on="1-5">${T(240, 22, 10, "Edit layout", "f-ink w6")}` +
    ["Camera 1", "Camera 2", "Timer"].map((n, i) => T(240, 42 + i * 16, 9, n, "f-ink") + R(240, 47 + i * 16, 70, 0.6, "f-rule")).join("") +
    `${R(240, 112, 70, 18, "f-primary", 4)}${T(275, 124, 9, "Done", "f-onprimary w5", mid)}</g>` +
    R(10, 142, 64, 18, "f-surf s-field", 4) + T(16, 154, 9, "Two cameras", "f-ink") +
    `<g data-on="0">${button(80, 142, 52, "Edit layout")}${plusBtn(138, 142, 72, "Add camera")}</g>` +
    `<g data-on="1-5"><path d="M86 147l-3 3 3 3M83 150h6a3 3 0 0 1 0 6h-2" class="s-ink2" stroke-width="1.2" fill="none"/>` +
    `<path d="M104 147l3 3-3 3M107 150h-6a3 3 0 0 0 0 6h2" class="s-ink3" stroke-width="1.2" fill="none"/>` +
    `<g data-on="1-4">${button(118, 142, 44, "Save as…")}</g>` +
    `<g class="pop" data-on="5">${R(118, 142, 70, 18, "f-surf s-field", 4)}${T(124, 154, 9, "Two angles", "f-ink")}${button(192, 142, 32, "Save", "primary")}</g></g>` +
    `<g class="pop" data-on="3">${R(168, 166, 88, 26, "f-ink", 6)}${R(174, 171, 28, 16, "f-bg", 3)}${T(188, 182, 9, "Ctrl", "f-ink mono", mid)}` +
    `${R(206, 171, 16, 16, "f-bg", 3)}${T(214, 182, 9, "Z", "f-ink mono", mid)}${T(228, 182, 9, "Undo", "f-bg")}</g>`;
}
const layout = {
  label: "Editing a layout: click Edit layout, drag a camera box, undo with Ctrl+Z, save as a new layout",
  w: 320, h: 200, svg: layoutScene(),
  steps: [
    { cap: "Click Edit layout.", at: [106, 151], tap: 1, ms: 1500, li: 1 },
    { cap: "Press on a box…", at: [187, 46], tap: 1, ms: 1300, li: 2 },
    { cap: "…and drag it.", at: [143, 80], ms: 1500, li: 2 },
    { cap: "Ctrl+Z puts it back.", ms: 1700, li: 3 },
    { cap: "Save as… keeps a copy.", at: [140, 151], tap: 1, ms: 1400, li: 5 },
    { cap: "Name it and click Save.", at: [208, 151], tap: 1, ms: 2000, li: 5 },
  ],
};

export const ANIMS = { keys, computer, qrPhone, usb, layout };

// ---------- the player
const POINTER = `<g class="anim__ptr"><circle class="anim__ripple" r="9"/><path class="anim__mouse" d="M0 0v15l4-3.6 2.8 6.2 2.6-1.1-2.7-6H12z"/><circle class="anim__finger" r="6"/></g>`;

function within(spec, i) {
  return spec.split(",").some((part) => {
    const [a, b = a] = part.split("-").map(Number);
    return i >= a && i <= b;
  });
}
function valueAt(spec, i) {
  let v;
  for (const part of spec.split("|")) {
    const at = part.indexOf(":");
    if (+part.slice(0, at) <= i) v = part.slice(at + 1);
  }
  return v;
}
/** Puts every element of one picture in its state for step i (live picture and still frames alike). */
function apply(svg, def, i) {
  svg.querySelectorAll("[data-on]").forEach((el) => el.classList.toggle("is-off", !within(el.dataset.on, i)));
  svg.querySelectorAll("[data-at]").forEach((el) => { el.style.transform = `translate(${(valueAt(el.dataset.at, i) || "0,0").replace(",", "px,")}px)`; });
  svg.querySelectorAll("[data-text]").forEach((el) => { el.textContent = valueAt(el.dataset.text, i) ?? ""; });
  svg.querySelectorAll("[data-cls]").forEach((el) => {
    if (el._cls) el.classList.remove(el._cls);
    el._cls = valueAt(el.dataset.cls, i) || "";
    if (el._cls) el.classList.add(el._cls);
  });
  const s = def.steps[i], ptr = svg.querySelector(".anim__ptr");
  ptr.classList.toggle("is-off", !s.at);
  ptr.classList.toggle("is-finger", (s.ptr || (def.phone ? "finger" : "mouse")) === "finger");
  if (s.at) ptr.style.transform = `translate(${s.at[0]}px,${s.at[1]}px)`;
}

/** Builds one animation as a <figure>. onStep(li) is told which written step is on screen. */
export function animation(def, onStep) {
  const fig = document.createElement("figure");
  fig.className = `anim${def.phone ? " anim--phone" : ""}`;
  const pic = (cls, hidden) => `<svg class="${cls}" viewBox="0 0 ${def.w} ${def.h}" ${hidden ? 'aria-hidden="true"' : `role="img" aria-label="${def.label}"`}>${def.svg}${POINTER}</svg>`;
  fig.innerHTML = `
    <div class="anim__live">
      <div class="anim__well">${pic("anim__svg")}</div>
      <div class="anim__bar">
        <span class="anim__cap"></span>
        <span class="anim__count num"></span>
        <button type="button" class="icon-btn icon-btn--sm" data-act="pause" aria-label="Pause the animation" title="Pause">${icon("pause")}</button>
        <button type="button" class="icon-btn icon-btn--sm" data-act="replay" aria-label="Play it again from the start" title="Replay">${icon("rotate")}</button>
      </div>
    </div>
    <ol class="anim__static" aria-label="${def.label}, step by step">
      ${def.steps.map((s) => `<li><div class="anim__well">${pic("anim__svg", true)}</div><span>${s.cap}</span></li>`).join("")}
    </ol>`;
  fig.querySelectorAll(".anim__static .anim__svg").forEach((svg, i) => {
    apply(svg, def, i);
    const s = def.steps[i];
    if (s.count) svg.querySelector(s.count[0]).textContent = s.count[2].toFixed(2);
    if (s.tap) svg.querySelector(".anim__ripple").classList.add("is-shown");
  });

  const svg = fig.querySelector(".anim__live .anim__svg");
  const cap = fig.querySelector(".anim__cap"), count = fig.querySelector(".anim__count");
  const pauseBtn = fig.querySelector('[data-act="pause"]');
  const p = { seen: false, want: true, i: 0, timer: 0 };
  const canRun = () => p.want && p.seen && !reduce.matches && !document.hidden && !document.body.classList.contains("running");

  function show(i) {
    p.i = i;
    const s = def.steps[i];
    apply(svg, def, i);
    cap.textContent = s.cap;
    count.textContent = `${i + 1} of ${def.steps.length}`;
    const rip = svg.querySelector(".anim__ripple");
    rip.classList.remove("go");
    if (s.tap) {
      void rip.getBoundingClientRect(); // restart the ripple
      rip.style.animationIterationCount = s.tap;
      rip.classList.add("go");
    }
    if (s.count) countUp(svg.querySelector(s.count[0]), s.count[1], s.count[2], s.ms * 0.85, i);
    onStep?.(s.li);
  }
  function countUp(el, from, to, ms, i) {
    const t0 = performance.now();
    const frame = (now) => {
      if (p.i !== i) return;
      const k = Math.min(1, (now - t0) / ms);
      el.textContent = (from + (to - from) * k).toFixed(2);
      if (k < 1 && canRun()) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  p.kick = () => {
    clearTimeout(p.timer);
    const run = canRun();
    fig.classList.toggle("is-paused", !run);
    fig.dataset.state = run ? "playing" : "paused";
    if (!run) return;
    p.timer = setTimeout(() => { show((p.i + 1) % def.steps.length); p.kick(); }, def.steps[p.i].ms);
  };
  function setWant(on) {
    p.want = on;
    pauseBtn.innerHTML = icon(on ? "pause" : "play");
    pauseBtn.setAttribute("aria-label", on ? "Pause the animation" : "Play the animation");
    pauseBtn.title = on ? "Pause" : "Play";
    p.kick();
  }
  pauseBtn.addEventListener("click", (e) => { e.currentTarget.blur(); setWant(!p.want); });
  fig.querySelector('[data-act="replay"]').addEventListener("click", (e) => { e.currentTarget.blur(); show(0); setWant(true); });

  show(0);
  svg._player = p;
  p.kick();
  players.add(p);
  seen.observe(svg);
  return fig;
}
