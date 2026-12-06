// The 3D cube, notation lesson and scramble player, on their own dev page (web/dev/cube.html),
// plus one check on the real page once it has the "Show me" button.
import { expect } from "@playwright/test";
import { serverTest } from "./helpers.mjs";

const test = serverTest();
const DEV = "/web/dev/cube.html";
const LESSON = "#notation-root .cube3d";
const PLAYER = "#scramble-player-root .cube3d";

async function open(page, url = DEV) {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  return errors;
}
const alg = (page, text) => page.evaluate(async (t) => {
  const { SOLVED, applyAlg } = await import("/web/js/cube/state.js");
  return applyAlg(SOLVED, t);
}, text);
// the colour each sticker shows, in facelet order, must be the logical state
const drawn = (page, sel) => page.locator(`${sel} .sticker`).evaluateAll((els) =>
  els.sort((a, b) => a.dataset.i - b.dataset.i).map((e) => e.dataset.f).join(""));

test("notation: R then R' leaves the cube solved", async ({ page }) => {
  const errors = await open(page);
  const solved = await alg(page, "");
  await expect(page.locator(LESSON)).toHaveAttribute("data-state", solved);
  await page.click('[data-move="R"]');
  await expect(page.locator(LESSON)).toHaveAttribute("data-state", await alg(page, "R"), { timeout: 5000 });
  await page.click(`[data-move="R'"]`);
  await expect(page.locator(LESSON)).toHaveAttribute("data-state", solved, { timeout: 5000 });
  expect(await drawn(page, LESSON)).toBe(solved);
  // a face you cannot see from home: the view swings, turns, swings back; the result is still right
  await page.click('[data-move="L"]');
  await expect(page.locator(LESSON)).toHaveAttribute("data-state", await alg(page, "L"), { timeout: 5000 });
  expect(await drawn(page, LESSON)).toBe(await alg(page, "L"));
  await expect(page.locator(`${LESSON} .cube3d__view`)).toHaveAttribute("style", /rotateX\(-28deg\) rotateY\(-38deg\)/);
  expect(errors).toEqual([]);
});

test("the rotation maths in view.js is the browser's own rotateX/Y/Z", async ({ page }) => {
  await open(page);
  const worst = await page.evaluate(async () => {
    const { rotateCss } = await import("/web/js/cube/view.js");
    let worst = 0;
    for (const axis of "XYZ") for (const deg of [-90, -38, 28, 90, 180]) {
      const m = new DOMMatrix(`rotate${axis}(${deg}deg)`);
      const p = m.transformPoint(new DOMPoint(0.3, -0.7, 1.1));
      const q = rotateCss(axis, deg, [0.3, -0.7, 1.1]);
      worst = Math.max(worst, Math.abs(p.x - q[0]), Math.abs(p.y - q[1]), Math.abs(p.z - q[2]));
    }
    return worst;
  });
  expect(worst).toBeLessThan(1e-9);
});

async function playToEnd(page) {
  const scramble = (await page.locator("#scramble").textContent()).trim();
  const n = scramble.split(/\s+/).length;
  await page.click("#scramble-show");
  await expect(page.locator(".cube-player")).toBeVisible();
  await page.selectOption("[data-speed]", { label: "Fast" });
  await expect(page.locator(".cube-player")).toHaveAttribute("data-step", String(n), { timeout: 30000 });
  await expect(page.locator(PLAYER)).toHaveAttribute("data-state", await alg(page, scramble), { timeout: 5000 });
  await expect(page.locator("[data-play]")).toHaveText(/Play again/);
  return scramble;
}

test("scramble player ends on the scrambled state, and one step back undoes the last move", async ({ page }) => {
  const errors = await open(page);
  const scramble = await playToEnd(page);
  await expect(page.locator(".cube-player__moves .is-current")).toHaveText(scramble.split(" ").at(-1));
  await page.click("[data-prev]");
  const back = scramble.split(" ").slice(0, -1).join(" ");
  await expect(page.locator(PLAYER)).toHaveAttribute("data-state", await alg(page, back), { timeout: 5000 });
  expect(await drawn(page, PLAYER)).toBe(await alg(page, back));
  await page.click("[data-next]");
  await expect(page.locator(PLAYER)).toHaveAttribute("data-state", await alg(page, scramble), { timeout: 5000 });
  expect(errors).toEqual([]);
});

test("reduced motion: no animation, same end state", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors = await open(page);
  await playToEnd(page);
  await page.click('[data-move="B"]');
  await expect(page.locator(LESSON)).toHaveAttribute("data-state", await alg(page, "B"));
  await expect(page.locator(`${LESSON} .cube-arrow.is-on`)).toHaveCount(1); // the arrow still shows the way
  // no scripted turn or swing ran (CSS transitions are cut to 0.01ms by base.css and are not ours)
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.constructor === Animation).length)).toBe(0);
  expect(errors).toEqual([]);
});

test("the panel closes when the scramble changes and when the timer starts", async ({ page }) => {
  const errors = await open(page);
  await page.click("#scramble-show");
  await expect(page.locator(".cube-player")).toBeVisible();
  await expect(page.locator("#scramble-show")).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => (document.getElementById("scramble").textContent = "U R2 F"));
  await expect(page.locator(".cube-player")).toHaveCount(0);
  await expect(page.locator("#scramble-show")).toHaveAttribute("aria-expanded", "false");
  await page.click("#scramble-show");
  await expect(page.locator(".cube-player")).toBeVisible();
  await page.evaluate(() => document.body.classList.add("running"));
  await expect(page.locator(".cube-player")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("real page: Show me opens the player", async ({ page }) => {
  await open(page, "/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  test.skip((await page.locator("#scramble-show").count()) === 0, "the real page has no #scramble-show yet");
  await expect(page.locator("#scramble-show")).toHaveAttribute("aria-expanded", "false"); // main.js has run our init()
  await page.click("#scramble-show");
  await expect(page.locator("#scramble-player-root .cube-player")).toBeVisible();
  await expect(page.locator(PLAYER)).toHaveAttribute("data-state", /^[URFDLB]{54}$/);
  // it must stay open while it plays: nothing else on the page (guide animations, camera updates) may close it
  const solved = "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
  await expect(page.locator(PLAYER)).not.toHaveAttribute("data-state", solved);
  await page.waitForTimeout(1500);
  await expect(page.locator("#scramble-player-root .cube-player")).toBeVisible();
  await expect(page.locator("#scramble-show")).toHaveAttribute("aria-expanded", "true");
  // console errors on the real page are the smoke test's job: other features are still being built
});
