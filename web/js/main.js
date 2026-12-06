import "./tabs.js";
import { loadProfiles } from "./profiles.js";
import { loadSolves, showLast } from "./solves.js";
import { nextScramble } from "./timer.js";
import "./stats.js";
import { $, api } from "./api.js";
import { connectEvents, refreshDisk } from "./events.js";
import { loadLayouts, setEditing } from "./canvas.js";
import { cams } from "./cams/index.js";
import { icon } from "./icons.js";
import { initTheme } from "./theme.js";
import "./player.js";
import "./recordings.js";
import "./campanel.js";
import "./crop.js";

// static icons in the markup: <button data-icon="plus">Label</button> gets the icon before its label
document.querySelectorAll("[data-icon]").forEach((el) => el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)));
initTheme();
$("#addcam-btn").addEventListener("click", (e) => { e.currentTarget.blur(); cams.openAdd(); });
$("#edit-done").addEventListener("click", (e) => { e.currentTarget.blur(); setEditing(false); });

// feature modules: each finds its own elements; one that fails to load or start must not stop the page
const FEATURES = ["./elements.js", "./cube/scrambleplayer.js", "./guide/guide.js", "./guide/coach.js", "./guide/onboarding.js", "./report.js", "./help.js"];
async function startFeatures() {
  for (const path of FEATURES) {
    try {
      const m = await import(path);
      Promise.resolve().then(() => m.init?.()).catch((e) => console.warn(`feature ${path} did not start:`, e)); // an async init() that rejects too
    } catch (e) { console.warn(`feature ${path} did not load:`, e); }
  }
}

(async () => {
  await loadProfiles();
  await loadSolves();
  await nextScramble();
  showLast();
  refreshDisk();
  setInterval(refreshDisk, 30000);
  connectEvents();
  await startFeatures();
})();
cams.init().catch(() => loadLayouts().catch(() => {}));

// cameras sleep after 15 min without a solve; any key or mouse movement wakes them
let lastWake = 0;
const wakeUp = () => {
  if (Date.now() - lastWake < 20000) return;
  lastWake = Date.now();
  api("POST", "/api/wake").catch(() => {});
};
["keydown", "pointermove", "pointerdown"].forEach((ev) => window.addEventListener(ev, wakeUp, { passive: true }));
