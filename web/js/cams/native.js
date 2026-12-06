import { api } from "../api.js";
import { boxShown } from "../canvas.js";

// Native backend (Linux, cameras.py): previews come from each camera's v4l2loopback device, found by its label.
export function createNative(emit) {
  let list = [];
  let sleep = false;
  // live previews: each camera's v4l2loopback device, found by its label
  const streams = {};
  const videos = {}; // camera id -> the <video> its stream is shown in
  const attaching = {}; // camera id -> run being connected to the page
  const switching = {}; // camera id -> facing asked for, until its picture shows
  let camPermission = false;
  async function ensureCamPermission() {
    if (camPermission) return;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach((t) => t.stop());
    } catch {} // device may be busy; the permission grant is what we need
    camPermission = true;
  }
  async function attachPreview(cam, video) {
    videos[cam.id] = video; // detach clears it
    if (cam.state !== "live" || !cam.label) return detachPreview(cam.id);
    if (streams[cam.id] && streams[cam.id].active && streams[cam.id].run === cam.run) {
      if (video.srcObject !== streams[cam.id]) video.srcObject = streams[cam.id];
      return;
    }
    if (attaching[cam.id] === cam.run) return; // already trying for this run
    if (streams[cam.id]) detachPreview(cam.id); // camera restarted (maybe new size): an old stream shows black
    attaching[cam.id] = cam.run;
    await ensureCamPermission();
    // "live" comes before scrcpy's first frame, and the loopback only lists as a camera after it: keep trying
    for (let i = 0; i < 20 && attaching[cam.id] === cam.run; i++) {
      const dev = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === "videoinput" && d.label.startsWith(cam.label));
      if (dev) {
        try {
          const st = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: dev.deviceId } } });
          if (attaching[cam.id] !== cam.run) return st.getTracks().forEach((t) => t.stop()); // stopped/restarted meanwhile
          delete attaching[cam.id];
          st.run = cam.run;
          streams[cam.id] = st;
          video.srcObject = st;
          emit("change"); // clear "connecting video…" / "switching…"
          return;
        } catch (e) {
          console.warn("preview", cam.id, e.name);
        }
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (attaching[cam.id] === cam.run) delete attaching[cam.id];
  }
  function detachPreview(id) {
    delete attaching[id];
    if (streams[id]) streams[id].getTracks().forEach((t) => t.stop());
    delete streams[id];
    if (videos[id]) videos[id].srcObject = null;
  }

  function camMessage(c) {
    if (!c.enabled) return "turned off";
    if (sleep) return "asleep: press any key";
    if (!c.online) return c.kind === "webcam" ? "camera not found" : c.wifi ? "looking for the phone on this network…" : "plug in USB once";
    if (c.kind !== "webcam" && !c.approved) return c.asked ? "waiting for Start camera on the phone" : "asking the phone…";
    if (!c.record && !boxShown(c.id)) return "hidden in this layout: pick a layout with it, or Show on canvas";
    const attached = streams[c.id] && streams[c.id].run === c.run;
    if (switching[c.id] && c.state !== "error") { // the box says so until the other camera's picture is up
      if (c.state !== "live" || c.facing !== switching[c.id] || (!attached && boxShown(c.id))) return `switching to ${switching[c.id]} camera…`;
      delete switching[c.id];
    }
    if (c.state === "live" && !attached && boxShown(c.id)) return "connecting video…";
    if (c.state === "starting") return "starting…";
    if (c.state === "error" && c.error.startsWith("phone is locked")) return "phone is locked: unlock it";
    if (c.state === "error") return `retrying${c.retry_in ? ` in ${c.retry_in}s` : "…"} (${c.error})`;
    if (c.state === "off") return "waiting…";
    return "";
  }

  const patch = (id, body) => api("PATCH", `/api/cams/${encodeURIComponent(id)}`, body);
  return {
    list: () => list,
    sleeping: () => sleep,
    apply(data) { // GET /api/cams answer or SSE "cams" event
      list = data.cams;
      sleep = data.sleeping;
      emit("change");
    },
    attach: attachPreview,
    detach: detachPreview,
    stream: (id) => streams[id],
    message: camMessage,
    setRecord: (id, on) => patch(id, { record: on }),
    setEnabled: (id, on) => patch(id, { enabled: on }),
    async setFacing(id, facing) {
      switching[id] = facing;
      emit("change");
      try { await patch(id, { facing }); } catch (err) { delete switching[id]; emit("change"); throw err; }
    },
    reconnect: (id) => patch(id, { reconnect: true }),
    setCrop: (id, rect) => patch(id, { crop: rect }),
    timerState: (st) => api("POST", "/api/timer", { state: st }).catch(() => {}), // cameras record from Space down
    solveEnded() { // the server cuts the clips itself: it hears "stopped" once the solve is saved, or was not
      const stopped = () => this.timerState("stopped");
      return { recorded: [], saved: async () => { stopped(); }, dropped: stopped };
    },
  };
}
