import { $, esc, showBanner } from "./api.js";
import { cams } from "./cams/index.js";
import { icon } from "./icons.js";
import { boxShown, showOnCanvas } from "./canvas.js";
import { openCropper } from "./crop.js";

// ---------- side panel: which cameras run, which record (any time, even mid-solve)
const isPhone = (c) => c.kind !== "webcam" && c.kind !== "local"; // native phones and browser "phone"
function againButton(c) { // native phones: ask again over adb; browser local cameras: open it again (blocked, lost, unplugged)
  if (cams.mode !== "browser") return isPhone(c) ? `<button class="sw" data-reconnect ${c.enabled ? "" : "disabled"}>${c.online && !c.approved ? "Ask phone again" : "Reconnect"}</button>` : "";
  return c.kind === "local" && c.enabled && (c.state === "error" || c.state === "off") ? `<button class="sw" data-reconnect>${icon("rotate", 12)}Try again</button>` : "";
}
export function renderCamPanel() {
  $("#cam-panel").innerHTML = cams.list().map((c) => {
    const msg = cams.message(c);
    const sub = c.recording ? "recording" : msg || (c.record ? "live · records from Space-down" : "live · not recording");
    const dot = !c.enabled || !c.online ? "" : c.recording ? "rec" : c.state === "live" ? "live" : c.state === "error" ? "err" : "";
    return `<div class="cam-card" data-id="${esc(c.id)}">
      <div class="top"><span class="dot ${dot}"></span><b>${esc(c.name)}</b><span class="muted">${c.link ? c.link.toUpperCase() : ""}</span></div>
      <div class="sub ${c.recording ? "rec" : ""}">${esc(sub)}</div>
      <div class="switches">
        <button class="sw ${c.enabled ? "on" : ""}" data-sw="enabled">Camera ${c.enabled ? "on" : "off"}</button>
        <button class="sw rec ${c.record ? "on" : ""}" data-sw="record" ${c.enabled ? "" : "disabled"}>REC ${c.record ? "on" : "off"}</button>
        ${isPhone(c) ? `<button class="sw" data-facing="${c.facing === "front" ? "back" : "front"}" ${c.enabled ? "" : "disabled"} title="Switch between the phone's front and back camera">${icon("rotate", 12)}${c.facing === "front" ? "Front camera" : "Back camera"}</button>` : ""}
        ${againButton(c)}
        <button class="sw" data-crop ${c.enabled ? "" : "disabled"}>${c.crop ? `${icon("check", 12)}Cropped` : "Crop…"}</button>
        <button class="sw" data-show="${esc(c.id)}">${boxShown(c.id) ? "Bring to front" : "Show on canvas"}</button>
      </div></div>`;
  }).join("") || '<p class="muted">No cameras yet.</p>';
}
$("#cam-panel").addEventListener("click", async (e) => {
  const flip = e.target.closest("[data-facing]");
  if (flip) {
    flip.blur();
    const id = flip.closest(".cam-card").dataset.id;
    try { await cams.setFacing(id, flip.dataset.facing); } catch (err) { showBanner(err.message); }
    return;
  }
  const cropBtn = e.target.closest("[data-crop]");
  if (cropBtn) { cropBtn.blur(); return openCropper(cropBtn.closest(".cam-card").dataset.id); }
  const show = e.target.closest("[data-show]");
  if (show) { show.blur(); return showOnCanvas(show.dataset.show); }
  const again = e.target.closest("[data-reconnect]");
  if (again) {
    again.blur();
    try { await cams.reconnect(again.closest(".cam-card").dataset.id); } catch (err) { showBanner(err.message); }
    return;
  }
  const b = e.target.closest("[data-sw]");
  if (!b) return;
  b.blur();
  const c = cams.list().find((x) => x.id === b.closest(".cam-card").dataset.id);
  try { await cams[b.dataset.sw === "record" ? "setRecord" : "setEnabled"](c.id, !c[b.dataset.sw]); } catch (err) { showBanner(err.message); }
});
