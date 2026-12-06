// The tour: six coach marks on the real screen. startTour() is called by the first-run flow's last step
// and by the Help menu's "Take the tour"; nothing starts it at boot.
import { api } from "../api.js";
import { state } from "../state.js";
import { showTab } from "../tabs.js";

const STEPS = [
  { tour: "scramble", title: "Your scramble", lines: [
    "Before each solve, turn your cube to match these moves.",
    "Not sure what the letters mean? Show me plays them on a 3D cube.",
  ] },
  { tour: "timer", title: "The timer", lines: [
    "Hold Space until the time turns green, then let go to start.",
    "Press any key to stop. Every solve is saved by itself.",
  ] },
  { tour: "cameras", title: "Cameras", lines: [
    "Cameras you connect show up here and film every solve.",
    "Each one has its own switch, so you can pause it without removing it.",
  ] },
  { tour: "layout", title: "The picture", lines: [
    "Edit layout lets you move and resize each camera in the video.",
    "Add camera connects this computer's camera or your phone.",
  ] },
  { tour: "tabs", title: "Your solves", lines: [
    "Solves lists every time, Recordings has the videos and Stats shows how you improve.",
    "Guide explains everything again, step by step.",
  ] },
  { tour: "help", title: "Help", lines: [
    "This menu replays this tour and lets you report a problem.",
    "That's the tour. Hold Space whenever you're ready.",
  ] },
];
const PAD = 6; // space between the target and the edge of the spotlight
const GAP = 12; // space between the spotlight and the popover, and the popover and the window edge

let tour = null; // { root, spot, pop, steps, i, back, observer } while the tour is shown

const target = (s) => document.querySelector(`[data-tour="${s.tour}"]`);
const visible = (el) => {
  if (!el || !el.getClientRects().length) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

export function init() {} // nothing at boot: the tour only starts from the first-run flow or the Help menu

export function startTour() {
  if (tour || document.body.classList.contains("running")) return; // never on top of a solve
  if (state.tab !== "timer") showTab("timer"); // four of the six stops live on the Timer tab
  const steps = STEPS.filter((s) => visible(target(s)));
  if (!steps.length) return;

  const root = document.createElement("div");
  root.className = "coach";
  root.setAttribute("data-blocks-timer", ""); // timer.js ignores keys while this is shown
  root.innerHTML = `
    <div class="coach__spot"></div>
    <div class="coach__pop" role="dialog" aria-modal="true" aria-labelledby="coach-title" aria-describedby="coach-text" tabindex="-1">
      <h3 id="coach-title"></h3>
      <div id="coach-text" class="coach__text"></div>
      <div class="coach__foot">
        <span class="coach__count"></span>
        <button type="button" class="btn btn--ghost btn--sm" data-act="skip">Skip</button>
        <button type="button" class="btn btn--sm" data-act="back">Back</button>
        <button type="button" class="btn btn--primary btn--sm" data-act="next">Next</button>
      </div>
    </div>`;
  const back = document.activeElement;
  tour = { root, spot: root.querySelector(".coach__spot"), pop: root.querySelector(".coach__pop"), steps, i: 0, back };
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    b.blur();
    ({ skip: finish, back: () => go(-1), next: () => go(1) })[b.dataset.act]();
  });
  tour.observer = new ResizeObserver(place); // the target can change size (a camera list filling in)
  (document.getElementById("coach-root") || document.body).append(root);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", place, true);
  show();
}

function show() {
  const { steps, i, pop } = tour;
  const s = steps[i];
  pop.querySelector("h3").textContent = s.title;
  pop.querySelector(".coach__text").innerHTML = s.lines.map((l) => `<p>${l}</p>`).join("");
  pop.querySelector(".coach__count").textContent = `Step ${i + 1} of ${steps.length}`;
  pop.querySelector('[data-act="back"]').hidden = i === 0;
  pop.querySelector('[data-act="next"]').textContent = i === steps.length - 1 ? "Done" : "Next";
  const el = target(s);
  el.scrollIntoView({ block: "nearest" });
  tour.observer.disconnect();
  tour.observer.observe(el);
  place();
  pop.focus({ preventScroll: true });
}

function go(d) {
  const { steps } = tour;
  let i = tour.i + d;
  while (i >= 0 && i < steps.length && !visible(target(steps[i]))) i += d; // a stop that went away is skipped
  if (i >= steps.length) return finish();
  if (i < 0) return;
  tour.i = i;
  show();
}

function place() {
  if (!tour) return;
  const el = target(tour.steps[tour.i]);
  if (!visible(el)) return;
  const r = el.getBoundingClientRect();
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const hole = { left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD };
  Object.assign(tour.spot.style, { left: `${hole.left}px`, top: `${hole.top}px`, width: `${hole.width}px`, height: `${hole.height}px` });

  const { pop } = tour;
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const x = clamp(hole.left, GAP, vw - pw - GAP);
  const y = clamp(hole.top, GAP, vh - ph - GAP);
  const below = hole.top + hole.height + GAP, above = hole.top - GAP - ph;
  const right = hole.left + hole.width + GAP, left = hole.left - GAP - pw;
  let pos;
  if (below + ph <= vh - GAP) pos = [x, below];
  else if (above >= GAP) pos = [x, above];
  else if (left >= GAP) pos = [left, y];
  else if (right + pw <= vw - GAP) pos = [right, y];
  else pos = [x, clamp(below, GAP, vh - ph - GAP)]; // a target as big as the window: keep the popover inside it
  pop.style.left = `${clamp(pos[0], GAP, vw - pw - GAP)}px`; // a target off-screen still keeps the popover inside
  pop.style.top = `${clamp(pos[1], GAP, vh - ph - GAP)}px`;
}

function onResize() {
  target(tour.steps[tour.i])?.scrollIntoView({ block: "nearest" }); // the layout may have moved it out of view
  place();
}

function onKey(e) {
  if (!tour) return;
  e.stopPropagation(); // the page below (timer, shortcuts) gets no keys while the tour is shown
  const onButton = e.target.closest?.(".coach__pop button");
  if (e.key === "Escape") { e.preventDefault(); finish(); }
  else if (e.key === "ArrowRight" || (e.key === "Enter" && !onButton)) { e.preventDefault(); go(1); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
  else if (e.key === "Tab") { // keep focus inside the popover
    const items = [...tour.pop.querySelectorAll("button:not([hidden])")];
    const at = items.indexOf(document.activeElement);
    const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
    e.preventDefault();
    items[next].focus();
  } else if (e.code === "Space" && !onButton) e.preventDefault(); // no page scroll, no timer
}

function finish() {
  if (!tour) return;
  const { root, back, observer } = tour;
  tour = null;
  observer.disconnect();
  window.removeEventListener("keydown", onKey, true);
  window.removeEventListener("resize", onResize);
  window.removeEventListener("scroll", place, true);
  root.remove();
  if (back?.isConnected && visible(back)) back.focus({ preventScroll: true });
  api("PATCH", "/api/prefs", { tour_done: true }).catch((err) => console.warn("tour_done not saved:", err));
}
