// First run: a short setup for a brand-new user (name, camera, a practice solve), then the tour.
// Shown only when pref "onboarded" is not true AND the current profile has no solves at all,
// so an existing database (solves, no prefs) never sees it.
import { api } from "../api.js";
import { state } from "../state.js";
import { loadProfiles } from "../profiles.js";
import { cams } from "../cams/index.js";
import { icon } from "../icons.js";
import { fmt } from "../format.js";
import { startTour } from "./coach.js";

const HOLD_MS = 300; // same as timer.js: hold Space this long before the time turns green
const STEP_NAMES = ["Your name", "Camera", "Try the timer", "Tour"];

let dlg = null; // the open <dialog>, or null
let step = 0;
let camChoice = ""; // "computer" | "phone" | ""
let camWanted = null; // camera id whose live picture should show once its stream arrives
const practice = { state: "idle", t0: 0, hold: 0, tries: [] }; // idle | holding | armed | running

export async function init() {
  if (document.body.classList.contains("running")) return;
  try {
    const prefs = await api("GET", "/api/prefs");
    if (prefs.onboarded === true) return;
    const { solves } = await api("GET", `/api/solves?session=all&profile=${state.profileId ?? 1}`);
    if (solves.length) return; // someone who has already timed solves is not new
  } catch (err) {
    console.warn("first run check failed:", err);
    return; // when in doubt, stay out of the way
  }
  if (!document.body.classList.contains("running")) open();
}

const $d = (sel) => dlg.querySelector(sel);

function open() {
  const me = state.profiles.find((p) => p.id === state.profileId);
  dlg = document.createElement("dialog");
  dlg.className = "modal modal--wide onb";
  dlg.setAttribute("aria-labelledby", "onb-title");
  dlg.setAttribute("data-blocks-timer", "");
  dlg.innerHTML = `
    <div class="modal__head">
      <img src="/web/logo.svg" alt="" width="22" height="22">
      <h2 id="onb-title">Welcome to Cube Timer</h2>
      <button type="button" class="btn btn--ghost btn--sm" data-act="quit">Skip setup</button>
    </div>
    <ol class="stepper onb__stepper" aria-label="Setup steps">${STEP_NAMES.map((n) => `<li>${n}</li>`).join("")}</ol>
    <div class="modal__body onb__body">
      <section class="onb__step" data-step="0" aria-labelledby="onb-h0">
        <div class="onb__text">
          <h3 id="onb-h0">What should we call you?</h3>
          <p class="onb__lead">Your times, videos and stats are kept under this name. Friends who share this computer can add their own profile later with the + at the top.</p>
          <div class="field">
            <label for="onb-name">Your name</label>
            <input id="onb-name" class="input" type="text" maxlength="40" autocomplete="given-name" placeholder="For example, Sam" aria-describedby="onb-name-hint">
            <span class="field__hint" id="onb-name-hint">Leave it empty to stay "Me". You can skip this.</span>
            <span class="field__error" id="onb-name-err" role="alert"></span>
          </div>
        </div>
        <div class="onb__well onb-preview" aria-hidden="true">
          <span class="onb-preview__cap">How it shows at the top of the page</span>
          <span class="onb-preview__bar">
            <span class="muted">Profile</span>
            <span class="onb-preview__select"><span id="onb-prev-name"></span>${icon("chevron-down", 14)}</span>
          </span>
          <span class="onb-preview__cap">And on the Timer screen</span>
          <dl class="onb-kv">
            <dt>Solves</dt><dd>0</dd>
            <dt>Best</dt><dd>—</dd>
            <dt>ao5</dt><dd>—</dd>
          </dl>
        </div>
      </section>

      <section class="onb__step" data-step="1" aria-labelledby="onb-h1" hidden>
        <div class="onb__text">
          <h3 id="onb-h1">Film your solves</h3>
          <p class="onb__lead">Cube Timer can record every solve, so you can watch your hands back afterwards. A camera is optional: the timer works without one.</p>
          <div class="onb-choices">
            <button type="button" class="onb-choice" data-act="cam-computer" aria-pressed="false">
              ${icon("camera", 20)}
              <span><span class="onb-choice__title">Use this computer's camera</span>
              <span class="onb-choice__sub">Your browser asks once for permission.</span></span>
            </button>
            <button type="button" class="onb-choice" data-act="cam-phone" aria-pressed="false">
              ${icon("phone", 20)}
              <span><span class="onb-choice__title">Use my phone</span>
              <span class="onb-choice__sub">Point your phone's camera at a code on this screen.</span></span>
            </button>
          </div>
          <p class="onb__status" id="onb-cam-status" role="status"></p>
        </div>
        <div class="onb-cam stage">
          <video id="onb-video" autoplay muted playsinline hidden></video>
          <span class="onb-cam__empty" id="onb-cam-empty">${icon("camera", 24)}<span>No camera yet</span></span>
        </div>
      </section>

      <section class="onb__step" data-step="2" aria-labelledby="onb-h2" hidden>
        <div class="onb__text">
          <h3 id="onb-h2">Try the timer</h3>
          <ol class="onb-howto">
            <li>Hold <kbd>Space</kbd> until the time turns green.</li>
            <li>Let go: the timer starts.</li>
            <li>Press any key to stop.</li>
          </ol>
          <p class="onb__lead">This is practice only. Nothing here is saved.</p>
        </div>
        <div class="onb__well onb-practice" tabindex="0" aria-label="Practice timer. Hold Space until the time turns green, let go to start, press any key to stop.">
          <div class="numeral onb-practice__time" id="onb-time">0.00</div>
          <p class="onb-practice__state" id="onb-pstate" aria-live="polite"></p>
          <p class="onb-practice__tries num" id="onb-tries"></p>
        </div>
      </section>

      <section class="onb__step" data-step="3" aria-labelledby="onb-h3" hidden>
        <div class="onb__text">
          <h3 id="onb-h3">You're ready</h3>
          <p class="onb__lead">Next, a short tour points at each part of the real screen: the scramble, the timer, cameras, the layout, the tabs and help.</p>
          <p class="onb__lead">It has six stops. Leave it any time with Skip or <kbd>Esc</kbd>, and replay it from the help menu.</p>
        </div>
        <div class="onb__well">
          <span class="onb-preview__cap">Your setup</span>
          <dl class="onb-kv onb-kv--wide">
            <dt>Name</dt><dd id="onb-sum-name"></dd>
            <dt>Camera</dt><dd id="onb-sum-cam"></dd>
            <dt>Practice</dt><dd id="onb-sum-try" class="num"></dd>
          </dl>
        </div>
      </section>
    </div>
    <div class="modal__foot">
      <button type="button" class="btn spacer" data-act="back">Back</button>
      <button type="button" class="btn btn--ghost" data-act="skip"></button>
      <button type="button" class="btn btn--primary" data-act="next"></button>
    </div>`;
  $d("#onb-name").value = me && me.name !== "Me" ? me.name : "";
  dlg.addEventListener("click", onClick);
  dlg.addEventListener("cancel", (e) => { // Esc: stop a running practice first, otherwise leave the setup
    e.preventDefault();
    if (practice.state !== "idle") return;
    quit();
  });
  $d("#onb-name").addEventListener("input", namePreview);
  $d("#onb-name").addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), next()));
  (document.getElementById("onboarding-root") || document.body).append(dlg);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", cancelHold);
  dlg.showModal();
  show(0);
}

function show(n) {
  cancelHold();
  step = n;
  dlg.querySelectorAll(".onb__step").forEach((s) => (s.hidden = Number(s.dataset.step) !== n));
  dlg.querySelectorAll(".onb__stepper li").forEach((li, i) => {
    li.classList.toggle("is-done", i < n);
    if (i === n) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
  $d('[data-act="back"]').hidden = n === 0;
  $d('[data-act="skip"]').textContent = ["Skip", "Skip for now", "Skip practice", "Skip the tour"][n];
  $d('[data-act="next"]').textContent = n === 3 ? "Start the tour" : "Next";
  if (n === 0) { namePreview(); $d("#onb-name").focus(); }
  if (n === 2) { practiceShow(); $d(".onb-practice").focus(); } // focus off the buttons so Space times
  if (n === 3) summary();
  if (n === 1 || n === 3) $d('[data-act="next"]').focus();
}

function onClick(e) {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  b.blur(); // Space must reach the practice timer, never press a button
  const act = b.dataset.act;
  if (act === "quit") quit();
  else if (act === "back") show(Math.max(0, step - 1));
  else if (act === "next") next();
  else if (act === "skip") step === 3 ? done(false) : show(step + 1);
  else if (act === "cam-computer") useComputer();
  else if (act === "cam-phone") usePhone();
}

async function next() {
  if (step === 0) {
    const name = $d("#onb-name").value.trim();
    const me = state.profiles.find((p) => p.id === state.profileId);
    if (name && name !== me?.name) {
      try {
        await api("PATCH", `/api/profiles/${state.profileId}`, { name });
        await loadProfiles(state.profileId); // the header select shows the new name
        $d("#onb-name-err").textContent = "";
        $d("#onb-name").removeAttribute("aria-invalid");
      } catch (err) {
        $d("#onb-name-err").textContent = `That name was not saved: ${err.message}. Try another, or press Skip.`;
        $d("#onb-name").setAttribute("aria-invalid", "true");
        return;
      }
    }
    return show(1);
  }
  if (step === 3) return done(true);
  show(step + 1);
}

function namePreview() {
  $d("#onb-prev-name").textContent = $d("#onb-name").value.trim() || "Me";
}

// ---------- camera
const camStatus = (t, bad = false) => {
  const el = $d("#onb-cam-status");
  el.innerHTML = bad ? icon("warning") : "";
  el.append(t);
  el.classList.toggle("is-bad", bad);
};
function pressChoice(which) {
  dlg.querySelectorAll(".onb-choice").forEach((b) => b.setAttribute("aria-pressed", b.dataset.act === `cam-${which}`));
}

async function useComputer() {
  pressChoice("computer");
  if (typeof cams.ensureDefault !== "function") {
    return camStatus("This version can't set up a camera from here yet. Press Skip for now; you can add one later with Add camera on the Timer screen.", true);
  }
  camStatus("Starting the camera. If your browser asks, choose Allow.");
  let r;
  try { r = await cams.ensureDefault(); } catch (err) { r = { ok: false, error: err.message }; }
  if (!dlg) return;
  if (!r?.ok) {
    return camStatus(`The camera did not start${r?.error ? ` (${r.error})` : ""}. You can carry on without it and add one later with Add camera.`, true);
  }
  camChoice = "computer";
  camWanted = r.id ?? null;
  camStatus("Camera ready. It will film your solves from now on.");
  showStream();
}
function showStream() {
  if (!dlg || camWanted == null) return;
  const s = cams.stream(camWanted);
  if (!s) return; // not live yet: the next "change" event tries again
  const v = $d("#onb-video");
  if (v.srcObject !== s) v.srcObject = s;
  v.hidden = false;
  $d("#onb-cam-empty").hidden = true;
}
cams.on("change", showStream);

function usePhone() {
  pressChoice("phone");
  const before = document.querySelectorAll("dialog[open]").length;
  cams.openAdd();
  setTimeout(() => { // the Add camera window opens on top of this one; if nothing opened, say so
    if (!dlg) return;
    if (document.querySelectorAll("dialog[open]").length > before) {
      camChoice = "phone";
      camStatus("Follow the steps in the Add camera window, then close it to come back here.");
    } else {
      camStatus("Adding a phone isn't available from here yet. Press Skip for now; you can add one later with Add camera on the Timer screen.", true);
    }
  }, 300);
}

// ---------- practice timer (same keys and thresholds as timer.js; nothing is saved)
function practiceSet(s) {
  practice.state = s;
  const t = $d("#onb-time");
  t.classList.toggle("holding", s === "holding");
  t.classList.toggle("armed", s === "armed");
  practiceShow();
}
function practiceShow() {
  const text = {
    idle: practice.tries.length ? "Hold Space to go again, or press Next." : "Hold Space until the time turns green.",
    holding: "Keep holding…",
    armed: "Let go to start",
    running: "Press any key to stop",
  }[practice.state];
  const el = $d("#onb-pstate");
  el.textContent = text;
  el.dataset.state = practice.state;
  $d("#onb-tries").textContent = practice.tries.length ? `Your tries: ${practice.tries.slice(-5).map((t) => fmt(t)).join(", ")}` : "";
}
function tick() {
  if (!dlg || practice.state !== "running") return;
  $d("#onb-time").textContent = fmt(performance.now() - practice.t0, 1);
  requestAnimationFrame(tick);
}
function cancelHold() {
  clearTimeout(practice.hold);
  if (dlg && (practice.state === "holding" || practice.state === "armed")) practiceSet("idle");
}
function onKeyDown(e) {
  if (!dlg || step !== 2) return;
  if (practice.state === "running") { // any key stops
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    const ms = Math.round(performance.now() - practice.t0);
    practice.tries.push(ms);
    $d("#onb-time").textContent = fmt(ms);
    practiceSet("idle");
    return;
  }
  if (e.code !== "Space" || e.target.matches("input, textarea, select")) return;
  e.preventDefault(); // Space belongs to the practice timer here, not to a focused button
  e.stopPropagation();
  if (e.repeat || practice.state !== "idle") return;
  practiceSet("holding");
  practice.hold = setTimeout(() => practice.state === "holding" && practiceSet("armed"), HOLD_MS);
}
function onKeyUp(e) {
  if (!dlg || step !== 2 || e.code !== "Space" || e.target.matches("input, textarea, select")) return;
  e.preventDefault();
  e.stopPropagation();
  if (practice.state === "armed") {
    practice.t0 = performance.now();
    practiceSet("running");
    requestAnimationFrame(tick);
  } else cancelHold();
}

// ---------- the end
function summary() {
  const me = state.profiles.find((p) => p.id === state.profileId);
  $d("#onb-sum-name").textContent = me?.name || "Me";
  $d("#onb-sum-cam").textContent = { computer: "This computer's camera", phone: "Your phone" }[camChoice] || "None yet. Add one any time.";
  $d("#onb-sum-try").textContent = practice.tries.length ? `Best try ${fmt(Math.min(...practice.tries))}` : "Skipped";
}

function close() {
  document.removeEventListener("keydown", onKeyDown, true);
  document.removeEventListener("keyup", onKeyUp, true);
  window.removeEventListener("blur", cancelHold);
  clearTimeout(practice.hold);
  practice.state = "idle";
  const v = $d("#onb-video");
  v.srcObject = null; // the camera itself belongs to the camera driver; only our view of it goes
  dlg.close();
  dlg.remove();
  dlg = null;
  camWanted = null;
}

async function saveOnboarded() {
  try { await api("PATCH", "/api/prefs", { onboarded: true }); } catch (err) { console.warn("onboarded not saved:", err); }
}

async function done(tour) {
  close();
  await saveOnboarded();
  if (tour) startTour();
}

async function quit() {
  close();
  await saveOnboarded();
}
