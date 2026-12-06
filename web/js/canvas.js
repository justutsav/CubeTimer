import { $, api, esc, showBanner } from "./api.js";
import { icon } from "./icons.js";
import { canvasState } from "./state.js";
import { cams } from "./cams/index.js";
import { renderCamPanel } from "./campanel.js";
import { createHistory } from "./history.js";
import { camStatus } from "./format.js";

const camById = (boxId) => cams.list().find((c) => `cam:${c.id}` === boxId);
export const activeLayout = () => canvasState.layouts.find((l) => l.id === canvasState.activeId);
const textEl = { timer: "time", stats: "stats-text", pb: "pb-text" };

export async function loadLayouts() {
  const r = await api("GET", "/api/layouts");
  canvasState.layouts = r.layouts;
  canvasState.activeId = r.active_id;
  canvasState.presets = r.presets || [];
  canvasState.boxes = structuredClone(activeLayout().boxes);
  if (histFor !== canvasState.activeId) { hist.clear(); histFor = canvasState.activeId; } // undo is per layout
  hist.push(snapshot());
  renderCanvas();
  renderLayoutBar();
}
export function renderLayoutBar() {
  const lay = activeLayout();
  if (!lay) return;
  $("#layout-select").innerHTML = `<optgroup label="Your saved layouts">` + canvasState.layouts.map((l) =>
    `<option value="${l.id}" ${l.id === canvasState.activeId ? "selected" : ""}>${esc(l.name)}${l.locked ? " (locked)" : ""}</option>`).join("") +
    `</optgroup><optgroup label="Premade scenes (adds a copy you can edit)">` +
    canvasState.presets.map((n) => `<option value="preset:${esc(n)}">+ ${esc(n)}</option>`).join("") + `</optgroup>`;
  $("#lock-btn").textContent = lay.locked ? "Unlock" : "Lock";
  $("#edit-btn").disabled = !!lay.locked;
  if (lay.locked && canvasState.editing) setEditing(false);
  document.body.classList.toggle("layout-locked", !!lay.locked); // keeps Unlock reachable outside edit mode
  updateUndo();
}
const camVideos = {};
function videoFor(camId) {
  if (!camVideos[camId]) {
    const v = document.createElement("video");
    Object.assign(v, { autoplay: true, muted: true, playsInline: true });
    camVideos[camId] = v;
  }
  return camVideos[camId];
}
const cropCss = (c) => (c ? `inset(${c[1] * 100}% ${(1 - c[0] - c[2]) * 100}% ${(1 - c[1] - c[3]) * 100}% ${c[0] * 100}%)` : "none");
export const flipCss = (b) => `scale(${b.flipx ? -1 : 1}, ${b.flipy ? -1 : 1})`;
function place(el, b) {
  Object.assign(el.style, { left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, zIndex: b.z });
  // the box toolbar (32px) sits above the box when the stage has room; below a small box, else inside its top
  const room = 40 / ($("#canvas").clientHeight || 1);
  el.dataset.tools = b.y >= room ? "above" : b.h < 3 * room && b.y + b.h <= 1 - room ? "below" : "inside";
}
let selected = null; // the box last pressed in edit mode: it keeps its toolbar
export function renderCanvas() {
  const cv = $("#canvas");
  const park = document.querySelector("#tab-timer > div[hidden]");
  Object.values(textEl).forEach((id) => park.appendChild($(`#${id}`)));
  cv.innerHTML = "";
  for (const b of canvasState.boxes) {
    const cam = b.id.startsWith("cam:") ? camById(b.id) : null;
    if (b.hidden || (b.id.startsWith("cam:") && !cam)) continue;
    const el = document.createElement("div");
    el.className = `box${b.id === selected ? " is-selected" : ""}`;
    el.dataset.id = b.id;
    place(el, b);
    if (cam) {
      const v = videoFor(cam.id);
      v.style.objectFit = b.fit;
      v.style.transform = flipCss(b);
      v.style.objectViewBox = cropCss(cam.crop);
      el.appendChild(v);
      el.insertAdjacentHTML("beforeend", `<div class="cam-msg"></div><div class="cam-label"><button class="rec" data-rec="${esc(cam.id)}"></button><span>${esc(cam.name)}</span><span class="st"></span></div>`);
    } else {
      el.appendChild($(`#${textEl[b.id]}`));
    }
    const tool = (attrs, ic, label) => `<button ${attrs} aria-label="${label}" title="${label}">${icon(ic)}</button>`;
    el.insertAdjacentHTML("beforeend", `<div class="box-tools">${cam ? `<button data-fit>${b.fit === "cover" ? "Fit" : "Fill"}</button>` +
      tool(`data-flip="flipx" aria-pressed="${!!b.flipx}"`, "flip-h", "Flip left-right") + tool(`data-flip="flipy" aria-pressed="${!!b.flipy}"`, "flip-v", "Flip upside-down") : ""}` +
      tool('data-z="1"', "arrow-up", "Bring forward") + tool('data-z="-1"', "arrow-down", "Send back") + tool("data-hide", "close", "Hide") + "</div>" +
      ["nw", "ne", "sw", "se"].map((h) => `<div class="handle ${h}" data-handle="${h}"></div>`).join(""));
    cv.appendChild(el);
  }
  if (!cv.querySelector('.box[data-id^="cam:"]')) { // CSS hides it while editing
    cv.insertAdjacentHTML("beforeend", `<div class="canvas-hint"><span>No camera on the canvas yet.</span><button class="btn btn--sm" data-addcam>${icon("plus")}Add camera</button></div>`);
  }
  updateCamBoxes();
}
function updateCamBoxes() {
  for (const c of cams.list()) {
    const el = document.querySelector(`#canvas .box[data-id="cam:${CSS.escape(c.id)}"]`);
    if (!el) { cams.detach(c.id); continue; }
    // while editing, a camera that is not there still gets a box, so it can be placed in advance
    const ph = canvasState.editing && (!c.online || cams.sleeping());
    const msg = ph ? "not connected" : cams.message(c), m = el.querySelector(".cam-msg");
    if (ph) m.innerHTML = `<span><b>${esc(c.name)}</b><br>not connected</span>`;
    else m.textContent = msg;
    m.hidden = !msg;
    el.querySelector(".st").textContent = c.link ? c.link.toUpperCase() : "";
    const rec = el.querySelector(".rec");
    rec.innerHTML = icon(c.record ? "record" : "circle", 10) + (c.record ? "REC" : "REC off");
    rec.classList.toggle("on", c.record);
    el.classList.toggle("recording", c.recording);
    videoFor(c.id).style.objectViewBox = cropCss(c.crop);
    cams.attach(c, videoFor(c.id));
  }
  renderCamPanel();
  const n = cams.list().filter((c) => c.recording).length;
  $("#rec-dot").classList.toggle("on", n > 0);
  $("#rec-count").textContent = camStatus(cams.list());
  $("#cam-note").textContent = cams.sleeping() ? "Cameras asleep: press any key" : "";
}

// ---------- edit mode: drag to move, corner handles to resize (Shift keeps shape), 1% grid
export function setEditing(on) {
  canvasState.editing = on;
  document.body.classList.toggle("editing", on);
  $("#edit-btn").textContent = on ? "Done" : "Edit layout";
  renderCanvas(); // placeholders for cameras that are not connected; toolbars placed for the new stage size
}
let saveTimer, pendingSave = null;
export function saveBoxes() {
  clearTimeout(saveTimer);
  const id = canvasState.activeId, boxes = structuredClone(canvasState.boxes); // a layout switch within 300 ms must not save these into the next layout
  pendingSave = async () => {
    pendingSave = null;
    try {
      await api("PATCH", `/api/layouts/${id}`, { boxes });
      const lay = canvasState.layouts.find((l) => l.id === id);
      if (lay) lay.boxes = boxes;
    } catch (err) {
      showBanner(`Layout not saved: ${err.message}`);
    }
  };
  saveTimer = setTimeout(() => pendingSave?.(), 300);
}
const flushSave = () => { clearTimeout(saveTimer); return pendingSave?.(); }; // lock, switch, reset... must not drop the last change

// ---------- undo / redo: a snapshot before and after every committed change (equal ones are kept once)
const hist = createHistory(100);
let histFor = null; // the layout the history belongs to
const snapshot = () => JSON.stringify(canvasState.boxes);
const locked = () => !!activeLayout()?.locked;
export const canUndo = () => !locked() && hist.canUndo();
export const canRedo = () => !locked() && hist.canRedo();
function updateUndo() {
  $("#undo-btn").disabled = !canUndo();
  $("#redo-btn").disabled = !canRedo();
  document.dispatchEvent(new Event("canvas:change")); // elements.js redraws its panel
}
function redraw() {
  renderCanvas();
  renderLayoutBar();
  saveBoxes();
}
/** Runs fn (which changes canvasState.boxes), then redraws, saves and records the step. */
function edit(fn) {
  if (locked()) return showBanner("This layout is locked. Unlock it to change it.");
  hist.push(snapshot());
  fn();
  hist.push(snapshot());
  redraw();
}
function step(back) {
  if (locked()) return;
  const s = back ? hist.undo() : hist.redo();
  if (s === null) return;
  canvasState.boxes = JSON.parse(s);
  redraw(); // saved to the server like any other change
}
export const undo = () => step(true);
export const redo = () => step(false);
$("#undo-btn").addEventListener("click", (e) => { e.currentTarget.blur(); undo(); });
$("#redo-btn").addEventListener("click", (e) => { e.currentTarget.blur(); redo(); });
window.addEventListener("keydown", (e) => {
  if (!canvasState.editing || !(e.ctrlKey || e.metaKey) || e.altKey) return; // Cmd on a Mac
  if (e.target.matches("input, select, textarea") || document.querySelector("dialog[open], [data-blocks-timer]") || !$("#cropper").hidden) return;
  const k = e.key.toLowerCase();
  if (k === "z") e.shiftKey ? redo() : undo();
  else if (k === "y") redo();
  else return;
  e.preventDefault();
});
const snap = (v) => Math.round(v * 100) / 100;
$("#canvas").addEventListener("pointerdown", (e) => {
  if (!canvasState.editing || e.target.closest(".box-tools")) return;
  const el = e.target.closest(".box");
  selected = el?.dataset.id ?? null;
  $("#canvas").querySelectorAll(".box").forEach((x) => x.classList.toggle("is-selected", x === el));
  if (!el) return;
  const b = canvasState.boxes.find((x) => x.id === el.dataset.id);
  const rect = $("#canvas").getBoundingClientRect();
  const handle = e.target.dataset.handle || "";
  const start = { ...b }, sx = e.clientX, sy = e.clientY, before = snapshot();
  e.preventDefault();
  el.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = (ev.clientX - sx) / rect.width, dy = (ev.clientY - sy) / rect.height;
    let { x, y, w, h } = start;
    if (!handle) { x += dx; y += dy; }
    else {
      if (handle.includes("e")) w += dx;
      if (handle.includes("w")) { x += dx; w -= dx; }
      if (handle.includes("s")) h += dy;
      if (handle.includes("n")) { y += dy; h -= dy; }
      if (ev.shiftKey) { // keep the box's shape
        h = w * (start.h / start.w);
        if (handle.includes("n")) y = start.y + start.h - h;
      }
    }
    w = Math.min(Math.max(snap(w), 0.03), 1);
    h = Math.min(Math.max(snap(h), 0.03), 1);
    x = Math.min(Math.max(snap(x), 0), 1 - w);
    y = Math.min(Math.max(snap(y), 0), 1 - h);
    Object.assign(b, { x, y, w, h });
    place(el, b);
  };
  const up = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    saveBoxes();
    if (snapshot() !== before) { hist.push(before); hist.push(snapshot()); updateUndo(); }
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
});
$("#canvas").addEventListener("click", async (e) => {
  const add = e.target.closest("[data-addcam]");
  if (add) { add.blur(); return cams.openAdd(); }
  const rec = e.target.closest("[data-rec]");
  if (rec) {
    rec.blur();
    const c = cams.list().find((x) => x.id === rec.dataset.rec);
    try { await cams.setRecord(c.id, !c.record); } catch (err) { showBanner(err.message); }
    return;
  }
  const btn = e.target.closest(".box-tools button");
  if (!btn) return;
  btn.blur();
  const b = canvasState.boxes.find((x) => x.id === btn.closest(".box").dataset.id);
  edit(() => {
    if (btn.hasAttribute("data-fit")) b.fit = b.fit === "cover" ? "contain" : "cover";
    else if (btn.dataset.flip) b[btn.dataset.flip] = !b[btn.dataset.flip];
    else if (btn.dataset.z) b.z += Number(btn.dataset.z);
    else if (btn.hasAttribute("data-hide")) b.hidden = true;
  });
});

// ---------- layouts: switch, lock, save as, reset, delete
const layoutCall = async (method, path, body) => {
  await flushSave();
  try { await api(method, path, body); } catch (err) { showBanner(err.message); }
  await loadLayouts();
};
$("#layout-select").addEventListener("change", (e) => {
  const v = e.target.value;
  e.target.blur();
  setEditing(false);
  if (v.startsWith("preset:")) layoutCall("POST", "/api/layouts", { preset: v.slice(7) }); // new layout from the scene, then yours to edit
  else layoutCall("PATCH", `/api/layouts/${v}`, { active: true });
});
export const addPreset = (name) => layoutCall("POST", "/api/layouts", { preset: name }); // a new layout from the scene, yours to edit
export const toggleLock = () => layoutCall("PATCH", `/api/layouts/${canvasState.activeId}`, { locked: !activeLayout().locked });
export const saveLayoutAs = (name) => layoutCall("POST", "/api/layouts", { name, boxes: canvasState.boxes });
export const resetLayout = () => {
  if (locked()) return;
  hist.push(snapshot()); // loadLayouts pushes the reset boxes: one undo step
  layoutCall("PATCH", `/api/layouts/${canvasState.activeId}`, { reset: true });
};
export const deleteLayout = () => { setEditing(false); layoutCall("DELETE", `/api/layouts/${canvasState.activeId}`); };
$("#edit-btn").addEventListener("click", (e) => { e.currentTarget.blur(); setEditing(!canvasState.editing); });
$("#lock-btn").addEventListener("click", (e) => { e.currentTarget.blur(); toggleLock(); });

export function boxShown(camId) {
  const b = canvasState.boxes.find((x) => x.id === `cam:${camId}`);
  return !!(b && !b.hidden);
}
export const showOnCanvas = (camId) => bringToFront(`cam:${camId}`);
export function bringToFront(id) { // a lost box (hidden, behind others, tiny, missing) comes back on top
  edit(() => {
    const top = Math.max(0, ...canvasState.boxes.map((x) => x.z)) + 1;
    let b = canvasState.boxes.find((x) => x.id === id);
    if (!b) canvasState.boxes.push((b = { id, x: 0.35, y: 0.3, w: 0.3, h: 0.3, z: top, hidden: false, fit: "contain", flipx: false, flipy: false }));
    Object.assign(b, { hidden: false, z: top });
    if (b.w < 0.05 || b.h < 0.05) Object.assign(b, { w: 0.3, h: 0.3 });
  });
}
export function setShown(id, on) {
  const b = canvasState.boxes.find((x) => x.id === id);
  if (!b) return on && bringToFront(id); // a camera this layout has no box for yet
  edit(() => { b.hidden = !on; });
}
/** Flip a box setting: "fit" (fit/fill), "flipx" or "flipy". */
export function toggleBox(id, key) {
  const b = canvasState.boxes.find((x) => x.id === id);
  if (b) edit(() => { b[key] = key === "fit" ? (b.fit === "cover" ? "contain" : "cover") : !b[key]; });
}

let knownCams = null; // null, not "": with zero cameras the first change must still load the layouts
cams.on("change", () => {
  const ids = cams.list().map((c) => c.id).join(",");
  if (ids !== knownCams) { // a new camera: the server gave it a box; fetch the layout again
    knownCams = ids;
    loadLayouts().catch(() => {});
  } else {
    updateCamBoxes();
  }
});
