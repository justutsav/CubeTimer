// A second browser context plays the phone: it opens the phone page (served locally at pair.local_url instead of
// GitHub Pages), taps Start camera, and the laptop page gets its picture over WebRTC and records it.
// Needs the public PeerJS broker (0.peerjs.com) for the handshake, so it is skipped when the broker does not answer,
// and always on CI (process.env.CI): a test must not depend on a third-party service there.
import { expect } from "@playwright/test";
import { serverTest } from "./helpers.mjs";

const test = serverTest();

let brokerUp = false;
test.beforeAll(async () => {
  if (process.env.CI) return;
  try {
    brokerUp = (await fetch("https://0.peerjs.com/peerjs/id", { signal: AbortSignal.timeout(5000) })).ok;
  } catch {}
});

// keeps every RTCPeerConnection so the test can check which ICE servers the real call used
const trackPeerConnections = () => {
  const Orig = window.RTCPeerConnection;
  window.__pcs = [];
  window.RTCPeerConnection = class extends Orig {
    constructor(...a) { super(...a); window.__pcs.push(this); }
  };
};
const connectedIce = (p) => p.evaluate(async () => {
  const out = [];
  for (const pc of window.__pcs.filter((x) => x.connectionState === "connected")) {
    const stats = await pc.getStats();
    const pair = [...stats.values()].find((r) => r.type === "candidate-pair" && r.nominated && r.state === "succeeded");
    out.push({ iceServers: pc.getConfiguration().iceServers, local: stats.get(pair?.localCandidateId)?.candidateType });
  }
  return out;
});
const allSolves = async (page) => (await (await page.request.get("/api/solves?session=all")).json()).solves;
const phoneVideoLive = (page) => page.waitForFunction(async () => {
  const { cams } = await import("/web/js/cams/index.js");
  const ph = cams.list().find((c) => c.kind === "phone" && c.online);
  const s = ph && cams.stream(ph.id);
  return !!s && [...document.querySelectorAll("#canvas video")].some((v) => v.srcObject === s && v.videoWidth > 0);
}, null, { timeout: 30000, polling: 100 });

test("phone pairs by link, shows a live picture, records a solve, drops and comes back", async ({ page, browser }) => {
  test.skip(!!process.env.CI, "needs the public PeerJS broker (0.peerjs.com); not used on CI");
  test.skip(!brokerUp, "0.peerjs.com did not answer");
  test.setTimeout(180000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.addInitScript(trackPeerConnections);
  await page.goto("/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  const { pair } = await (await page.request.get("/api/cams")).json();
  expect(pair.local_url).toMatch(/^http:\/\/localhost:\d+\/phone\/#[0-9a-f]{32}$/);

  await page.click("#addcam-btn"); // the QR on screen: the laptop starts listening for the phone
  await expect(page.locator("#addcam-status")).toHaveText(/waiting for a phone/, { timeout: 30000 });

  const phoneCtx = await browser.newContext();
  await phoneCtx.addInitScript(trackPeerConnections);
  const phone = await phoneCtx.newPage();
  phone.on("pageerror", (e) => pageErrors.push(`phone: ${e}`));
  await phone.goto(pair.local_url);
  await expect(phone.locator("#status")).toHaveText("Use this phone as a camera");
  await phone.fill("#name", "Test phone");
  const t0 = Date.now();
  await phone.click("#start");
  await expect(page.locator("#addcam-status")).toHaveText("Connected: Test phone", { timeout: 30000 });
  await phoneVideoLive(page);
  console.log(`measured: Start camera on the phone to a live picture on the laptop ${Date.now() - t0} ms`);
  await expect(phone.locator("#status")).toHaveText("Connected");
  await page.keyboard.press("Escape");
  // no STUN or TURN server is configured, and the video goes directly between the two: the chosen candidate is
  // "host" or "prflx" (peer reflexive: learned from the other side's checks), never "relay"
  for (const side of [page, phone]) {
    const ice = await connectedIce(side);
    expect(ice.length).toBeGreaterThan(0);
    for (const c of ice) {
      expect(c.iceServers).toEqual([]);
      expect(["host", "prflx"]).toContain(c.local);
    }
  }

  const cams = (await (await page.request.get("/api/cams")).json()).cams;
  const ph = cams.find((c) => c.kind === "phone");
  expect(ph).toMatchObject({ name: "Test phone", kind: "phone" });
  expect(ph.id).toMatch(/^p-[0-9a-f]{8}$/);

  // a solve records the phone
  const before = (await allSolves(page)).length;
  await page.keyboard.down("Space");
  await page.waitForTimeout(400);
  await page.keyboard.up("Space");
  await page.waitForTimeout(1500);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await allSolves(page)).length).toBe(before + 1);
  await expect.poll(async () => (await allSolves(page)).at(-1).clips.find((c) => c.camera_id === ph.id)?.status,
    { timeout: 30000 }).toBe("ok");

  // the phone page closes: the laptop says the phone is not connected
  await phone.close();
  const card = page.locator(`#cam-panel .cam-card[data-id="${ph.id}"]`);
  await expect(card).toContainText("phone not connected", { timeout: 30000 });

  // reopened (same phone, same browser storage): it reconnects as the same camera
  const again = await phoneCtx.newPage();
  await again.goto(pair.local_url);
  await expect(again.locator("#name")).toHaveValue("Test phone");
  await again.click("#start");
  await expect(card.locator(".dot.live")).toHaveCount(1, { timeout: 30000 });
  await phoneVideoLive(page);
  expect((await (await page.request.get("/api/cams")).json()).cams.filter((c) => c.kind === "phone")).toHaveLength(1);

  // front/back from the laptop: the phone switches (the fake camera just reopens) and stays connected
  await card.locator("[data-facing]").click();
  await expect.poll(async () => (await (await page.request.get("/api/cams")).json()).cams.find((c) => c.id === ph.id).facing).toBe("front");
  await expect.poll(() => again.evaluate(() => localStorage.getItem("ct-facing"))).toBe("front");
  await expect(again.locator("#status")).toHaveText("Connected");
  await phoneVideoLive(page);

  await phoneCtx.close();
  expect(pageErrors).toEqual([]);
});

test("the code is the key: no picture for a stranger, no camera without the code, new phones only while adding", async ({ page, browser, srv }) => {
  test.skip(!!process.env.CI, "needs the public PeerJS broker (0.peerjs.com); not used on CI");
  test.skip(!brokerUp, "0.peerjs.com did not answer");
  test.setTimeout(240000);
  const { pair, cams: before } = await (await page.request.get("/api/cams")).json();
  expect(before.filter((c) => c.kind === "phone")).toHaveLength(1); // "Test phone" from the test above
  const bare = `http://localhost:${srv.port}/phone/`; // the phone page without a code: PeerJS and the pairing maths, nothing started
  const PEER = { config: { iceServers: [] }, debug: 0 };

  // what the pairing service gets to see: an id worked out from the code, never the code
  const squatCtx = await browser.newContext();
  const squat = await squatCtx.newPage();
  await squat.goto(bare);
  const target = await squat.evaluate((code) => window.CubeTimerPairing.peerId(code), pair.id);
  expect(target).toMatch(/^ct-[0-9a-f]{32}$/);
  expect(target).not.toContain(pair.id);

  // 1. Cube Timer is closed and a stranger sits on its id (the pairing service could do this). The phone calls,
  // but its picture stays dark, and it never says Connected.
  await squat.evaluate(async ({ id, PEER }) => {
    const peer = new Peer(id, PEER);
    await new Promise((ok, fail) => { peer.on("open", ok); peer.on("error", (e) => fail(new Error(e.type))); });
    peer.on("connection", (conn) => { window.__conn = conn; });
    peer.on("call", (call) => {
      call.answer();
      call.on("stream", (s) => {
        window.__video = Object.assign(document.createElement("video"), { srcObject: s, muted: true, playsInline: true });
        document.body.append(window.__video);
        window.__video.play().catch(() => {});
      });
    });
  }, { id: target, PEER });
  const phoneCtx = await browser.newContext();
  const phone = await phoneCtx.newPage();
  const sockets = [];
  phone.on("websocket", (ws) => { sockets.push(ws.url()); ws.on("framesent", (f) => sockets.push(String(f.payload))); });
  await phone.goto(pair.local_url);
  await phone.fill("#name", "Second phone");
  await phone.click("#start");
  await squat.waitForFunction(() => window.__video && window.__video.videoWidth > 0 && window.__conn && window.__conn.open, null, { timeout: 30000 });
  await squat.waitForTimeout(1500); // frames keep arriving: every one of them must be dark
  const brightest = await squat.evaluate(() => {
    const v = window.__video, c = Object.assign(document.createElement("canvas"), { width: v.videoWidth, height: v.videoHeight });
    const g = c.getContext("2d");
    g.drawImage(v, 0, 0);
    let max = 0;
    g.getImageData(0, 0, c.width, c.height).data.forEach((value, i) => { if (i % 4 !== 3 && value > max) max = value; });
    return max;
  });
  console.log(`measured: brightest pixel a stranger received from the phone ${brightest} of 255`);
  expect(brightest).toBeLessThan(40);
  await expect(phone.locator("#status")).not.toHaveText("Connected");
  await squat.evaluate(() => window.__conn.send({ type: "welcome", proof: "0".repeat(64) })); // a made-up proof
  await expect(phone.locator("#status")).toHaveText("Computer not found yet, retrying", { timeout: 15000 });
  for (const text of sockets) { // nothing the phone sent to the pairing service holds the code or the camera's name
    expect(text).not.toContain(pair.id);
    expect(text).not.toContain("Second phone");
  }
  expect(sockets.length).toBeGreaterThan(0);
  await squatCtx.close();
  await phoneCtx.close();

  // 2. Cube Timer is open. A caller that knows the id but not the code never becomes a camera, even while adding.
  await page.goto("/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  await expect(page.locator("#cam-panel")).toContainText("phone not connected", { timeout: 60000 }); // the link is up
  await page.click("#addcam-btn");
  await expect(page.locator("#addcam-status")).toHaveText(/waiting for a phone/, { timeout: 30000 });
  const evilCtx = await browser.newContext();
  const evil = await evilCtx.newPage();
  await evil.goto(bare);
  const turnedAway = await evil.evaluate(async ({ id, PEER }) => {
    const peer = new Peer(PEER);
    await new Promise((ok, fail) => { peer.on("open", ok); peer.on("error", (e) => fail(new Error(e.type))); });
    const meta = { phoneId: "f".repeat(32) };
    const conn = peer.connect(id, { metadata: meta, reliable: true });
    const call = peer.call(id, await navigator.mediaDevices.getUserMedia({ video: true }), { metadata: meta });
    await new Promise((ok) => conn.on("open", ok));
    await new Promise((ok) => call.peerConnection.addEventListener("signalingstatechange", () => call.peerConnection.signalingState === "stable" && ok()));
    const closed = new Promise((ok) => conn.on("close", () => ok(true)));
    conn.send({ type: "hello", name: "Evil", proof: "0".repeat(64) });
    return Promise.race([closed, new Promise((ok) => setTimeout(() => ok(false), 10000))]);
  }, { id: target, PEER });
  expect(turnedAway).toBe(true);
  expect((await (await page.request.get("/api/cams")).json()).cams.map((c) => c.name)).not.toContain("Evil");
  await evilCtx.close();
  await page.keyboard.press("Escape");
  await expect(page.locator("#modal-root dialog[open]")).toHaveCount(0);

  // 3. A phone that has the code but was never added: turned away while nobody is adding a camera, and let in by
  // itself once the Add camera window is open.
  const newCtx = await browser.newContext();
  const fresh = await newCtx.newPage();
  await fresh.goto(pair.local_url);
  await fresh.fill("#name", "Second phone");
  await fresh.click("#start");
  await expect(fresh.locator("#status")).toHaveText("Almost there", { timeout: 30000 });
  await expect(page.locator("#banner")).toContainText("A new phone is trying to connect");
  expect((await (await page.request.get("/api/cams")).json()).cams.filter((c) => c.kind === "phone")).toHaveLength(1);
  await page.click("#addcam-btn");
  await expect(fresh.locator("#status")).toHaveText("Connected", { timeout: 60000 });
  await expect(page.locator("#addcam-status")).toContainText("Second phone", { timeout: 30000 });
  expect((await (await page.request.get("/api/cams")).json()).cams.filter((c) => c.kind === "phone").map((c) => c.name).sort()).toEqual(["Second phone", "Test phone"]);
  await newCtx.close();
});

test("phone page without a pair id says where to start", async ({ page, srv }) => {
  await page.goto(`http://localhost:${srv.port}/phone/`);
  await expect(page.locator("#status")).toHaveText("Open this page from the QR code in Cube Timer");
  await expect(page.locator("#start")).toBeHidden();
});
