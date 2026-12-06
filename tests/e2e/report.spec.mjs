import { expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serverTest } from "./helpers.mjs";

const test = serverTest();
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const SHOTS = process.env.CUBETIMER_SHOTS; // set it to a folder to also save screenshots of the menu and dialogs

async function open(page) {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  await expect(page.locator("#help-btn svg")).toHaveCount(1); // the page has booted
  return errors;
}
const menu = (page) => page.locator("#help-menu");
// feature modules (help.js) start after the boot: a click before that does nothing, so click again until the menu shows
const openMenu = (page) => expect(async () => {
  await page.locator("#help-btn").click();
  await expect(menu(page)).toBeVisible({ timeout: 500 });
}).toPass();
const openReport = async (page) => {
  await openMenu(page);
  await page.locator("#help-report").click();
  await expect(page.locator("#report-dialog")).toBeVisible();
  await expect(page.locator("#report-text")).toContainText("### App");
};

test("help menu opens and closes with click, Esc and outside click", async ({ page }) => {
  const errors = await open(page);
  const btn = page.locator("#help-btn");
  await expect(menu(page)).toBeHidden();
  await openMenu(page);
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#help-guide")).toBeFocused();
  await btn.click();
  await expect(menu(page)).toBeHidden();
  await expect(btn).toHaveAttribute("aria-expanded", "false");

  await btn.click();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#help-tour")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("#help-about")).toBeFocused(); // wraps round
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(btn).toBeFocused();
  await expect(btn).toHaveAttribute("aria-expanded", "false");

  await btn.click();
  await page.mouse.click(300, 400);
  await expect(menu(page)).toBeHidden();
  await expect(btn).toHaveAttribute("aria-expanded", "false");

  await btn.click();
  await page.locator("#help-guide").click();
  await expect(page.locator("#tab-guide")).toBeVisible();
  await expect(menu(page)).toBeHidden();
  expect(errors).toEqual([]);
});

test("report dialog shows version and camera mode, and no private paths", async ({ page, srv }) => {
  const errors = await open(page);
  const app = await (await fetch(`${srv.baseURL}/api/app`)).json();
  await openReport(page);
  const text = await page.locator("#report-text").innerText();
  expect(text).toContain(`Version: ${app.version}`);
  expect(text).toContain("Camera mode: browser");
  expect(text).toMatch(/Browser: Chrome \d+/);
  expect(text).not.toContain(os.homedir());
  expect(text).not.toContain(srv.dataDir);
  await expect(page.locator("#report-dialog")).toContainText("never holds your name");
  // the timer does not start behind the dialog
  await page.locator("#report-text").focus();
  await page.keyboard.down("Space");
  await page.waitForTimeout(500);
  await page.keyboard.up("Space");
  await page.waitForTimeout(300);
  await expect(page.locator("body")).not.toHaveClass(/running/);
  await expect(page.locator("#side-time")).toHaveText("0.00");
  await page.keyboard.press("Escape");
  await expect(page.locator("#report-dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("typing a description puts it in the report text; the counter shows near the limit", async ({ page }) => {
  await open(page);
  await openReport(page);
  const desc = page.locator("#report-desc");
  await expect(page.locator("#report-count")).toHaveText("");
  await desc.fill("The second camera froze mid-solve");
  await expect(page.locator("#report-text")).toContainText("The second camera froze mid-solve");
  await desc.fill("x".repeat(3600));
  await expect(page.locator("#report-count")).toHaveText("3600 of 4000 characters");
  await desc.fill("y".repeat(4100));
  expect(await desc.inputValue()).toHaveLength(4000);
});

test("Copy report puts the text on the clipboard", async ({ page }) => {
  await open(page);
  await openReport(page);
  await page.locator("#report-desc").fill("Copy me please");
  await page.locator("#report-copy").click(); // right after typing: it waits for the fresh text
  await expect(page.locator("#report-msg")).toHaveText("Copied");
  const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"); // Windows hands the text back with CRLF line ends
  expect(clip).toBe(await page.locator("#report-text").innerText());
  expect(clip).toContain("Copy me please");
});

test("Open GitHub issue sends one pre-filled issue link to the server's browser", async ({ page, srv }) => {
  await open(page);
  await openReport(page);
  await page.locator("#report-desc").fill("It broke");
  await page.locator("#report-open").click();
  await expect(page.locator("#report-msg")).toHaveText("Opened in your browser. Press Submit there to send it.");
  const lines = fs.readFileSync(path.join(srv.dataDir, "opened.txt"), "utf8").trim().split("\n");
  expect(lines).toHaveLength(1);
  expect(lines[0].startsWith("https://github.com/justutsav/CubeTimer/issues/new")).toBe(true);
  expect(decodeURIComponent(lines[0].replace(/\+/g, " "))).toContain("It broke");
});

test("About shows the version from /api/app", async ({ page, srv }) => {
  await open(page);
  const app = await (await fetch(`${srv.baseURL}/api/app`)).json();
  await openMenu(page);
  await page.locator("#help-about").click();
  const dlg = page.locator("#about-dialog");
  await expect(dlg).toContainText("Cube Timer");
  await expect(dlg).toContainText(`Version ${app.version}`);
  await expect(dlg).toContainText("Camera mode: browser");
  await expect(dlg).toContainText("MIT licence");
  await expect(dlg).toContainText("never leaves this computer");
  const link = dlg.locator("a");
  await expect(link).toHaveAttribute("href", `https://github.com/${app.repo}`);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener");
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
});

test("screenshots of the menu, the report dialog and About in both themes", async ({ page }) => {
  test.skip(!SHOTS, "set CUBETIMER_SHOTS to a folder");
  fs.mkdirSync(SHOTS, { recursive: true });
  await open(page);
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), scheme);
    await openMenu(page);
    await page.screenshot({ path: path.join(SHOTS, `menu-${scheme}.png`) });
    await page.locator("#help-report").click();
    await expect(page.locator("#report-text")).toContainText("### App");
    await page.locator("#report-desc").fill("The timer box did not show up after I added a second camera.");
    await expect(page.locator("#report-text")).toContainText("second camera");
    await page.screenshot({ path: path.join(SHOTS, `report-${scheme}.png`) });
    await page.keyboard.press("Escape");
    await openMenu(page);
    await page.locator("#help-about").click();
    await expect(page.locator("#about-dialog")).toContainText("Version");
    await page.screenshot({ path: path.join(SHOTS, `about-${scheme}.png`) });
    await page.keyboard.press("Escape");
  }
});
