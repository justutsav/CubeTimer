import { $, api, showBanner } from "./api.js";
import { cams } from "./cams/index.js";
import { loadSolves } from "./solves.js";
import { loadLayouts } from "./canvas.js";

function showDisk(bytes) {
  const low = bytes < 3 * 1024 ** 3, el = $("#disk"); // below this the server stops saving videos (MIN_FREE in browsercams.py, cameras.py)
  el.textContent = `${low ? "Only " : ""}${(bytes / 1e9).toFixed(1)} GB free`;
  el.classList.toggle("badge", low);
  el.classList.toggle("badge--warn", low);
}
export async function refreshDisk() {
  try {
    showDisk((await api("GET", "/api/disk")).free_bytes);
  } catch {}
}

// ---------- live events
export function connectEvents() {
  const es = new EventSource("/events");
  let opened = false;
  es.onopen = () => { // a reconnect: the server restarted (a new session) or the computer slept, so the page may be stale
    if (opened) {
      loadSolves();
      if (!document.body.classList.contains("editing")) loadLayouts();
    }
    opened = true;
  };
  es.addEventListener("clip", () => loadSolves());
  es.addEventListener("cams", (e) => cams.onEvent(JSON.parse(e.data)));
  es.addEventListener("layout", () => !document.body.classList.contains("editing") && loadLayouts());
  es.addEventListener("banner", (e) => showBanner(JSON.parse(e.data).message));
  es.addEventListener("disk", (e) => showDisk(JSON.parse(e.data).free_bytes));
}
