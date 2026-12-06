import { api } from "../api.js";
import { createNative } from "./native.js";
import { createBrowser } from "./browser.js";

// One facade for both camera backends. The page only talks to `cams`; each driver hides how the pictures arrive.
const subs = {};
const emit = (evt) => (subs[evt] || []).forEach((fn) => fn());
const drivers = { native: createNative(emit), browser: createBrowser(emit) };
let driver = drivers.native;
let addcam = null; // the Add camera dialog module, loaded on first use

export const cams = {
  mode: "native", // from GET /api/cams (.mode; missing = "native")
  canAdd: false,
  list: () => driver.list(),
  sleeping: () => driver.sleeping(),
  async init() { // throws when the server has no camera routes (404): the caller still loads the layouts
    const r = await api("GET", "/api/cams");
    cams.mode = r.mode || "native";
    driver = drivers[cams.mode] || drivers.native;
    cams.canAdd = cams.mode === "browser";
    driver.apply(r);
  },
  onEvent: (data) => driver.apply(data), // events.js owns the one EventSource and forwards its "cams" events
  on(evt, fn) { (subs[evt] ||= []).push(fn); },
  attach: (cam, videoEl) => driver.attach(cam, videoEl),
  detach: (camId) => driver.detach(camId),
  stream: (camId) => driver.stream(camId) || null,
  message: (cam) => driver.message(cam),
  setRecord: (id, on) => driver.setRecord(id, on),
  setEnabled: (id, on) => driver.setEnabled(id, on),
  setFacing: (id, facing) => driver.setFacing(id, facing),
  reconnect: (id) => driver.reconnect(id),
  setCrop: (id, rect) => driver.setCrop(id, rect),
  timerState: (st) => driver.timerState(st), // "holding" | "running" | "idle"
  // The solve just ended. Returns { recorded: [camera ids], saved(solveId) -> Promise, dropped() }: call saved() with
  // the id the server gave the solve, or dropped() when it could not be saved.
  solveEnded: () => driver.solveEnded(),
  // Browser mode: asks for camera permission and registers this computer's default camera when no local camera is
  // registered yet. Call it from a click (the permission prompt must follow one). Native mode: nothing to do.
  ensureDefault: () => (cams.mode === "browser" ? drivers.browser.ensureDefault() : Promise.resolve({ ok: true })),
  async openAdd() { // dynamic: addcam.js imports canvas.js, which imports this file
    if (!addcam) {
      addcam = await import("./addcam.js");
      cams.on("change", addcam.refresh);
    }
    addcam.openAdd(cams, drivers.browser);
  },
};
