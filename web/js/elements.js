import { $, esc, confirmClick } from "./api.js";
import { icon } from "./icons.js";
import { canvasState } from "./state.js";
import { cams } from "./cams/index.js";
import { openCropper } from "./crop.js";
import {
  activeLayout, addPreset, bringToFront, canRedo, canUndo, deleteLayout, redo, resetLayout, saveLayoutAs,
  setShown, toggleBox, toggleLock, undo,
} from "./canvas.js";

// Elements panel: takes the place of the timer column while the layout is being edited (body.editing).
// Lists every camera the app knows (connected or not, on this layout or not) and the three text boxes.
const TEXT_BOXES = [["timer", "Timer"], ["stats", "Averages"], ["pb", "PB"]];

const iconBtn = (act, ic, label, attrs = "") =>
  `<button type="button" class="icon-btn icon-btn--sm" data-act="${act}" aria-label="${label}" title="${label}" ${attrs}>${icon(ic)}</button>`;
const pressed = (on) => `aria-pressed="${on ? "true" : "false"}"`;

function rowHtml(id, name, cam) {
  const b = canvasState.boxes.find((x) => x.id === id);
  const shown = !!(b && !b.hidden);
  const where = !b ? "Not in this layout" : b.hidden ? "Hidden" : "On the canvas";
  const conn = !cam ? "" : cams.sleeping() ? " · asleep" : cam.online ? " · connected" : " · not connected";
  const noBox = b ? "" : "disabled";
  return `<li class="list__row el-row${cam ? " el-row--cam" : ""}${shown ? "" : " is-off"}" data-id="${esc(id)}">
    <div class="list__main"><span class="list__title">${esc(name)}</span><span class="list__sub">${where}${conn}</span></div>
    <div class="list__actions">
      ${iconBtn("show", shown ? "eye" : "eye-off", `${shown ? "Hide" : "Show"} ${esc(name)}`)}
      ${iconBtn("front", "layers", "Bring to front")}
      ${cam ? iconBtn("fit", "maximize", "Fill the box (cuts the edges)", `${pressed(b?.fit === "cover")} ${noBox}`) +
        iconBtn("flipx", "flip-h", "Flip left-right", `${pressed(b?.flipx)} ${noBox}`) +
        iconBtn("flipy", "flip-v", "Flip upside-down", `${pressed(b?.flipy)} ${noBox}`) +
        iconBtn("crop", "crop", "Crop the picture", pressed(!!cam.crop)) : ""}
    </div></li>`;
}

let lastList = "";
function render() {
  const lay = activeLayout();
  if (!lay) return;
  const list = cams.list().map((c) => rowHtml(`cam:${c.id}`, c.name, c)).join("") +
    TEXT_BOXES.map(([id, name]) => rowHtml(id, name, null)).join("");
  if (list !== lastList) { // unchanged rows keep keyboard focus
    lastList = list;
    $("#el-list").innerHTML = list;
  }
  $("#el-undo").disabled = !canUndo();
  $("#el-redo").disabled = !canRedo();
  $("#el-lock").lastChild.textContent = lay.locked ? "Unlock" : "Lock";
  $("#delete-btn").disabled = canvasState.layouts.length < 2;
  const scenes = canvasState.presets.map((n) => `<li><button type="button" class="btn btn--ghost btn--sm el-scene" data-preset="${esc(n)}">${icon("plus")}${esc(n)}</button></li>`).join("");
  if ($("#el-scenes").dataset.html !== scenes) $("#el-scenes").innerHTML = $("#el-scenes").dataset.html = scenes;
}

export function init() {
  const panel = $("#elements-panel");
  panel.innerHTML = `
    <section class="el-sec" aria-labelledby="el-boxes-head">
      <h3 class="side__head" id="el-boxes-head">On the canvas</h3>
      <ul class="list el-list" id="el-list"></ul>
      <button type="button" class="btn btn--sm" data-act="addcam">${icon("plus")}Add camera</button>
    </section>
    <section class="el-sec" aria-labelledby="el-layout-head">
      <h3 class="side__head" id="el-layout-head">This layout</h3>
      <div class="el-actions">
        <button type="button" class="btn btn--sm" id="el-undo" data-act="undo" title="Undo (Ctrl+Z)">${icon("undo")}Undo</button>
        <button type="button" class="btn btn--sm" id="el-redo" data-act="redo" title="Redo (Ctrl+Y)">${icon("redo")}Redo</button>
        <button type="button" class="btn btn--sm" id="reset-btn" data-act="reset" title="Put every box back where it started">${icon("rotate")}Reset</button>
        <button type="button" class="btn btn--sm" id="saveas-btn" data-act="saveas">Save as…</button>
        <button type="button" class="btn btn--sm" id="el-lock" data-act="lock" title="A locked layout can't be changed by accident">${icon("lock")}<span>Lock</span></button>
        <button type="button" class="btn btn--sm btn--danger" id="delete-btn" data-act="delete">${icon("trash")}<span>Delete layout</span></button>
      </div>
      <form class="el-saveas" id="el-saveas" hidden>
        <input type="text" class="input input--sm" id="el-saveas-name" maxlength="40" placeholder="Name of the new layout" aria-label="Name of the new layout" required>
        <button type="submit" class="btn btn--sm">Save</button>
      </form>
    </section>
    <section class="el-sec" aria-labelledby="el-scenes-head">
      <h3 class="side__head" id="el-scenes-head">Premade scenes</h3>
      <p class="muted el-note">Adds a new layout you can change.</p>
      <ul class="list el-scenes" id="el-scenes"></ul>
    </section>`;

  panel.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.type === "submit") return;
    btn.blur(); // Space must never press a button instead of starting the timer
    if (btn.dataset.preset) return addPreset(btn.dataset.preset);
    const id = btn.closest("[data-id]")?.dataset.id;
    const box = canvasState.boxes.find((x) => x.id === id);
    switch (btn.dataset.act) {
      case "show": return setShown(id, !(box && !box.hidden));
      case "front": return bringToFront(id);
      case "fit": case "flipx": case "flipy": return toggleBox(id, btn.dataset.act);
      case "crop": return openCropper(id.slice(4));
      case "addcam": return cams.openAdd();
      case "undo": return undo();
      case "redo": return redo();
      case "reset": return resetLayout();
      case "lock": return toggleLock();
      case "delete": return confirmClick(btn.lastChild, "Click again to delete") && deleteLayout();
      case "saveas": {
        $("#el-saveas").hidden = false;
        return $("#el-saveas-name").focus();
      }
    }
  });
  $("#el-saveas").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("#el-saveas-name").value.trim();
    if (!name) return;
    $("#el-saveas").hidden = true;
    $("#el-saveas-name").value = "";
    saveLayoutAs(name);
  });
  $("#el-saveas-name").addEventListener("keydown", (e) => { if (e.key === "Escape") $("#el-saveas").hidden = true; });

  document.addEventListener("canvas:change", render);
  cams.on("change", render);
  render();
}
