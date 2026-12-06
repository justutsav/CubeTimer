// The Guide tab: six sections with a list on the left, animated walkthroughs, deep links #guide/<section>.
// Facts in the copy come from the code: keys (timer.js), 0.3 s hold (timer.js), 15 min camera sleep
// (cameras.py IDLE_STOP_MS, browser driver), 3 GB disk floor (browsercams.py, cameras.py), 1920x1080 composed video (compose.py).
import { icon } from "../icons.js";
import { showTab, onTabShown } from "../tabs.js";
import { cams } from "../cams/index.js";
import { mountNotation } from "../cube/notation.js";
import { ANIMS, animation } from "./anim.js";

const SECTIONS = [
  ["start", "Start here"],
  ["connect", "Connect a camera"],
  ["layouts", "Layouts"],
  ["notation", "Notation"],
  ["recordings", "Recordings and stats"],
  ["problems", "Problems"],
];

const k = (s) => `<kbd>${s}</kbd>`;
const b = (s) => `<strong>${s}</strong>`;
const steps = (items) => `<ol class="guide-steps">${items.map((s) => `<li>${s}</li>`).join("")}</ol>`;
// a picture with its written steps beside it; the step the picture is showing is marked in the list
const block = (anim, title, body) => `
  <div class="guide-block${ANIMS[anim]?.phone ? " guide-block--phone" : ""}">
    <div class="guide-block__fig" data-anim="${anim}"></div>
    <div class="guide-block__text">${title ? `<h3>${title}</h3>` : ""}${body}</div>
  </div>`;

const START = `
  <div class="guide-lead">
    <p>Cube Timer times your Rubik's cube solves and films each one with your cameras.</p>
    <p>Every solve is saved with its scramble, its time and its video, on this computer.</p>
    <p>The whole routine: scramble, hold ${k("Space")}, solve, press any key.</p>
  </div>
  ${block("keys", "Time a solve", steps([
    `Open the ${b("Timer")} tab and scramble your cube as the ${b("Scramble")} line says. ${b("Show me")} plays it on a 3D cube.`,
    `Hold ${k("Space")}. The time turns red, then green after 0.3 seconds. The cameras start recording now.`,
    `Let go while it is green. The timer starts. Let go too early and nothing starts.`,
    `Press any key to stop. The solve is saved with its video.`,
    `Fix the last solve with a key, or with the buttons under the time.`,
  ]) + `
    <dl class="guide-keys">
      <div><dt>${k("2")}</dt><dd>+2: adds a 2 second penalty. Press again to take it off.</dd></div>
      <div><dt>${k("D")}</dt><dd>DNF (did not finish). Press again to take it off.</dd></div>
      <div><dt>${k("Backspace")}</dt><dd>Deletes the last solve and its videos. ${k("Enter")} confirms, ${k("Esc")} keeps it.</dd></div>
      <div><dt>${k("Esc")}</dt><dd>Cancels while you are still holding ${k("Space")}.</dd></div>
    </dl>
    <p class="guide-note">The keys work on the Timer tab, and not while you type in a box.</p>`)}`;

const CONNECT = `
  <div class="guide-lead">
    <p>Cube Timer films with this computer's camera, with phones, or with both.</p>
    <p>Each camera gets its own box on the black picture area of the Timer tab, and its own video.</p>
  </div>
  <div class="guide-connect">
    <div class="guide-part" data-part="computer">
      <div data-mode="browser">${block("computer", "This computer's camera", steps([
        `Click ${b("Add camera")} under the camera picture.`,
        `Your browser asks to use the camera. Click ${b("Allow")}.`,
        `Click ${b("Add")} next to the camera you want.`,
        `Its picture appears in a box. It films your solves from now on.`,
      ]))}</div>
      <div class="guide-plain" data-mode="native">
        <h3>This computer's camera</h3>
        <p>Click ${b("Add camera")} to see every camera Cube Timer knows. Click ${b("Show on canvas")} to give one a box on the picture.</p>
      </div>
    </div>

    <div class="guide-part" data-part="qr">
      ${block("qrPhone", "A phone, by QR code", steps([
        `Click ${b("Add camera")}. A QR code appears in the ${b("Phone")} tile.`,
        `Point the phone's camera app at the code and tap the link that pops up.`,
        `On the phone, tap ${b("Start camera")} and allow the camera.`,
        `The phone's picture appears on the Timer tab. Stand the phone where it sees your hands.`,
      ]) + `
        <p class="guide-note">For Android phones and iPhones. Next time, open the same link on the phone again: it reconnects without a new scan.</p>
        <p class="guide-note" data-mode="native">This copy of Cube Timer uses USB phones (below), so the QR code is not offered here.</p>`)}
      <div class="guide-facts">
        <div>
          <h4>What it needs</h4>
          <ul>
            <li>The phone and this computer on the ${b("same Wi-Fi")}, or this computer joined to the phone's hotspot.</li>
            <li>Internet on both, only to find each other. The video itself goes straight from the phone to this computer.</li>
          </ul>
        </div>
        <div>
          <h4>No internet?</h4>
          <ul class="guide-yes">
            <li>${icon("check")}<span>Still works: the timer, this computer's camera, recording, the combined video, your solves and stats.</span></li>
            <li>${icon("close")}<span>Does not work: connecting a phone by QR code. The phone page and the first contact need the internet.</span></li>
          </ul>
        </div>
      </div>
    </div>

    <div class="guide-part" data-part="usb">
      ${block("usb", "Android phone by USB (Linux)", `
        <p class="guide-note">Turn on ${b("USB debugging")} once. It lets this computer talk to the phone over the cable.</p>
        ${steps([
          `Open ${b("Settings")} and tap ${b("About phone")}.`,
          `Tap ${b("Build number")} seven times. The phone counts down, then says ${b("You are now a developer!")} It may ask for your screen lock PIN.`,
          `Go back. Open ${b("System")}, then ${b("Developer options")}.`,
          `Turn on ${b("USB debugging")}.`,
          `Plug the phone into this computer with a USB cable.`,
          `The phone asks ${b("Allow USB debugging?")} Tick ${b("Always allow from this computer")} and tap ${b("Allow")}.`,
          `Cube Timer opens its page on the phone. Tap ${b("Start camera")}.`,
        ])}
        <div class="guide-brands">
          <h4>Can't find it?</h4>
          <p>Names differ a little between phone brands. The search box at the top of Settings finds ${b("Build number")} and ${b("Developer options")} on most phones.</p>
          <ul>
            <li>Samsung: ${b("Build number")} is in ${b("About phone")}, then ${b("Software information")}. ${b("Developer options")} appears at the bottom of Settings.</li>
            <li>Xiaomi, Redmi and POCO: tap ${b("MIUI version")} or ${b("OS version")} instead of Build number. ${b("Developer options")} is in ${b("Additional settings")}.</li>
            <li>Some phones keep ${b("Developer options")} in ${b("System")}, then ${b("Advanced")}.</li>
          </ul>
        </div>
        <p class="guide-note" data-mode="native">Once the phone films, the cable can come out: it keeps sending over Wi-Fi.</p>
        <p class="guide-note" data-mode="browser">USB phones work on Linux only and need a one-time setup: in the Cube Timer folder run <code>bash setup/linux-native.sh</code>, then start Cube Timer with <code>CUBETIMER_CAMERAS=native</code> set (it picks the USB camera system). On this copy the QR code above is the easier way.</p>`)}
    </div>
  </div>`;

const LAYOUTS = `
  <div class="guide-lead">
    <p>A layout says where each camera box and the time sit on the picture.</p>
    <p>The combined video of every solve copies it exactly.</p>
  </div>
  ${block("layout", "", steps([
    `Click ${b("Edit layout")} under the picture. The side panel lists everything on it.`,
    `Drag a box to move it. Drag a corner to resize it. Changes save by themselves.`,
    `Made a mistake? ${k("Ctrl")}+${k("Z")} undoes it. ${k("Ctrl")}+${k("Y")} or ${k("Ctrl")}+${k("Shift")}+${k("Z")} does it again.`,
    `A camera that is not on the picture: show it from the list in the side panel, or pick it in ${b("Show hidden…")}`,
    `${b("Save as…")} keeps this arrangement under a new name. Switch layouts in the ${b("Layout")} menu.`,
    `Click ${b("Done")} or press ${k("Esc")} when you are finished.`,
  ]) + `
    <dl class="guide-terms">
      <div><dt>Premade scenes</dt><dd>Ready-made arrangements at the bottom of the ${b("Layout")} menu. Picking one adds a copy you can change.</dd></div>
      <div><dt>Lock</dt><dd>Stops a layout from being changed by accident.</dd></div>
      <div><dt>Reset</dt><dd>Puts the boxes of this layout back where they started.</dd></div>
    </dl>`)}`;

const NOTATION = `<div class="guide-notation"></div>`; // the lesson brings its own introduction

const RECORDINGS = `
  <div class="guide-lead">
    <p>Every camera with recording on films each solve: the whole solve, a moment before it and 2 seconds after it.</p>
    <p>Videos stay on this computer, in the clips folder inside Cube Timer's data folder.</p>
  </div>
  <div class="guide-cols">
    <div>
      <h3>Watch a solve</h3>
      ${steps([
        `Open the ${b("Recordings")} tab, or click a row in ${b("Solves")}.`,
        `The combined video plays first: one 1920 x 1080 video with your cameras placed as in your layout, and the time, ao5, ao12 and PB written on it.`,
        `${b("Angles")} shows each camera on its own.`,
      ])}
      <p class="guide-note">The combined video needs ffmpeg, a free video tool. Without it each camera's own video is still kept. Deleting a solve deletes its videos too.</p>
    </div>
    <div>
      <h3>The numbers</h3>
      <dl class="guide-terms">
        <div><dt>ao5</dt><dd>The average of your last 5 solves, leaving out the best and the worst one.</dd></div>
        <div><dt>ao12</dt><dd>The same over your last 12 solves.</dd></div>
        <div><dt>DNF</dt><dd>Did not finish. It counts as the worst time in an average.</dd></div>
        <div><dt>PB</dt><dd>Personal best: your fastest single, ao5 and ao12 ever, for each profile.</dd></div>
        <div><dt>Session</dt><dd>Made for you each time you open Cube Timer, at your first solve. Averages never mix two sessions. ${b("Solves")} and ${b("Stats")} can show this session, all of them, or an older one.</dd></div>
        <div><dt>Profile</dt><dd>One per person, picked at the top right. Each has its own solves and PBs.</dd></div>
      </dl>
    </div>
  </div>`;

const PROBLEMS = `
  <div class="guide-lead">
    <p>The five things that go wrong most often, and how to fix them.</p>
  </div>
  <div class="guide-problems">
    <div class="guide-prob">
      <h3>The browser blocks the camera</h3>
      <div>
        <p>The camera box stays black or says the camera is blocked.</p>
        ${steps([
          `Click the icon at the left end of the address bar.`,
          `Set ${b("Camera")} to ${b("Allow")}, then reload the page.`,
          `Still black? Close other apps that use the camera, such as video calls.`,
        ])}
      </div>
    </div>
    <div class="guide-prob">
      <h3>The phone will not connect</h3>
      <div>
        ${steps([
          `Put the phone on the same Wi-Fi as this computer. Guest and office networks often keep devices apart: try the phone's hotspot instead.`,
          `Check that both have internet for the first contact.`,
          `Reload the page on the phone, or scan the QR code again.`,
          `Last resort: ${b("Reset pairing")} in ${b("Add camera")}, then scan the new code. Old phone links stop working.`,
        ])}
      </div>
    </div>
    <div class="guide-prob">
      <h3>No combined video: "Install ffmpeg"</h3>
      <div>
        <p>Without ffmpeg each camera's video is kept, but the combined video is not made. Install it, then restart Cube Timer.</p>
        <dl class="guide-cmds">
          <div><dt>Windows</dt><dd><code>winget install Gyan.FFmpeg</code></dd></div>
          <div><dt>macOS</dt><dd><code>brew install ffmpeg-full</code></dd></div>
          <div><dt>Ubuntu, Debian</dt><dd><code>sudo apt-get install -y ffmpeg</code></dd></div>
        </dl>
        <p>On a Mac, Homebrew's plain <code>ffmpeg</code> cannot write text on video: the combined video is made, but it shows no time. <code>ffmpeg-full</code> can.</p>
      </div>
    </div>
    <div class="guide-prob">
      <h3>The cameras are asleep</h3>
      <div>
        <p>After 15 minutes with no key press and no mouse movement, this computer's cameras switch off to save power. Press any key or move the mouse on this page: they come back by themselves.</p>
      </div>
    </div>
    <div class="guide-prob">
      <h3>The disk is full</h3>
      <div>
        <p>Below 3 GB of free space Cube Timer stops saving videos. The free space shows at the top right.</p>
        <p>Delete solves you no longer need in the ${b("Solves")} tab (their videos go with them), or free space elsewhere.</p>
      </div>
    </div>
  </div>
  <div class="guide-report">
    <div>
      <h3>Something else?</h3>
      <p>Send a report. You see all of it before anything is sent.</p>
    </div>
    <button type="button" class="btn" data-report>${icon("warning")}Report a problem</button>
  </div>`;

const BODY = { start: START, connect: CONNECT, layouts: LAYOUTS, notation: NOTATION, recordings: RECORDINGS, problems: PROBLEMS };

let root;

/** Mode-specific lines, and the camera way this copy uses first: USB in native mode, QR otherwise. */
let shownMode;
function applyMode() {
  if (cams.mode === shownMode) return; // camera changes fire often: only a new mode moves anything
  shownMode = cams.mode;
  const native = cams.mode === "native";
  root.querySelectorAll("[data-mode]").forEach((el) => (el.hidden = el.dataset.mode !== cams.mode));
  const wrap = root.querySelector(".guide-connect");
  const order = native ? ["usb", "computer", "qr"] : ["computer", "qr", "usb"];
  order.forEach((p) => wrap.append(wrap.querySelector(`[data-part="${p}"]`)));
}

function mark(id) {
  root.querySelectorAll(".guide-nav a").forEach((a) => a.toggleAttribute("aria-current", a.dataset.sec === id));
}

/** #guide or #guide/<section>: open the Guide tab at that section. */
function route() {
  const m = location.hash.match(/^#guide(?:\/([\w-]+))?$/);
  if (!m) return;
  showTab("guide");
  const id = SECTIONS.some(([s]) => s === m[1]) ? m[1] : "start";
  mark(id);
  // the first section scrolls the whole tab to the top, so the page padding stays above it
  (id === "start" ? root.closest("section") || root : root.querySelector(`#guide-${id}`)).scrollIntoView({ block: "start" });
}

export function init() {
  root = document.getElementById("guide-root");
  if (!root) return;
  root.className = "guide";
  root.innerHTML = `
    <nav class="guide-nav" aria-label="Guide sections">
      <h2>Guide</h2>
      <ul>${SECTIONS.map(([id, name]) => `<li><a href="#guide/${id}" data-sec="${id}">${name}</a></li>`).join("")}</ul>
    </nav>
    <div class="guide-body">
      ${SECTIONS.map(([id, name]) => `
        <section class="guide-sec" id="guide-${id}" aria-labelledby="guide-${id}-h">
          <h2 id="guide-${id}-h">${name}</h2>
          ${BODY[id]}
        </section>`).join("")}
    </div>`;

  root.querySelectorAll("[data-anim]").forEach((slot) => {
    const items = slot.closest(".guide-block").querySelectorAll(".guide-steps > li");
    slot.append(animation(ANIMS[slot.dataset.anim], (li) => items.forEach((el, i) => el.classList.toggle("is-now", i + 1 === li))));
  });

  // the 3D notation lesson; a missing or failing lesson leaves a plain line, never a broken page
  const notation = root.querySelector(".guide-notation");
  try { mountNotation(notation); } catch (e) { console.warn("notation lesson did not start:", e); }
  if (!notation.children.length) notation.innerHTML = `<p class="muted">The notation lesson is not available in this copy.</p>`;

  root.querySelector("[data-report]").addEventListener("click", (e) => {
    e.currentTarget.blur();
    document.getElementById("help-report")?.click();
  });
  root.querySelectorAll(".guide-nav a").forEach((a) => a.addEventListener("click", (e) => {
    e.currentTarget.blur();
    if (location.hash === a.getAttribute("href")) { e.preventDefault(); route(); } // same link again: scroll anyway
  }));

  // the section list follows the reading position
  const spy = new IntersectionObserver((entries) => {
    const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (hit) mark(hit.target.id.slice(6));
  }, { root: document.querySelector("main"), rootMargin: "0px 0px -70% 0px" });
  root.querySelectorAll(".guide-sec").forEach((s) => spy.observe(s));

  applyMode();
  cams.on("change", applyMode);
  onTabShown((name) => {
    if (name === "guide") applyMode();
    else if (location.hash.startsWith("#guide")) history.replaceState(null, "", location.pathname + location.search);
  });
  window.addEventListener("hashchange", route);
  route();
}
