import { api } from "../api.js";

// One MediaRecorder per recording camera and solve ("take"). Starts on Space-down, is thrown away when the hold is
// let go too early, stops 2 s after the solve ends, and uploads once the server has given the solve its id.
const MIMES = ["video/mp4;codecs=avc1.640028", "video/webm;codecs=vp9", "video/webm"];
const TAIL_MS = 2000; // keep filming a moment after the stop, like the native backend

export const pickMime = () => MIMES.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "";

export function createRecorder({ nameOf, onChange }) {
  let cur = null; // the take of the solve being timed
  const closing = new Set(); // takes in their 2 s tail or uploading

  function newTake() {
    const t = { recs: new Map(), timer: null };
    t.result = new Promise((res, rej) => Object.assign(t, { res, rej }));
    t.result.catch(() => {}); // nobody may ask for it (solve not saved): never an unhandled rejection
    t.solveId = new Promise((give) => (t.give = give)); // the saved solve's id, or null when it was not saved
    return t;
  }

  async function finish(t) { // stop every recorder of the take, then upload when the solve is known
    if (t.finishing) return; // the tail timer and the next Space-down can both ask
    t.finishing = true;
    clearTimeout(t.timer);
    for (const r of t.recs.values()) if (r.mr.state !== "inactive") r.mr.stop();
    await Promise.all([...t.recs.values()].map((r) => r.done));
    closing.delete(t);
    onChange();
    const solveId = await t.solveId; // the save may still be on its way
    if (!solveId) return t.res(); // solve not saved: nothing to send
    const failed = [];
    for (const [id, r] of t.recs) { // one at a time: a solve has a few clips, and the disk is shared
      const blob = new Blob(r.chunks, { type: r.mime });
      const ext = r.mime.startsWith("video/mp4") ? "mp4" : "webm";
      try { // an empty blob is sent too: the server then marks the clip failed at once instead of after 60 s
        await api("POST", `/api/solves/${solveId}/clips/${encodeURIComponent(id)}?t0=${r.t0}&ext=${ext}`, blob);
        if (!blob.size) failed.push(`${nameOf(id)} (no picture arrived)`);
      } catch (err) {
        failed.push(`${nameOf(id)} (${err.message})`);
      }
    }
    if (failed.length) t.rej(new Error(`Video not saved from ${failed.join(", ")}. The solve itself is saved.`));
    else t.res();
  }

  return {
    // entries: [{id, stream}] of the cameras that are live and set to record
    startAll(entries) {
      if (cur) this.discard(); // a hold that never reached "idle" or "stopped"
      for (const t of closing) finish(t); // next solve within the 2 s tail: end the last one now, never block
      const mime = pickMime();
      const t = (cur = newTake());
      for (const { id, stream } of entries) {
        try {
          const mr = new MediaRecorder(stream, { ...(mime && { mimeType: mime }), videoBitsPerSecond: 8_000_000 });
          const r = { mr, chunks: [], t0: Date.now(), mime: mr.mimeType || mime || "video/webm" };
          mr.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
          mr.onstart = () => { r.t0 = Date.now(); onChange(); }; // epoch ms of the first frame (close enough)
          r.done = new Promise((res) => (mr.onstop = () => { onChange(); res(); }));
          mr.start(); // a track that ends mid-solve stops this recorder; what it has is still uploaded
          t.recs.set(id, r);
        } catch (err) {
          console.warn("recorder", id, err);
        }
      }
      onChange();
    },
    discard() { // hold let go too early: nothing is kept
      const t = cur;
      cur = null;
      if (!t) return;
      for (const r of t.recs.values()) if (r.mr.state !== "inactive") r.mr.stop();
      t.res();
      onChange();
    },
    // The solve is over: its take stops after the tail. The caller gets the take's own handle, because the next
    // hold may begin (a new `cur`) before the server has answered with this solve's id.
    stopped() {
      const t = cur;
      cur = null;
      if (!t) return { recorded: [], saved: () => Promise.resolve(), dropped() {} };
      closing.add(t);
      t.timer = setTimeout(() => finish(t), TAIL_MS);
      return {
        recorded: [...t.recs.keys()],
        saved(solveId) { t.give(solveId); return t.result; }, // resolves once every clip is uploaded; rejects with a banner text
        dropped() { t.give(null); }, // the solve was not saved: nothing is sent
      };
    },
    isRecording: (id) => [cur, ...closing].some((t) => t && t.recs.get(id)?.mr.state === "recording"),
    active: () => !!cur,
  };
}
