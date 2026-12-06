import { $, esc, confirmClick, showBanner } from "../api.js";
import { icon } from "../icons.js";
import { boxShown, showOnCanvas } from "../canvas.js";
import { showTab } from "../tabs.js";
import { hash8 } from "./phonelink.js";
import qrcode from "../../vendor/qrcode.js";

// "Add camera" dialog. Browser mode: this computer's cameras with live thumbnails, and a QR code for a phone.
// Native mode (Linux, USB phones): the cameras the app knows, and the way to the USB guide.
let dlg = null;
let thumbs = []; // preview streams this dialog opened itself; stopped on close
let shownUrl = "";
let ctx = null; // { cams, drv } of the open dialog

function qrSvg(url) {
  const q = qrcode(0, "M");
  q.addData(url);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 16, scalable: true, alt: "QR code that opens the phone camera page" });
}

function browserBody() {
  return `<div class="addcam">
    <section class="addcam__sec" aria-labelledby="addcam-local">
      <h3 id="addcam-local">${icon("camera")}This computer</h3>
      <p class="muted">Cameras built in or plugged into this computer.</p>
      <div class="addcam__devs" id="addcam-devs"><p class="muted">Looking for cameras…</p></div>
    </section>
    <section class="addcam__sec" aria-labelledby="addcam-phone">
      <h3 id="addcam-phone">${icon("phone")}Phone</h3>
      <div class="addcam__phone">
        <div class="addcam__qr" id="addcam-qr"></div>
        <ol class="addcam__steps">
          <li>Point the phone's camera at this code and open the link.</li>
          <li>Tap <b>Start camera</b> and allow the camera.</li>
          <li>The phone shows up here and under Cameras.</li>
        </ol>
      </div>
      <p class="addcam__note">${icon("warning")}Phone and computer must be on the same Wi-Fi.</p>
      <p class="addcam__status" id="addcam-status" role="status"></p>
      <p class="addcam__privacy">The code is a key: anyone who has it can add a camera while this window is open. The pairing service never sees it, and video goes straight from phone to computer.</p>
      <div class="addcam__actions">
        <button class="btn btn--sm" data-reset title="Make a new code. Phones paired before must scan the new one.">Reset pairing</button>
        <a href="#guide/connect" data-guide>Trouble connecting? See the guide</a>
      </div>
    </section>
  </div>`;
}

function nativeBody(cams) {
  const rows = cams.list().map((c) => `<li class="list__row">
      <div class="list__main"><span class="list__title">${esc(c.name)}</span><span class="list__sub">${esc(cams.message(c) || (c.online ? "connected" : "not connected"))}</span></div>
      <div class="list__actions"><button class="btn btn--sm" data-show="${esc(c.id)}">${boxShown(c.id) ? "Bring to front" : "Show on canvas"}</button></div>
    </li>`).join("");
  return `<p class="muted">On Linux, phones connect over a USB cable once, then work over USB or Wi-Fi. Cube Timer finds them by itself.</p>
    ${rows ? `<ul class="list panel">${rows}</ul>` : `<div class="empty"><strong>No cameras found yet</strong><span>Plug in a phone or a webcam, then come back here.</span></div>`}
    <div><button class="btn" data-guide>${icon("phone")}How to connect a phone over USB</button></div>`;
}

async function renderDevices() {
  const box = dlg?.querySelector("#addcam-devs");
  if (!box) return;
  const me = dlg;
  let devs = [];
  try {
    devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  } catch {}
  if (dlg !== me) return;
  if (!devs.length) {
    box.innerHTML = `<div class="empty"><strong>No camera found on this computer</strong><span>Plug one in and reopen this window, or use a phone.</span></div>`;
    return;
  }
  if (!devs.some((d) => d.deviceId)) { // the browser hides cameras until it is allowed to use one
    box.innerHTML = `<div class="empty"><strong>Allow the camera to see a picture</strong>
      <span>Your browser asks once. Nothing is recorded until you press <kbd>Space</kbd> to time a solve.</span>
      <button class="btn btn--primary" data-allow>${icon("camera")}Allow camera</button></div>`;
    return;
  }
  const ids = await Promise.all(devs.map((d) => hash8("b-", d.deviceId)));
  if (dlg !== me) return;
  box.innerHTML = devs.map((d, i) => `<div class="card addcam__dev" data-dev="${i}">
      <div class="card__media"><video autoplay muted playsinline></video><span class="addcam__msg" hidden></span></div>
      <div class="card__body"><span class="card__title">${esc(d.label || `Camera ${i + 1}`)}</span></div>
      <div class="card__actions"><button class="btn btn--sm" data-add="${i}"></button></div>
    </div>`).join("");
  box.devs = devs;
  box.ids = ids;
  updateDevices();
  for (const [i, d] of devs.entries()) { // one at a time: some cameras refuse two opens at once
    const card = box.querySelector(`[data-dev="${i}"]`);
    const video = card.querySelector("video");
    const own = ctx.cams.stream(ctx.drv.registeredId(d, ids[i]));
    if (own) { video.srcObject = own; continue; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: d.deviceId }, width: 640, height: 360 } });
      if (dlg !== me) { s.getTracks().forEach((t) => t.stop()); return; }
      thumbs.push(s);
      video.srcObject = s;
    } catch (e) {
      const m = card.querySelector(".addcam__msg");
      m.textContent = e.name === "NotAllowedError" ? "Blocked by the browser" : "In use by another app, or unplugged";
      m.hidden = false;
    }
  }
}

function updateDevices() { // "Add" or "Added" on each local camera card
  const box = dlg?.querySelector("#addcam-devs");
  if (!box?.ids) return;
  box.ids.forEach((id, i) => {
    const b = box.querySelector(`[data-add="${i}"]`);
    const added = !!ctx.drv.registeredId(box.devs[i], id);
    b.disabled = added;
    b.innerHTML = added ? `${icon("check", 14)}Added` : `${icon("plus", 14)}Add`;
    b.classList.toggle("btn--primary", !added);
  });
}

function updatePhone() { // the QR (new after Reset pairing) and what the phone side is doing
  const pair = ctx.drv.pair();
  const qr = dlg.querySelector("#addcam-qr");
  if (!qr) return;
  if (pair && pair.url !== shownUrl) {
    shownUrl = pair.url;
    qr.innerHTML = qrSvg(pair.url);
  }
  ctx.drv.startLink(); // the code is on screen: listen for the phone now
  const phones = ctx.cams.list().filter((c) => c.kind === "phone" && c.online).map((c) => c.name);
  const st = ctx.drv.linkStatus();
  const s = dlg.querySelector("#addcam-status");
  s.className = `addcam__status${phones.length ? " is-ok" : ""}`;
  s.textContent = phones.length ? `Connected: ${phones.join(", ")}`
    : st === "ready" ? "Ready: waiting for a phone…"
    : st === "busy" ? "The phone link is open in another Cube Timer tab. Close that tab, then try again."
    : st === "offline" ? "No internet right now: a phone needs it to find this computer. Retrying…"
    : "Getting ready for a phone…";
}

export function openAdd(cams, drv) {
  if (dlg?.open) return;
  ctx = { cams, drv };
  shownUrl = "";
  dlg = document.createElement("dialog");
  dlg.className = "modal modal--wide";
  dlg.setAttribute("aria-labelledby", "addcam-title");
  dlg.innerHTML = `<div class="modal__head"><h2 id="addcam-title">Add a camera</h2>
      <button class="icon-btn" data-close aria-label="Close" title="Close">${icon("close")}</button></div>
    <div class="modal__body">${cams.mode === "browser" ? browserBody() : nativeBody(cams)}</div>
    <div class="modal__foot"><button class="btn btn--primary" data-close>Done</button></div>`;
  $("#modal-root").append(dlg);
  const me = dlg;
  me.addEventListener("close", () => {
    thumbs.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    thumbs = [];
    me.remove();
    if (dlg === me) { dlg = null; drv.setPairing(false); }
  });
  me.addEventListener("click", async (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    if (b.matches("button")) b.blur(); // Space must never press a button instead of the timer
    if (b.matches("[data-close]")) return me.close();
    if (b.matches("[data-guide]")) {
      if (b.matches("button")) location.hash = "#guide/connect";
      me.close();
      return showTab("guide");
    }
    if (b.matches("[data-show]")) { me.close(); return showOnCanvas(b.dataset.show); }
    if (b.matches("[data-allow]")) {
      try {
        (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop());
      } catch {}
      return renderDevices();
    }
    if (b.matches("[data-add]")) {
      const box = me.querySelector("#addcam-devs");
      b.disabled = true;
      try { await drv.addLocal(box.devs[+b.dataset.add]); } catch (err) { b.disabled = false; showBanner(`Camera not added: ${err.message}`); }
      return;
    }
    if (b.matches("[data-reset]")) {
      if (!confirmClick(b, "Click again: phones must scan the new code")) return;
      try { await drv.resetPair(); } catch (err) { showBanner(`Pairing not reset: ${err.message}`); }
    }
  });
  if (cams.mode === "browser") {
    drv.setPairing(true); // while this dialog is open a phone with the code may join as a new camera
    updatePhone();
    renderDevices();
  }
  me.showModal();
}

export function refresh() { // camera list changed while the dialog is open
  if (!dlg?.open || ctx.cams.mode !== "browser") return;
  updateDevices();
  updatePhone();
}
