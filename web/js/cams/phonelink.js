// Phone cameras: the phone page (docs/phone/) calls this page over WebRTC. Only the handshake passes through the
// public PeerJS broker; `iceServers: []` keeps the video on the local network (PeerJS's default config lists TURN
// relays, which must never carry it). The broker sees a hash of the pairing code, never the code itself, and a
// caller becomes a camera only after both sides have proved that they know the code (docs/phone/pairing.js).
const PEER_CONFIG = { config: { iceServers: [] }, debug: 0 };
const RETRY_MAX = 30000;
const BROKER_ERRORS = ["network", "server-error", "socket-error", "socket-closed", "disconnected"];
const PROVE_MS = 20000; // a caller that has not proved the code by then is dropped
const WAITING_MAX = 8; // callers kept while they prove it

/** "p-" + 8 hex of SHA-256(text): stable camera ids that do not reveal the device id. */
export async function hash8(prefix, text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return prefix + [...new Uint8Array(d).slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const loadScript = (src) => new Promise((ok, fail) => {
  const s = Object.assign(document.createElement("script"), { src });
  s.onload = ok;
  s.onerror = () => fail(new Error("the phone link could not load"));
  document.head.append(s);
});
let loading = null;
function loadPeerJs() { // the same two files the phone page uses; loaded only once a phone is paired or the QR is shown
  return (loading ||= Promise.all(["/phone/peerjs.min.js", "/phone/pairing.js"].map(loadScript)).catch((e) => { loading = null; throw e; }));
}

/** onPhone(id, name): a phone proved the code and is now a camera; onFacing(id, facing): it switched camera by itself;
 * facingOf(id): the camera this computer has stored for it ("front" | "back"), sent when the phone connects;
 * mayAdd(id): false turns away a phone this computer has not seen before; onTurnedAway(): that just happened. */
export function createPhoneLink({ onChange, onPhone, onFacing, facingOf, mayAdd, onTurnedAway }) {
  let secret = null; // the pairing code (GET /api/cams .pair.id): it stays on this computer and in the QR
  let peer = null;
  let status = "off"; // off | connecting | ready | busy | offline
  let retry = 1000;
  let retryTimer = null;
  const phones = {}; // camera id -> { id, call, conn, stream, online }: callers that proved the code
  const waiting = new Map(); // remote peer id -> { call, conn, stream, timer }: callers that have not yet

  function later(fn) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(fn, retry);
    retry = Math.min(retry * 2, RETRY_MAX);
  }

  async function connect() {
    const mine = secret;
    if (!mine) return;
    const id = await window.CubeTimerPairing.peerId(mine);
    if (secret !== mine || peer) return; // reset, stopped or already connecting meanwhile
    const p = (peer = new window.Peer(id, PEER_CONFIG));
    status = "connecting";
    onChange();
    p.on("open", () => { retry = 1000; status = "ready"; onChange(); });
    p.on("call", (call) => {
      const w = caller(call.peer);
      w.call?.close();
      w.call = call;
      call.on("stream", (s) => { w.stream = s; w.live?.(); });
      call.answer(); // nothing is sent back: the phone only sends
    });
    p.on("connection", (conn) => {
      const w = caller(conn.peer);
      w.conn?.close();
      w.conn = conn;
      conn.on("data", (m) => message(conn, w, m).catch((e) => console.warn("phone link", e)));
    });
    // The broker is out of reach (sleep, Wi-Fi change, no internet): calls that are up do not need it, so the peer
    // is kept and only its broker connection is retried.
    p.on("disconnected", () => {
      if (peer !== p || p.destroyed) return;
      status = "offline";
      onChange();
      later(() => peer === p && !p.destroyed && p.disconnected && p.reconnect());
    });
    p.on("close", () => { // PeerJS gave this peer up (it never reached the broker, or the id is taken): start over
      if (peer !== p) return;
      if (status !== "busy") status = "offline";
      onChange();
      later(() => { if (peer === p) { peer = null; connect(); } });
    });
    p.on("error", (e) => {
      if (peer !== p) return;
      if (e.type === "unavailable-id") { status = "busy"; onChange(); } // another Cube Timer tab holds this pairing
      else if (!BROKER_ERRORS.includes(e.type)) console.warn("phone link", e.type, e.message);
    });
  }

  function caller(peerId) { // the record of a caller that has not proved the code yet
    let w = waiting.get(peerId);
    if (!w) {
      if (waiting.size >= WAITING_MAX) drop(waiting.keys().next().value); // the oldest goes
      w = { timer: setTimeout(() => drop(peerId), PROVE_MS) };
      waiting.set(peerId, w);
    }
    return w;
  }
  function drop(peerId) {
    const w = waiting.get(peerId);
    if (!w) return;
    waiting.delete(peerId);
    clearTimeout(w.timer);
    w.call?.close();
    w.conn?.close();
  }

  async function message(conn, w, m) { // data channel: the proof first, then facing and stop
    if (!m || typeof m !== "object" || w.conn !== conn) return;
    if (w.id) { // a proven phone reports its own camera switches
      if (m.type === "facing" && (m.value === "front" || m.value === "back")) onFacing(w.id, m.value);
      return;
    }
    if (m.type !== "hello" || w.proving) return;
    w.proving = true; // one try per caller
    const P = window.CubeTimerPairing, code = secret;
    const pc = w.call?.peerConnection, meta = w.call?.metadata || {};
    let sdps = null, ok = false;
    try {
      sdps = [pc.remoteDescription.sdp, pc.localDescription.sdp]; // the phone's offer, this computer's answer
      ok = typeof meta.phoneId === "string" && !!meta.phoneId && m.proof === await P.proof(code, "phone", ...sdps);
    } catch {} // no video call to prove against
    if (!ok || code !== secret || waiting.get(conn.peer) !== w) return drop(conn.peer);
    const id = await hash8("p-", meta.phoneId.slice(0, 100));
    if (!mayAdd(id)) { // a phone this computer has never seen, and nobody is adding a camera right now
      conn.send({ type: "denied", reason: "closed" });
      onTurnedAway();
      return setTimeout(() => drop(conn.peer), 500); // once the answer has left
    }
    conn.send({ type: "welcome", proof: await P.proof(code, "computer", ...sdps) });
    adopt(id, conn.peer, w, String(m.name || "").trim().slice(0, 40) || "Phone");
  }

  function adopt(id, peerId, w, name) {
    if (waiting.get(peerId) !== w) return; // dropped while the answer was worked out
    waiting.delete(peerId);
    clearTimeout(w.timer);
    const old = phones[id];
    if (old) { old.call?.close(); old.conn?.close(); } // the phone came back: the new call replaces the old one
    phones[id] = w;
    w.id = id;
    const { call, conn } = w;
    const pc = call.peerConnection;
    w.live = () => { // a picture counts once the call is up and a stream has arrived
      const on = phones[id] === w && !!w.stream && conn.open && pc.connectionState === "connected";
      if (on !== !!w.online) { w.online = on; onChange(); }
    };
    const off = () => { if (w.online) { w.online = false; onChange(); } };
    call.on("close", off);
    call.on("error", off);
    conn.on("close", off); // the phone page closed: quicker than the video noticing
    pc.addEventListener("connectionstatechange", w.live);
    onPhone(id, name);
    // this computer's stored facing wins on connect (a click made while the phone was away is not lost)
    if (facingOf(id)) conn.send({ type: "facing", value: facingOf(id) });
    w.live();
  }

  return {
    start(code) { // code: the pairing code from GET /api/cams; a new one (Reset pairing) drops the old peer and its phones
      if (!code || (code === secret && peer)) return;
      this.stop();
      secret = code;
      loadPeerJs().then(() => secret === code && !peer && connect()).catch((e) => {
        status = "offline";
        onChange();
        console.warn(e);
      });
    },
    stop() {
      clearTimeout(retryTimer);
      for (const k of [...waiting.keys()]) drop(k);
      for (const [k, ph] of Object.entries(phones)) {
        if (ph.conn?.open) ph.conn.send({ type: "stop" });
        ph.call?.close();
        delete phones[k];
      }
      const p = peer;
      peer = null; // first: its "close" handler must not take this for a lost peer
      p?.destroy();
      secret = null;
      status = "off";
      retry = 1000;
    },
    stream: (id) => (phones[id]?.online ? phones[id].stream : null),
    online: (id) => !!phones[id]?.online,
    send(id, msg) {
      const c = phones[id]?.conn;
      if (!c?.open) return false;
      c.send(msg);
      return true;
    },
    status: () => status,
  };
}
