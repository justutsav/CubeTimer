import { expect } from "@playwright/test";
import path from "node:path";
import { serverTest } from "./helpers.mjs";

const test = serverTest();
const SHOTS = process.env.CUBETIMER_SHOTS; // set it to a folder to also save screenshots of edit mode
const PHONE = { id: "p-0123abcd", kind: "phone", name: "Side phone" }; // registered, never connected

async function open(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  await expect(page.locator('#canvas .box[data-id="timer"]')).toBeVisible();
  return errors;
}
const rect = (loc) => loc.boundingBox().then((r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }));
const saved = (page) => page.waitForResponse((r) => r.request().method() === "PATCH" && /\/api\/layouts\/\d+$/.test(r.url()));

async function drag(page, loc, dx, dy) {
  const r = await loc.boundingBox();
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

test("no camera yet: the stage says so and offers Add camera", async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator("#canvas .canvas-hint")).toContainText("No camera on the canvas yet");
  await expect(page.locator("#canvas .canvas-hint button")).toHaveText("Add camera");
  await expect(page.locator("#addcam-btn")).toBeVisible();
  await page.click("#edit-btn");
  await expect(page.locator("#canvas .canvas-hint")).toBeHidden();
  expect(errors).toEqual([]);
});

test("edit mode: timer column hidden, elements panel lists every camera and box", async ({ page, srv }) => {
  const r = await fetch(`${srv.baseURL}/api/cams`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(PHONE) });
  expect(r.ok).toBe(true);
  const errors = await open(page);
  await expect(page.locator("#side-time")).toBeVisible();
  await page.click("#edit-btn");
  await expect(page.locator("#side-normal")).toBeHidden();
  await expect(page.locator("#side-time")).toBeHidden();
  await expect(page.locator("#elements-panel")).toBeVisible();
  const rows = page.locator("#el-list > li");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Side phone");
  await expect(rows.nth(0)).toContainText("not connected");
  await expect(page.locator("#el-list")).toContainText("Averages");
  // a camera that is not connected still has its box while editing, as a placeholder
  await expect(page.locator(`#canvas .box[data-id="cam:${PHONE.id}"] .cam-msg`)).toContainText("Side phone");
  await expect(page.locator(`#canvas .box[data-id="cam:${PHONE.id}"] .cam-msg`)).toContainText("not connected");
  await expect(page.locator("#undo-btn")).toBeDisabled();
  await page.click("#edit-done");
  await expect(page.locator("#side-time")).toBeVisible();
  expect(errors).toEqual([]);
});

test("drag a box, Ctrl+Z puts it back, Ctrl+Y moves it again, the server keeps it", async ({ page }) => {
  const errors = await open(page);
  await page.click("#edit-btn");
  const box = page.locator('#canvas .box[data-id="timer"]');
  const before = await rect(box);
  await drag(page, box, 120, -40);
  const after = await rect(box);
  expect(after.x).toBeGreaterThan(before.x + 60);
  await expect(page.locator("#undo-btn")).toBeEnabled();

  await page.keyboard.press("Control+z");
  await expect.poll(() => rect(box)).toEqual(before);
  await expect(page.locator("#redo-btn")).toBeEnabled();
  await expect(page.locator("#el-redo")).toBeEnabled();

  const save = saved(page);
  await page.keyboard.press("Control+y");
  await expect.poll(() => rect(box)).toEqual(after);
  expect((await save).ok()).toBe(true);
  await expect(page.locator("#redo-btn")).toBeDisabled();

  await page.keyboard.press("Control+Shift+z"); // nothing left to redo: no change
  await expect.poll(() => rect(box)).toEqual(after);

  await page.reload();
  await expect(page.locator("#scramble")).not.toHaveText("…");
  await page.click("#edit-btn"); // same canvas size as before the reload
  await expect.poll(() => rect(page.locator('#canvas .box[data-id="timer"]'))).toEqual(after);
  expect(errors).toEqual([]);
});

test("hide a box from the panel, show it again, undo the show", async ({ page }) => {
  const errors = await open(page);
  await page.click("#edit-btn");
  const timerBox = page.locator('#canvas .box[data-id="timer"]');
  await page.getByRole("button", { name: "Hide Timer" }).click();
  await expect(timerBox).toHaveCount(0);
  await expect(page.locator('#el-list li[data-id="timer"]')).toContainText("Hidden");
  await page.getByRole("button", { name: "Show Timer" }).click();
  await expect(timerBox).toBeVisible();
  await page.click("#el-undo");
  await expect(timerBox).toHaveCount(0);
  await page.click("#el-redo");
  await expect(timerBox).toBeVisible();
  expect(errors).toEqual([]);
});

test("a locked layout cannot be undone", async ({ page }) => {
  const errors = await open(page);
  await page.click("#edit-btn");
  const box = page.locator('#canvas .box[data-id="timer"]');
  await drag(page, box, -60, -40);
  await expect(page.locator("#undo-btn")).toBeEnabled();
  const pos = () => box.evaluate((el) => `${el.style.left} ${el.style.top}`); // canvas units: leaving edit mode resizes the canvas
  const moved = await pos();
  await page.click("#el-lock");
  await expect(page.locator("body")).not.toHaveClass(/editing/); // locking ends edit mode
  await expect(page.locator("#lock-btn")).toBeVisible(); // Unlock stays reachable
  await expect(page.locator("#lock-btn")).toHaveText("Unlock");
  await expect(page.locator("#undo-btn")).toBeDisabled();
  await expect(page.locator("#edit-btn")).toBeDisabled();
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(400);
  expect(await pos()).toEqual(moved);

  await page.click("#lock-btn");
  await expect(page.locator("#edit-btn")).toBeEnabled();
  await expect(page.locator("#lock-btn")).toBeHidden();
  expect(errors).toEqual([]);
});

for (const theme of ["light", "dark"]) {
  test(`screenshot: edit mode, ${theme}`, async ({ page }) => {
    test.skip(!SHOTS, "set CUBETIMER_SHOTS to a folder");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await open(page);
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.click("#edit-btn");
    await page.screenshot({ path: path.join(SHOTS, `layout-edit-${theme}.png`) });
  });
}
