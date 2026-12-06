import { $, showBanner } from "./api.js";
import { cams } from "./cams/index.js";

// ---------- crop editor: pick the part of a camera's frame that is shown and saved
const crop = { cam: null, rect: [0, 0, 1, 1], ratio: 0 };
export function openCropper(camId) {
  const c = cams.list().find((x) => x.id === camId);
  if (!cams.stream(camId)) return showBanner(`${c.name} has no live picture yet, so it can't be cropped right now.`);
  crop.cam = c;
  crop.rect = c.crop ? [...c.crop] : [0, 0, 1, 1];
  $("#crop-title").textContent = `Crop: ${c.name}`;
  $("#crop-video").srcObject = cams.stream(camId);
  $("#cropper").hidden = false;
  placeCrop();
}
function placeCrop() {
  const [x, y, w, h] = crop.rect;
  Object.assign($("#crop-rect").style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
}
function closeCropper() { $("#cropper").hidden = true; $("#crop-video").srcObject = null; }
async function saveCrop(rect) {
  const full = !rect || (rect[2] >= 0.999 && rect[3] >= 0.999);
  try { await cams.setCrop(crop.cam.id, full ? null : rect); } catch (err) { showBanner(err.message); }
  closeCropper();
}
$("#crop-save").addEventListener("click", () => saveCrop(crop.rect));
$("#crop-full").addEventListener("click", () => saveCrop(null));
$("#crop-cancel").addEventListener("click", closeCropper);
window.addEventListener("keydown", (e) => { if (!$("#cropper").hidden && e.key === "Escape") closeCropper(); });
document.querySelector(".crop-ratios").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ratio]");
  if (!b) return;
  b.blur();
  document.querySelectorAll(".crop-ratios button").forEach((x) => x.classList.toggle("on", x === b));
  crop.ratio = Number(b.dataset.ratio);
  if (crop.ratio) { // fit the chosen shape inside the current box, centred
    const v = $("#crop-video"), ar = crop.ratio * (v.videoHeight / v.videoWidth || 9 / 16);
    let [x, y, w, h] = crop.rect;
    if (w / h > ar) { const nw = h * ar; x += (w - nw) / 2; w = nw; } else { const nh = w / ar; y += (h - nh) / 2; h = nh; }
    crop.rect = [x, y, w, h];
    placeCrop();
  }
});
$("#crop-rect").addEventListener("pointerdown", (e) => {
  const frame = $("#crop-frame").getBoundingClientRect(), handle = e.target.dataset.handle || "";
  const start = [...crop.rect], sx = e.clientX, sy = e.clientY, el = $("#crop-rect");
  const v = $("#crop-video"), ar = crop.ratio ? crop.ratio * (v.videoHeight / v.videoWidth || 9 / 16) : 0;
  e.preventDefault();
  el.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = (ev.clientX - sx) / frame.width, dy = (ev.clientY - sy) / frame.height;
    let [x, y, w, h] = start;
    if (!handle) { x += dx; y += dy; }
    else {
      if (handle.includes("e")) w += dx;
      if (handle.includes("w")) { x += dx; w -= dx; }
      if (handle.includes("s")) h += dy;
      if (handle.includes("n")) { y += dy; h -= dy; }
      if (ar) { h = w / ar; if (handle.includes("n")) y = start[1] + start[3] - h; }
    }
    w = Math.min(Math.max(w, 0.05), 1);
    h = Math.min(Math.max(h, 0.05), 1);
    crop.rect = [Math.min(Math.max(x, 0), 1 - w), Math.min(Math.max(y, 0), 1 - h), w, h];
    placeCrop();
  };
  const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
});
