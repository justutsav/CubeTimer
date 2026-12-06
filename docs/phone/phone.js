// Cube Timer phone camera page. Static: it never talks to the computer's HTTP server. The QR code in Cube Timer
// opens it as .../phone/#<pairing code>; it calls the computer over WebRTC (PeerJS). Only the handshake passes
// through the public PeerJS broker; `iceServers: []` keeps the video on the local network (no relay ever carries it).
// The broker sees a hash of the code, never the code, and the picture leaves this phone only after the computer
// has proved that it knows the code (pairing.js).
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const P = window.CubeTimerPairing;
  const PEER_CONFIG = { config: { iceServers: [] }, debug: 0 };
  const BROKER_ERRORS = ["network", "server-error", "socket-error", "socket-closed", "disconnected"];
  const NOT_FOUND_MS = 15000; // no proven computer by then: it is not on this network (or Cube Timer is not open)
  const RETRY_MAX = 15000;
  const hash = location.hash.slice(1);
  const pairId = /^[0-9a-f]{32}$/.test(hash) ? hash : null; // the secret pairing code: it never leaves this page
  let target = null; // the computer's id on the broker, worked out from the code

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  let phoneId = store.get("ct-phone-id");
  if (!/^[0-9a-f]{32}$/.test(phoneId || "")) {
    phoneId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    store.set("ct-phone-id", phoneId);
  }
  let facing = store.get("ct-facing") === "front" ? "front" : "back";
  $("name").value = store.get("ct-phone-name") || "";

  let stream = null; // this phone's camera, shown on this page
  let outTrack = null; // its copy for the call: switched off until the computer has proved the code
  let videoSender = null;
  let verified = false; // the computer on this call proved the code
  let peer = null;
  let call = null; // video to the computer
  let conn = null; // control messages both ways
  let wanted = false; // the user pressed Start and not Stop
  let wake = null;
  let retry = 1000;
  let retryTimer = null;
  let dialTimer = null;

  const TEXT = {
    loading: ["", ""],
    nopair: ["Open this page from the QR code in Cube Timer",
      "On your computer, open Cube Timer and click Add camera. Then point this phone's camera at the code."],
    idle: ["Use this phone as a camera", "Tap Start camera, then allow the camera when the phone asks."],
    starting: ["Starting the camera…", "Allow the camera if the phone asks."],
    blocked: ["Camera blocked", "Allow the camera for this page in your browser's settings (iPhone: Settings, Safari, Camera), then tap Try again."],
    nocam: ["Camera not available", "Another app may be using it. Close that app, then tap Try again."],
    searching: ["Looking for your computer…", "This takes a few seconds."],
    notfound: ["Computer not found yet, retrying", "Is Cube Timer open on the computer? Phone and computer must be on the same Wi-Fi."],
    offline: ["No internet, retrying", "This page needs the internet to find your computer. The video itself stays on your Wi-Fi."],
    waiting: ["Almost there", "On the computer, open Cube Timer and click Add camera. This phone then connects by itself."],
    connected: ["Connected", "Keep this page open while you solve. The screen stays on by itself."],
    lost: ["Connection lost, reconnecting…", "Keep this page open. It reconnects by itself."],
    stopped: ["Stopped from the computer", "Tap Start camera to send video again."],
  };
  function show(state) {
    document.body.dataset.state = state;
    $("status").textContent = TEXT[state][0];
    $("detail").textContent = TEXT[state][1];
    $("start").textContent = state === "blocked" || state === "nocam" ? "Try again" : "Start camera";
  }
  function later(fn) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(fn, retry);
    retry = Math.min(retry * 2, RETRY_MAX);
  }

  function openCamera(f) {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: f === "front" ? "user" : "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
    });
  }
  function useStream(s) {
    stream = s;
    $("video").srcObject = s;
  }
  async function keepAwake() {
    try { if (navigator.wakeLock && document.visibilityState === "visible") wake = await navigator.wakeLock.request("screen"); } catch {}
  }

  async function start() {
    if (!pairId || wanted) return;
    wanted = true;
    store.set("ct-phone-name", $("name").value.trim());
    show("starting");
    try {
      useStream(await openCamera(facing));
    } catch (e) {
      wanted = false;
      return show(e.name === "NotAllowedError" || e.name === "SecurityError" ? "blocked" : "nocam");
    }
    keepAwake();
    show("searching");
    retry = 1000;
    target = await P.peerId(pairId);
    ensurePeer();
  }

  const live = () => verified && call?.peerConnection?.connectionState === "connected";

  function ensurePeer() {
    if (!wanted) return;
    if (peer && !peer.destroyed) return peer.open ? dial() : undefined;
    const p = (peer = new window.Peer(PEER_CONFIG));
    p.on("open", () => peer === p && dial());
    // the broker is out of reach: a call that is up does not need it, so the peer is kept and only reconnects
    p.on("disconnected", () => peer === p && !p.destroyed && later(() => peer === p && !p.destroyed && p.disconnected && p.reconnect()));
    p.on("close", () => { // PeerJS gave this peer up (it never reached the broker): start over
      if (peer !== p) return;
      peer = null;
      if (!wanted) return;
      show("offline");
      later(ensurePeer);
    });
    p.on("error", (e) => {
      if (peer !== p || !wanted) return;
      if (e.type === "peer-unavailable") { // the computer is not listening (Cube Timer closed, or a new code)
        show("notfound");
        return later(dial);
      }
      if (BROKER_ERRORS.includes(e.type)) return live() ? undefined : show("offline");
      console.warn("peer", e.type, e.message);
    });
  }

  function hangUp() {
    clearTimeout(dialTimer);
    const c = call, d = conn;
    call = conn = videoSender = null;
    verified = false;
    outTrack?.stop();
    outTrack = null;
    c?.close();
    d?.close();
  }

  function outgoing() { // the copy of the camera picture that goes into the call: dark until the computer is proven
    const t = stream.getVideoTracks()[0].clone();
    t.enabled = verified;
    return t;
  }

  function dial() {
    if (!wanted || !stream || !peer || !peer.open) return;
    if (live()) return;
    hangUp();
    outTrack = outgoing();
    const d = (conn = peer.connect(target, { metadata: { phoneId }, reliable: true }));
    const c = (call = peer.call(target, new MediaStream([outTrack]), { metadata: { phoneId } }));
    if (!c || !d) return later(dial); // the broker connection dropped meanwhile
    const pc = c.peerConnection;
    videoSender = pc.getSenders().find((s) => s.track && s.track.kind === "video") || null;
    let said = false;
    const hello = async () => { // once the computer has answered the call: prove the code, tied to this very call
      if (said || call !== c || !d.open || pc.signalingState !== "stable" || !pc.remoteDescription) return;
      said = true;
      const name = $("name").value.trim().slice(0, 40) || "Phone";
      try {
        d.send({ type: "hello", name, proof: await P.proof(pairId, "phone", pc.localDescription.sdp, pc.remoteDescription.sdp) });
      } catch (e) {
        console.warn("pairing proof", e);
      }
    };
    d.on("open", hello);
    pc.addEventListener("signalingstatechange", hello);
    d.on("data", (m) => onMessage(m, c));
    pc.addEventListener("connectionstatechange", () => {
      if (call !== c) return;
      const st = pc.connectionState;
      if (st === "connected") {
        if (verified) show("connected"); // came back by itself
      } else if (st === "failed" || st === "closed") {
        show(verified ? "lost" : "notfound");
        later(dial);
      } else if (st === "disconnected") { // often comes back by itself within a few seconds
        show("lost");
        clearTimeout(dialTimer);
        dialTimer = setTimeout(() => call === c && pc.connectionState !== "connected" && dial(), 5000);
      }
    });
    c.on("close", () => { if (call === c && wanted) { show(verified ? "lost" : "notfound"); later(dial); } });
    dialTimer = setTimeout(() => {
      if (call === c && !verified) { show("notfound"); later(dial); }
    }, NOT_FOUND_MS);
  }

  async function tune() { // full picture rather than a smooth one: the solve is read from the video later
    const sender = videoSender;
    if (!sender) return;
    try {
      const p = sender.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = 6_000_000;
      p.degradationPreference = "maintain-resolution";
      await sender.setParameters(p);
    } catch (e) {
      console.warn("sender parameters", e);
    }
  }

  async function onMessage(m, c) {
    if (!m || typeof m !== "object" || call !== c) return;
    if (m.type === "welcome" && !verified) {
      const pc = c.peerConnection;
      let ok = false;
      try {
        ok = m.proof === await P.proof(pairId, "computer", pc.localDescription.sdp, pc.remoteDescription.sdp);
      } catch {}
      if (call !== c) return;
      if (!ok) { // whoever answered does not know the code: no picture for them
        hangUp();
        show("notfound");
        return later(dial);
      }
      verified = true;
      if (outTrack) outTrack.enabled = true; // the picture may leave the phone now
      clearTimeout(dialTimer);
      clearTimeout(retryTimer);
      retry = 1000;
      show("connected");
      return tune();
    }
    if (m.type === "denied") { // the right computer, but nobody is adding a camera there right now
      hangUp();
      show("waiting");
      return later(dial);
    }
    if (!verified) return; // nothing else is taken from a computer that has not proved the code
    if (m.type === "facing" && (m.value === "front" || m.value === "back") && m.value !== facing) switchTo(m.value);
    if (m.type === "stop") stop("stopped");
  }

  async function switchTo(f) {
    if (!stream) return;
    stream.getTracks().forEach((t) => t.stop()); // many phones cannot open two cameras at once
    outTrack?.stop();
    let s;
    try {
      s = await openCamera(f);
      facing = f;
      store.set("ct-facing", f);
    } catch {
      try { s = await openCamera(facing); } catch { return stop("nocam"); }
    }
    if (!wanted) return s.getTracks().forEach((t) => t.stop());
    useStream(s);
    if (videoSender) {
      outTrack = outgoing();
      await videoSender.replaceTrack(outTrack).catch(() => dial());
    }
    if (conn?.open && verified) conn.send({ type: "facing", value: facing });
  }

  function stop(state = "idle") {
    wanted = false;
    clearTimeout(retryTimer);
    hangUp();
    const p = peer;
    peer = null; // first: its "close" handler must not take this for a lost peer
    p?.destroy();
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    $("video").srcObject = null;
    wake?.release().catch(() => {});
    wake = null;
    show(state);
  }

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || !wanted) return;
    keepAwake(); // the browser drops the wake lock whenever the page is hidden
    if (stream && stream.getVideoTracks().every((t) => t.readyState === "live")) return;
    try { // the phone took the camera away while the page was hidden (iPhone does): open it again
      useStream(await openCamera(facing));
      hangUp();
      ensurePeer();
    } catch {
      stop("nocam");
    }
  });
  window.addEventListener("pagehide", () => { // tell the computer at once
    hangUp();
    const p = peer;
    peer = null;
    p?.destroy();
  });
  window.addEventListener("pageshow", (e) => e.persisted && wanted && ensurePeer()); // back from the page cache

  $("start").addEventListener("click", (e) => { e.currentTarget.blur(); start(); });
  $("stop").addEventListener("click", (e) => { e.currentTarget.blur(); stop(); });
  $("switch").addEventListener("click", (e) => { e.currentTarget.blur(); switchTo(facing === "back" ? "front" : "back"); });
  $("name").addEventListener("change", () => store.set("ct-phone-name", $("name").value.trim()));
  window.addEventListener("hashchange", () => location.reload()); // a new code scanned into the same tab
  show(pairId ? "idle" : "nopair");
})();
