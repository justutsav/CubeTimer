import { api, showBanner } from "../api.js";
import { boxShown } from "../canvas.js";
import { createRecorder } from "./recorder.js";
import { createPhoneLink, hash8 } from "./phonelink.js";

// Browser backend (browsercams.py): the page owns the cameras. This computer's cameras come from getUserMedia,
// phones from phonelink.js; each solve is recorded here and uploaded. Rows carry the native driver's field names.
const VIDEO = { width: 1280, height: 720, frameRate: 30 };
const SLEEP_MS = 15 * 60 * 1000;

const camName = (label) => (label || "").replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "").trim().slice(0, 40) || "Camera";
const errorText = (e) => ({
  NotAllowedError: "camera blocked: allow it with the camera icon in the address bar, then Try again",
  SecurityError: "camera blocked: allow it with the camera icon in the address bar, then Try again",
  NotFoundError: "camera not found: plug it in, then Try again",
  OverconstrainedError: "camera not found: plug it in, then Try again",
  NotReadableError: "camera busy: close other apps that use it, then Try again",
  AbortError: "camera busy: close other apps that use it, then Try again",
}[e.name] || `camera did not start (${e.name || e.message}): Try again`);

async function cameraPermission() { // "granted" | "prompt" | "denied"
  try { return (await navigator.permissions.query({ name: "camera" })).state; } catch { return "granted"; } // not every browser can tell
}

export function createBrowser(emit) {
  let rows = []; // GET /api/cams .cams
  let pair = null;
  let sleep = false;
  let lastActive = Date.now();
  const streams = {}; // local camera id -> MediaStream
  const opening = {}; // local camera id -> true while getUserMedia runs
  const errors = {}; // local camera id -> what the card says
  const adding = new Set(); // local camera ids open before their row exists (ensureDefault)
  let pairing = false; // the Add camera dialog is open: a phone never seen before may join
  let toldAway = 0;
  const change = () => emit("change");
  const rowOf = (id) => rows.find((r) => r.id === id);
  const nameOf = (id) => rowOf(id)?.name || id;
  const rec = createRecorder({ nameOf, onChange: change });
  const link = createPhoneLink({
    onChange: change,
    onPhone: (id, name) => !rowOf(id) && api("POST", "/api/cams", { id, name, kind: "phone" }).catch((e) => showBanner(`Phone not added: ${e.message}`)),
    onFacing: (id, facing) => rowOf(id) && rowOf(id).facing !== facing && patch(id, { facing }).catch(() => {}),
    facingOf: (id) => rowOf(id)?.facing,
    mayAdd: (id) => pairing || !!rowOf(id),
    onTurnedAway() { // the phone retries every few seconds: say it once a minute at most
      if (Date.now() - toldAway < 60000) return;
      toldAway = Date.now();
      showBanner("A new phone is trying to connect. Click Add camera to let it in.");
    },
  });
  const patch = (id, body) => api("PATCH", `/api/cams/${encodeURIComponent(id)}`, body);
  const streamOf = (r) => {
    if (!r.enabled) return null;
    if (r.kind === "phone") return link.stream(r.id);
    const s = streams[r.id];
    return s && s.active ? s : null;
  };

  function keep(id, s) { // a local stream now belongs to camera `id`
    streams[id] = s;
    delete errors[id];
    s.getVideoTracks().forEach((t) => (t.onended = () => { // unplugged, or the system took it away
      if (streams[id] !== s) return;
      delete streams[id];
      errors[id] = "camera lost: plug it back in, then Try again";
      if (rec.isRecording(id)) showBanner(`${nameOf(id)} stopped during the solve: its video ends there.`);
      change();
    }));
  }
  function release(id) {
    streams[id]?.getTracks().forEach((t) => t.stop());
    delete streams[id];
  }

  async function open(r, fromClick) { // start a registered local camera
    if (opening[r.id] || streamOf(r) || sleep) return;
    opening[r.id] = true;
    delete errors[r.id];
    change();
    try {
      const perm = await cameraPermission();
      if (perm === "prompt" && !fromClick) { // the first permission prompt always follows a click
        errors[r.id] = "paused: press Try again to turn it on";
        return;
      }
      let devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      if (devs.length && !devs.some((d) => d.deviceId)) { // no permission yet: ids are hidden until one is granted
        (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop());
        devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      }
      let dev = null;
      for (const d of devs) if (!dev && d.deviceId && (await hash8("b-", d.deviceId)) === r.id) dev = d;
      dev ||= devs.find((d) => r.label && d.label === r.label); // the browser gave it a new id (site data cleared)
      if (!dev) throw Object.assign(new Error("not found"), { name: "NotFoundError" });
      const s = await navigator.mediaDevices.getUserMedia({ video: { ...VIDEO, deviceId: { exact: dev.deviceId } } });
      if (!rowOf(r.id)?.enabled || sleep) s.getTracks().forEach((t) => t.stop()); // turned off or asleep meanwhile
      else keep(r.id, s);
    } catch (e) {
      errors[r.id] = errorText(e);
    } finally {
      delete opening[r.id];
      change();
    }
  }

  // cameras sleep after 15 min without a key or a solve; any key or mouse use wakes them
  const active = () => {
    lastActive = Date.now();
    if (!sleep) return;
    sleep = false;
    rows.forEach((r) => r.kind === "local" && r.enabled && open(r, false));
    change();
  };
  ["keydown", "pointerdown", "pointermove"].forEach((ev) => window.addEventListener(ev, active, { passive: true }));
  setInterval(() => {
    if (sleep || rec.active() || Date.now() - lastActive < SLEEP_MS) return;
    sleep = true;
    rows.forEach((r) => r.kind === "local" && release(r.id)); // shortcut: phones keep streaming while asleep, stop them too if battery complaints come
    change();
  }, 60000);

  return {
    list: () => rows.map((r) => {
      const live = !!streamOf(r);
      const state = live ? "live" : opening[r.id] ? "starting" : errors[r.id] ? "error" : "off";
      return { ...r, state, online: live, recording: rec.isRecording(r.id), link: "" }; // link chips (USB, Wi-Fi) are a native-mode fact
    }),
    sleeping: () => sleep,
    apply(data) { // GET /api/cams answer or SSE "cams" event
      rows = data.cams || [];
      pair = data.pair || null;
      for (const id of Object.keys(streams)) if (!adding.has(id) && !rowOf(id)?.enabled) release(id); // deleted or turned off
      for (const r of rows) if (r.kind === "local" && r.enabled && !errors[r.id]) open(r, false);
      if (pair && rows.some((r) => r.kind === "phone")) link.start(pair.id); // a paired phone may come back any time
      change();
    },
    attach(cam, video) {
      const s = streamOf(cam);
      if (video.srcObject !== s) video.srcObject = s;
    },
    detach() {}, // a camera without a box still records: its stream stays open
    stream: (id) => (rowOf(id) ? streamOf(rowOf(id)) : null),
    message(c) {
      if (!c.enabled) return "turned off";
      if (c.kind === "local" && sleep) return "asleep: press any key";
      if (c.kind === "phone" && !c.online) {
        const st = link.status();
        if (st === "busy") return "the phone link is open in another Cube Timer tab: close that tab";
        if (st === "offline") return "no internet: phones need it to find this computer, retrying";
        if (st !== "ready") return "starting the phone link…";
        return "phone not connected: open the Cube Timer page on the phone (it reconnects by itself)";
      }
      if (errors[c.id]) return errors[c.id];
      if (!c.record && !boxShown(c.id)) return "hidden in this layout: pick a layout with it, or Show on canvas";
      if (c.state === "starting") return "starting…";
      if (c.state === "off") return "waiting…";
      return "";
    },
    setRecord: (id, on) => patch(id, { record: on }),
    async setEnabled(id, on) {
      await patch(id, { enabled: on });
      const r = rowOf(id);
      if (r?.kind === "phone" && !on) link.send(id, { type: "stop" }); // the phone stops filming and says so
      if (r?.kind === "local" && on) { delete errors[id]; open({ ...r, enabled: true }, true); }
    },
    async setFacing(id, facing) {
      link.send(id, { type: "facing", value: facing });
      await patch(id, { facing });
    },
    async reconnect(id) { // "Try again" on a card: a click, so the permission prompt may show
      const r = rowOf(id);
      if (r?.kind !== "local") return;
      lastActive = Date.now();
      sleep = false;
      release(id);
      delete errors[id];
      await open(r, true);
    },
    setCrop: (id, rect) => patch(id, { crop: rect }),
    timerState(st) {
      lastActive = Date.now();
      if (st === "holding") rec.startAll(rows.filter((r) => r.record && streamOf(r)).map((r) => ({ id: r.id, stream: streamOf(r) })));
      else if (st === "idle") rec.discard();
    },
    solveEnded() {
      lastActive = Date.now();
      return rec.stopped();
    },

    // ---------- for addcam.js and the first-run flow
    pair: () => pair,
    linkStatus: () => link.status(),
    startLink: () => pair && link.start(pair.id), // the QR is on screen: be ready for the phone
    setPairing(on) { pairing = on; }, // addcam.js: the dialog with the QR opened or closed
    resetPair: () => api("POST", "/api/pair/reset"),
    // the registered camera of a device: by its hashed id, else by label (the browser gave it a new id when site
    // data was cleared). shortcut: two identical cameras with the same label and new ids look like one, ask if seen
    registeredId: (dev, hashed) => (rowOf(hashed) ? hashed : rows.find((r) => r.kind === "local" && r.label && r.label === dev.label)?.id),
    async addLocal(dev) { // dev: a MediaDeviceInfo with a deviceId
      const hashed = await hash8("b-", dev.deviceId);
      const known = this.registeredId(dev, hashed);
      if (known) return known;
      await api("POST", "/api/cams", { id: hashed, name: camName(dev.label), kind: "local", label: dev.label });
      return hashed;
    },
    async ensureDefault() {
      const have = rows.find((r) => r.kind === "local");
      if (have) return { ok: true, id: have.id };
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: VIDEO });
        const t = s.getVideoTracks()[0];
        const id = await hash8("b-", t.getSettings().deviceId || t.label);
        keep(id, s); // already open: apply() finds it live and does not open it again
        adding.add(id);
        try {
          await api("POST", "/api/cams", { id, name: camName(t.label), kind: "local", label: t.label });
        } catch (e) {
          release(id);
          throw e;
        } finally {
          adding.delete(id);
        }
        change();
        return { ok: true, id };
      } catch (e) {
        return { ok: false, error: e instanceof DOMException ? errorText(e) : e.message };
      }
    },
  };
}
