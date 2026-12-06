// First run (web/js/guide/onboarding.js) and the tour (web/js/guide/coach.js).
// Screenshots go to $SHOT_DIR when it is set (light and dark of each step), else nowhere.
import { expect } from "@playwright/test";
import path from "node:path";
import { serverTest } from "./helpers.mjs";

const SHOT_DIR = process.env.SHOT_DIR;
async function shots(page, name) {
  if (!SHOT_DIR) return;
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme }); // the page starts on data-theme="system"
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SHOT_DIR, `onb-${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const json = async (page, url) => (await page.request.get(url)).json();
const notRunning = async (page) => expect(page.locator("body")).not.toHaveClass(/\brunning\b/);
async function holdSpace(page, ms = 450) {
  await page.keyboard.down("Space");
  await page.waitForTimeout(ms);
  await page.keyboard.up("Space");
}

const fresh = serverTest({ onboarded: false }); // a brand-new user
const veteran = serverTest({ onboarded: false }); // its own server: gets one solve through the API first

fresh.describe("brand-new user", () => {
  const test = fresh;

  test("first run, practice, tour, then never again", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    const dlg = page.locator("#onboarding-root dialog.onb");
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('[aria-current="step"]')).toHaveText("Your name");

    // Space in the flow never reaches the real timer (focus is in the name field: it types a space)
    await holdSpace(page);
    await notRunning(page);
    await dlg.locator("#onb-name").fill("Sam");
    await shots(page, "1-name");
    await dlg.getByRole("button", { name: "Next" }).click();
    await expect(dlg.locator('[aria-current="step"]')).toHaveText("Camera");
    const { profiles } = await json(page, "/api/profiles");
    expect(profiles.find((p) => p.id === 1).name).toBe("Sam");
    await expect(page.locator("#profile option:checked")).toHaveText("Sam");

    await shots(page, "2-camera");
    await dlg.getByRole("button", { name: "Skip for now" }).click();
    await expect(dlg.locator('[aria-current="step"]')).toHaveText("Try the timer");

    // practice: hold until green, let go, any key stops; a time shows and nothing is saved
    await holdSpace(page);
    await page.waitForTimeout(500);
    await notRunning(page);
    await page.keyboard.press("a");
    await expect(dlg.locator("#onb-time")).toHaveText(/^(?!0\.00$)\d+\.\d\d$/);
    await expect(dlg.locator("#onb-tries")).toContainText("Your tries:");
    // released too early: no start
    await holdSpace(page, 100);
    await expect(dlg.locator("#onb-pstate")).toHaveText("Hold Space to go again, or press Next.");
    await notRunning(page);
    await shots(page, "3-practice");
    expect((await json(page, "/api/solves?session=all&profile=1")).solves).toEqual([]);

    await dlg.getByRole("button", { name: "Next" }).click();
    await expect(dlg.locator('[aria-current="step"]')).toHaveText("Tour");
    await expect(dlg.locator("#onb-sum-name")).toHaveText("Sam");
    await shots(page, "4-done");
    await dlg.getByRole("button", { name: "Start the tour" }).click();
    await expect(dlg).toHaveCount(0);

    // the tour: six stops with Next, Space does nothing to the timer
    const coach = page.locator("#coach-root .coach");
    await expect(coach).toBeVisible();
    await expect(coach).toHaveAttribute("data-blocks-timer", "");
    const count = coach.locator(".coach__count");
    await expect(count).toHaveText("Step 1 of 6");
    await expect(coach.locator(".coach__pop")).toBeFocused();
    await shots(page, "tour-1");
    await holdSpace(page);
    await page.keyboard.press("Space");
    await notRunning(page);
    await expect(count).toHaveText("Step 1 of 6");
    const titles = [];
    for (let n = 1; n <= 6; n++) {
      await expect(count).toHaveText(`Step ${n} of 6`);
      titles.push(await coach.locator("h3").textContent());
      // the popover stays inside the window
      const box = await coach.locator(".coach__pop").boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(1280);
      expect(box.y + box.height).toBeLessThanOrEqual(800);
      if (n === 3) await shots(page, "tour-3");
      await coach.getByRole("button", { name: n === 6 ? "Done" : "Next" }).click();
    }
    expect(titles).toEqual(["Your scramble", "The timer", "Cameras", "The picture", "Your solves", "Help"]);
    await expect(coach).toHaveCount(0);
    const prefs = await json(page, "/api/prefs");
    expect(prefs).toMatchObject({ onboarded: true, tour_done: true });
    expect((await json(page, "/api/solves?session=all&profile=1")).solves).toEqual([]);

    // after a reload neither appears
    const checked = page.waitForResponse((r) => r.url().includes("/api/prefs") && r.request().method() === "GET");
    await page.reload();
    await checked;
    await expect(page.locator("#scramble")).not.toHaveText("…");
    await page.waitForTimeout(500);
    await expect(page.locator("#onboarding-root dialog")).toHaveCount(0);
    await expect(page.locator(".coach")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("tour keys: arrows move, Esc closes, focus returns", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#scramble")).not.toHaveText("…");
    await page.locator("#edit-btn").focus();
    await page.evaluate(() => import("/web/js/guide/coach.js").then((m) => m.startTour()));
    const count = page.locator(".coach .coach__count");
    await expect(count).toHaveText("Step 1 of 6");
    await expect(page.locator('.coach [data-act="back"]')).toBeHidden();
    await page.keyboard.press("ArrowRight");
    await expect(count).toHaveText("Step 2 of 6");
    await page.keyboard.press("Enter");
    await expect(count).toHaveText("Step 3 of 6");
    await page.keyboard.press("ArrowLeft");
    await expect(count).toHaveText("Step 2 of 6");
    await page.setViewportSize({ width: 700, height: 560 }); // the popover follows and stays inside the window
    await page.waitForTimeout(100);
    const box = await page.locator(".coach__pop").boundingBox();
    expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= 700 && box.y + box.height <= 560).toBe(true);
    await page.keyboard.press("Tab");
    await expect(page.locator(".coach__pop button:focus")).toHaveCount(1); // focus stays inside the popover
    await page.keyboard.press("Escape");
    await expect(page.locator(".coach")).toHaveCount(0);
    await expect(page.locator("#edit-btn")).toBeFocused();
  });

  test("a missing stop is skipped", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#scramble")).not.toHaveText("…");
    await page.evaluate(() => { document.querySelector('[data-tour="cameras"]').hidden = true; });
    await page.evaluate(() => import("/web/js/guide/coach.js").then((m) => m.startTour()));
    await expect(page.locator(".coach .coach__count")).toHaveText("Step 1 of 5");
    await page.keyboard.press("Escape");
  });
});

veteran.describe("someone who already has solves", () => {
  const test = veteran;

  test("no first-run flow and no tour", async ({ page, srv }) => {
    const now = Date.now();
    const r = await page.request.post(`${srv.baseURL}/api/solves`, {
      data: { profile_id: 1, time_ms: 12345, penalty: "", scramble: "R U R' U'", started_at: now - 12345, stopped_at: now, recorded: [] },
    });
    expect(r.ok()).toBe(true);
    const checked = page.waitForResponse((res) => res.url().includes("/api/solves?session=all"));
    await page.goto("/");
    await checked;
    await page.waitForTimeout(500);
    await expect(page.locator("#onboarding-root dialog")).toHaveCount(0);
    await expect(page.locator(".coach")).toHaveCount(0);
    expect((await (await page.request.get("/api/prefs")).json()).onboarded).not.toBe(true);
  });
});
