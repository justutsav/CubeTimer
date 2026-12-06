import { expect } from "@playwright/test";
import { serverTest } from "./helpers.mjs";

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

test("solve a cube: row appears, time shows 0.6x, key 2 toggles +2", async ({ page }) => {
  const errors = await open(page);
  const rows = page.locator("#solves-body tr");
  const before = await rows.count();
  await page.keyboard.down("Space");
  await page.waitForTimeout(400);
  await page.keyboard.up("Space");
  await page.waitForTimeout(600);
  await page.keyboard.press("Space");
  await expect(rows).toHaveCount(before + 1);
  await expect(page.locator("#side-time")).toHaveText(/^0\.6\d$/);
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
