import { expect } from "@playwright/test";
import { serverTest, startTimer } from "./helpers.mjs";

const test = serverTest();

async function open(page) {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  return errors;
}

test("page loads with no console errors", async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator("#side-time")).toHaveText("0.00");
  expect(errors).toEqual([]);
});

test("solve a cube: row appears, time shows about 0.6, key 2 toggles +2", async ({ page }) => {
  const errors = await open(page);
  const rows = page.locator("#solves-body tr");
  const before = await rows.count();
  await startTimer(page);
  await page.waitForTimeout(600);
  await page.keyboard.press("Space");
  await expect(rows).toHaveCount(before + 1);
  await expect(page.locator("#side-time")).toHaveText(/^\d\.\d\d$/);
  const shown = Number(await page.locator("#side-time").textContent()); // 0.6 s were waited; a busy test machine delivers the keys late
  expect(shown).toBeGreaterThanOrEqual(0.6);
  expect(shown).toBeLessThan(3);
  await page.keyboard.press("2");
  await expect(page.locator("#side-time")).toHaveText(/^\d+\.\d\d\+$/);
  await page.keyboard.press("2");
  await expect(page.locator("#side-time")).toHaveText(/^\d+\.\d\d$/);
  expect(errors).toEqual([]);
});

test("tabs switch", async ({ page }) => {
  const errors = await open(page);
  for (const name of ["solves", "recordings", "stats", "timer"]) {
    await page.click(`nav button[data-tab="${name}"]`);
    await expect(page.locator(`#tab-${name}`)).toBeVisible();
    await expect(page.locator(`nav button[data-tab="${name}"]`)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("main > section:visible")).toHaveCount(1);
  }
  expect(errors).toEqual([]);
});
