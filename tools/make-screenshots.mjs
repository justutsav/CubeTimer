// Regenerates every screenshot in docs/assets/ with Chrome's fake camera and invented data (profile "Sam").
// Run from the repository folder:  node tools/make-screenshots.mjs
// Needs what the browser tests need: Python 3.10+, Google Chrome, and `npm ci` once (Playwright).
// Each run starts its own throwaway servers (tests/e2e/helpers.mjs: temp data folder, browser cameras),
// so it never touches a real data folder. Requests to any other host are blocked and reported.
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../tests/e2e/helpers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs", "assets");
const VIEW = { width: 1440, height: 900 };
const MAX_BYTES = 400 * 1024;
const NAME = "Sam"; // invented profile name

// ---------- invented data, the same on every run
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const DAY = 86400000;

async function call(srv, method, url, body) {
  const r = await fetch(srv.baseURL + url, {
    method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${method} ${url} answered ${r.status}: ${await r.text()}`);
  return r.json();
}

/** Two past sessions and five solves in this run's session, times slowly getting faster. */
async function seedSolves(srv) {
  await call(srv, "PATCH", "/api/profiles/1", { name: NAME });
  const now = Date.now();
  const past = [["21 Nov 2026, 19:05", 14, 18.4], ["29 Nov 2026, 20:40", 16, 16.9]];
  for (const [i, [name, count, mean]] of past.entries()) {
    const { id } = await call(srv, "POST", "/api/sessions", { name, profile_id: 1 });
    let t = now - (past.length - i) * 5 * DAY;
    for (let n = 0; n < count; n++) {
      const ms = Math.round((mean + (rand() - 0.5) * 5) * 1000);
      t += 60000 + Math.round(rand() * 40000);
      const penalty = n === 6 && i === 0 ? "DNF" : n === 9 ? "+2" : "";
      await call(srv, "POST", "/api/solves", { session_id: id, time_ms: ms, penalty, scramble: "", started_at: t, stopped_at: t + ms });
    }
  }
  let t = now - 10 * 60000;
  for (const s of [15.82, 14.37, 16.05, 13.91, 14.66]) {
    const ms = Math.round(s * 1000);
    t += 90000;
    await call(srv, "POST", "/api/solves", { profile_id: 1, time_ms: ms, penalty: "", scramble: "", started_at: t, stopped_at: t + ms });
  }
}

// ---------- browser
const blocked = [];
async function newPage(browser, srv) {
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1, baseURL: srv.baseURL });
  // only the local app server: no pairing broker, no GitHub, nothing else
  const foreign = (url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost";
  await ctx.route(foreign, (route) => {
    blocked.push(route.request().url());
    return route.abort();
  });
  await ctx.routeWebSocket(foreign, (ws) => { // the pairing broker is reached over a WebSocket
    blocked.push(ws.url());
    ws.close();
  });
  // this computer's free disk space is nobody's business: a round invented figure
  await ctx.route("**/api/disk", (route) => route.fulfill({ json: { free_bytes: 120e9 } }));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.warn("page error:", String(e)));
  return page;
}

/** The page and every feature module have started (main.js loads them after its own boot). */
async function ready(page) {
  await page.waitForFunction(() => /\w/.test(document.querySelector("#scramble")?.textContent || "")); // a scramble arrived
  await page.locator("#scramble-show[aria-expanded]").waitFor({ state: "attached" });
  await page.locator("#guide-root.guide").waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);
}

async function liveCamera(page) {
  await page.waitForFunction(() => [...document.querySelectorAll("#canvas video")].some((v) => v.videoWidth > 0 && !v.paused));
}

async function shot(page, name, scheme = "light", clip) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.mouse.move(VIEW.width / 2, VIEW.height - 4); // off every button: no hover colours in the picture
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // repainted
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, clip, animations: "disabled", caret: "hide" });
  const size = fs.statSync(file).size;
  console.log(`${path.relative(ROOT, file)}  ${Math.round(size / 1024)} KB`);
  if (size > MAX_BYTES) throw new Error(`${name}.png is over 400 KB`);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    channel: "chrome", headless: true,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
  const servers = [];
  try {
    // ---- a regular user: solves, one camera
    const srv = await startServer();
    servers.push(srv);
    await seedSolves(srv);
    const page = await newPage(browser, srv);
    await page.goto("/");
    await ready(page);
    const cam = await page.evaluate(async () => (await import("/web/js/cams/index.js")).cams.ensureDefault());
    if (!cam.ok) throw new Error(`no fake camera: ${cam.error}`);
    await call(srv, "PATCH", `/api/cams/${cam.id}`, { name: "Webcam" }); // instead of the fake device's own label
    await liveCamera(page);
    await page.locator("#cam-panel .cam-card .dot.live").waitFor();
    await page.locator("#cam-panel .cam-card", { hasText: "Webcam" }).waitFor();

    await shot(page, "timer-light", "light");
    await shot(page, "timer-dark", "dark");

    await page.click("#edit-btn");
    await page.locator("body.editing #elements-panel").waitFor();
    await page.locator("#canvas .box").first().click(); // a selected box shows its handles
    await shot(page, "layout-edit");
    await shot(page, "layout-edit-dark", "dark");
    await page.click("#edit-btn"); // Done
    await page.locator("body:not(.editing)").waitFor({ state: "attached" });

    await page.click("#addcam-btn");
    const dlg = page.locator("#modal-root dialog[open]");
    await dlg.locator("#addcam-qr svg").waitFor();
    await dlg.locator(".addcam__dev [data-add]").first().filter({ hasText: "Added" }).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll(".addcam__dev video")].some((v) => v.videoWidth > 0));
    // the pairing code must never be published: the QR is blurred beyond reading (and the server is thrown away)
    await dlg.locator("#addcam-qr").evaluate((el) => (el.style.filter = "blur(9px)"));
    // the broker is blocked here, so the line would say "No internet"; show the app's own words for a normal start
    await dlg.locator("#addcam-status").evaluate((el) => (el.textContent = "Ready: waiting for a phone…"));
    await shot(page, "add-camera");
    await page.keyboard.press("Escape");
    await dlg.waitFor({ state: "detached" });

    await page.click('nav button[data-tab="stats"]');
    await page.locator("#tab-stats").waitFor();
    await page.selectOption("#stats-scope", "all"); // every session, not only this run's five solves
    await page.waitForFunction(() => document.querySelector("#tiles div:last-child b")?.textContent === "35"); // 14 + 16 + 5 seeded
    await shot(page, "stats");

    await page.goto("/#guide/notation");
    await ready(page);
    const lesson = page.locator("#guide-notation .guide-notation");
    await lesson.locator("button").first().waitFor();
    await page.locator("#guide-notation").scrollIntoViewIfNeeded();
    await shot(page, "notation");
    await shot(page, "notation-dark", "dark");
    await page.context().close();

    // ---- a brand-new user: the first-run welcome
    const fresh = await startServer({ onboarded: false });
    servers.push(fresh);
    const p2 = await newPage(browser, fresh);
    await p2.goto("/");
    const onb = p2.locator("#onboarding-root dialog.onb");
    await onb.waitFor();
    await onb.locator("#onb-name").fill(NAME);
    await shot(p2, "welcome");
    await p2.context().close();
  } finally {
    await browser.close();
    for (const s of servers) await s.stop();
  }
  // hosts only: a full URL could hold a (throwaway) pairing code
  if (blocked.length) console.log(`blocked ${blocked.length} request(s) to: ${[...new Set(blocked.map((u) => new URL(u).host))].join(", ")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
