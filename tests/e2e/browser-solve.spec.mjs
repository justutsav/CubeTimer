// Browser cameras end to end, with Chrome's fake camera: add this computer's camera, time a solve, get its clip
// (and the composed canvas video when ffmpeg exists); lose the camera mid-solve without losing the solve.
import { expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { serverTest } from "./helpers.mjs";

const test = serverTest();
test.describe.configure({ mode: "serial" }); // one database for the file: each test builds on the one before

const hasFfmpeg = (() => {
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; }
})();

async function open(page) {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => errors.push(`pageerror: ${e}`));
  await page.goto("/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  return errors;
}
const allSolves = async (page) => (await (await page.request.get("/api/solves?session=all")).json()).solves;
const camRows = async (page) => (await (await page.request.get("/api/cams")).json()).cams;

/** Times one solve of about 1.5 s; `during` runs while the timer runs. Returns the new solve row. */
async function solve(page, during) {
  const before = await allSolves(page);
  await page.keyboard.down("Space");
  await page.waitForTimeout(400);
  await page.keyboard.up("Space");
  await page.waitForTimeout(700);
  if (during) await during();
  await page.waitForTimeout(800);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await allSolves(page)).length).toBe(before.length + 1);
  const ids = new Set(before.map((s) => s.id));
  return (await allSolves(page)).find((s) => !ids.has(s.id));
}
/** Waits until no clip of the solve is pending; returns its clips. */
async function settledClips(page, solveId) {
  let clips = [];
  await expect.poll(async () => {
    clips = (await allSolves(page)).find((s) => s.id === solveId).clips;
    return clips.length > 0 && clips.every((c) => c.status !== "pending");
  }, { timeout: 30000 }).toBe(true);
  return clips;
}

test("default camera: ensureDefault registers this computer's camera once", async ({ page }) => {
  test.setTimeout(60000);
  const errors = await open(page);
  await expect(page.locator("#cam-panel .cam-card")).toHaveCount(0);
  const first = await page.evaluate(async () => (await import("/web/js/cams/index.js")).cams.ensureDefault());
  expect(first.ok).toBe(true);
  expect(first.id).toMatch(/^b-[0-9a-f]{8}$/);
  await expect(page.locator("#cam-panel .cam-card")).toHaveCount(1);
  await expect(page.locator("#cam-panel .cam-card .dot.live")).toHaveCount(1);
  await page.waitForFunction(() => [...document.querySelectorAll("#canvas video")].some((v) => v.videoWidth > 0));
  const again = await page.evaluate(async () => (await import("/web/js/cams/index.js")).cams.ensureDefault());
  expect(again).toEqual({ ok: true, id: first.id });
  expect((await camRows(page)).map((c) => [c.id, c.kind])).toEqual([[first.id, "local"]]);
  expect(errors).toEqual([]);
});

test("Add camera dialog: thumbnail, QR, Added state, add again after removal", async ({ page }) => {
  test.setTimeout(60000);
  const errors = await open(page);
  const [cam] = await camRows(page);
  await page.click("#addcam-btn");
  const dlg = page.locator("#modal-root dialog[open]");
  await expect(dlg).toBeVisible();
  await expect(dlg.locator("#addcam-qr svg")).toBeVisible();
  await expect(dlg).toContainText("Phone and computer must be on the same Wi-Fi.");
  await expect(dlg).toContainText("The pairing service never sees it, and video goes straight from phone to computer.");
  const add = dlg.locator(".addcam__dev [data-add]").first();
  await expect(add).toHaveText("Added");
  await expect(add).toBeDisabled();
  await page.waitForFunction(() => [...document.querySelectorAll(".addcam__dev video")].some((v) => v.videoWidth > 0));
  expect((await page.request.delete(`/api/cams/${cam.id}`)).ok()).toBe(true);
  await expect(add).toHaveText("Add");
  await add.click();
  await expect(add).toHaveText("Added");
  // each test has a new browser context, so the browser gave the camera a new id: still one camera, matched again
  expect((await camRows(page)).map((c) => c.kind)).toEqual(["local"]);
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(page.locator("#cam-panel .cam-card .dot.live")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("a solve records the camera: clip ok and on disk within 30 s", async ({ page, srv }) => {
  test.setTimeout(90000);
  const errors = await open(page);
  await expect(page.locator("#cam-panel .cam-card .dot.live")).toHaveCount(1);
  const [cam] = await camRows(page);
  // measured: Space-down to the MediaRecorder "start" event (its first frame is being written)
  await page.evaluate(() => {
    window.__recLag = null;
    window.addEventListener("keydown", (e) => { if (e.code === "Space" && !window.__down) window.__down = performance.now(); }, true);
    const Orig = window.MediaRecorder;
    window.MediaRecorder = class extends Orig {
      constructor(...a) {
        super(...a);
        this.addEventListener("start", () => { if (window.__recLag === null) window.__recLag = performance.now() - window.__down; });
      }
    };
  });
  const s = await solve(page);
  await expect(page.locator("#cam-panel .cam-card .sub")).not.toHaveText("recording"); // recorder stopped after the 2 s tail
  const lag = await page.evaluate(() => window.__recLag);
  console.log(`measured: Space-down to recording started ${lag === null ? "not seen" : `${Math.round(lag)} ms`}`);
  expect(lag).not.toBeNull();
  const clips = await settledClips(page, s.id);
  const own = clips.find((c) => c.camera_id === cam.id);
  expect(own.status).toBe("ok");
  const file = path.join(srv.dataDir, "clips", own.path);
  expect(fs.statSync(file).size).toBeGreaterThan(0);
  if (hasFfmpeg) {
    const canvas = clips.find((c) => c.camera_id === "canvas");
    expect(canvas.status).toBe("ok");
    expect(fs.statSync(path.join(srv.dataDir, "clips", canvas.path)).size).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
});

test("camera lost mid-solve: solve saved, clip ok or failed, banner, next solve fine, Try again", async ({ page }) => {
  test.setTimeout(90000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await open(page);
  await expect(page.locator("#cam-panel .cam-card .dot.live")).toHaveCount(1);
  const [cam] = await camRows(page);
  const s = await solve(page, () => page.evaluate(async () => {
    const { cams } = await import("/web/js/cams/index.js");
    const track = cams.stream(cams.list()[0].id).getVideoTracks()[0];
    track.stop();
    track.dispatchEvent(new Event("ended")); // what an unplugged camera fires
  }));
  await expect(page.locator("#banner")).toContainText("stopped during the solve");
  const clips = await settledClips(page, s.id);
  expect(["ok", "failed"]).toContain(clips.find((c) => c.camera_id === cam.id).status);
  await expect(page.locator("#cam-panel .cam-card")).toContainText("camera lost");
  const next = await solve(page); // nothing live to record: the solve is still timed and saved
  expect(next.clips).toEqual([]);
  await page.locator("#cam-panel [data-reconnect]").click();
  await expect(page.locator("#cam-panel .cam-card .dot.live")).toHaveCount(1);
  expect(pageErrors).toEqual([]);
});

test("a new hold while the last solve is still saving keeps that solve's video", async ({ page }) => {
  test.setTimeout(90000);
  const errors = await open(page);
  await expect(page.locator("#cam-panel .cam-card .dot.live")).toHaveCount(1);
  const [cam] = await camRows(page);
  await page.route("**/api/solves", async (route) => { // the save answers late, as on a big history or a busy disk
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  const before = await allSolves(page);
  await page.keyboard.down("Space");
  await page.waitForTimeout(400);
  await page.keyboard.up("Space"); // the timer runs
  await page.waitForTimeout(1200);
  await page.keyboard.press("Space"); // stop: the save is on its way
  await page.waitForTimeout(100);
  await page.keyboard.down("Space"); // the next hold begins before the save has answered
  await page.waitForTimeout(150);
  await page.keyboard.up("Space"); // let go early: not a solve
  await expect.poll(async () => (await allSolves(page)).length).toBe(before.length + 1);
  const ids = new Set(before.map((s) => s.id));
  const s = (await allSolves(page)).find((x) => !ids.has(x.id));
  const clips = await settledClips(page, s.id);
  expect(clips.find((c) => c.camera_id === cam.id).status).toBe("ok");
  expect(errors).toEqual([]);
});
