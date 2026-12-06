import { expect } from "@playwright/test";
import { serverTest } from "./helpers.mjs";

const test = serverTest();
const SECTIONS = ["Start here", "Connect a camera", "Layouts", "Notation", "Recordings and stats", "Problems"];

function watchErrors(page) {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

test("the Guide tab shows all six sections and their animations, with no console errors", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await page.locator('nav button[data-tab="guide"]').click();
  await expect(page.locator("#tab-guide")).toBeVisible();
  await expect(page.locator(".guide-sec > h2")).toHaveText(SECTIONS);
  await expect(page.locator(".guide-nav a")).toHaveText(SECTIONS);
  expect(await page.locator("#guide-root .anim").count()).toBe(5);
  // the first animation plays while it is on screen
  await expect(page.locator("#guide-start .anim")).toHaveAttribute("data-state", "playing");
  // clicking a section in the list updates the address
  await page.locator('.guide-nav a[data-sec="layouts"]').click();
  await expect(page).toHaveURL(/#guide\/layouts$/);
  expect(errors).toEqual([]);
});

test("#guide/connect opens straight on that section", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/#guide/connect");
  await expect(page.locator("#tab-guide")).toBeVisible();
  await expect(page.locator("#tab-timer")).toBeHidden();
  await expect(page.locator("#guide-connect")).toBeInViewport();
  await expect(page.locator('.guide-nav a[data-sec="connect"]')).toHaveAttribute("aria-current", "");
  // leaving the guide clears the link, so a reload opens the timer again
  await page.locator('nav button[data-tab="timer"]').click();
  await expect(page).not.toHaveURL(/#guide/);
  expect(errors).toEqual([]);
});

test("USB steps come first when the cameras are native, QR first otherwise", async ({ page }) => {
  const parts = () => page.locator(".guide-connect > .guide-part").evaluateAll((els) => els.map((e) => e.dataset.part));
  await page.goto("/#guide/connect");
  await expect.poll(parts).toEqual(["computer", "qr", "usb"]);
  await page.route("**/api/cams", (r) => r.fulfill({ json: { mode: "native", cams: [], sleeping: false } }));
  await page.reload();
  await expect.poll(parts).toEqual(["usb", "computer", "qr"]);
});

test("Report a problem clicks the help menu's report item", async ({ page }) => {
  await page.goto("/#guide/problems");
  await page.evaluate(() => {
    window.__reportClicks = 0;
    document.getElementById("help-report").addEventListener("click", () => window.__reportClicks++);
  });
  await page.locator("#guide-problems [data-report]").click();
  expect(await page.evaluate(() => window.__reportClicks)).toBe(1);
});

test("reduced motion shows still frames and plays nothing", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors = watchErrors(page);
  await page.goto("/#guide/start");
  const fig = page.locator("#guide-start .anim");
  await expect(fig.locator(".anim__static")).toBeVisible();
  await expect(fig.locator(".anim__live")).toBeHidden();
  await expect(fig).toHaveAttribute("data-state", "paused");
  await expect(fig.locator(".anim__static li")).toHaveCount(6);
  expect(errors).toEqual([]);
});
