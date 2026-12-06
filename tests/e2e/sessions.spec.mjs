import { expect } from "@playwright/test";
import { serverTest } from "./helpers.mjs";

const test = serverTest();
test.describe.configure({ mode: "serial" }); // one database for the whole file: each test builds on the one before

const sessions = async (page) => (await (await page.request.get("/api/sessions")).json()).sessions;

async function open(page) {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await expect(page.locator("#scramble")).not.toHaveText("…");
  return errors;
}

const total = async (page) => (await sessions(page)).reduce((n, s) => n + s.solve_count, 0);

async function solve(page) {
  const before = await total(page);
  await page.keyboard.down("Space");
  await page.waitForTimeout(400);
  await page.keyboard.up("Space");
  await page.waitForTimeout(300);
  await page.keyboard.press("Space");
  await expect.poll(() => total(page)).toBe(before + 1);
}

test("fresh database: no session until the first solve, then exactly one", async ({ page }) => {
  const errors = await open(page);
  expect(await sessions(page)).toEqual([]);
  await expect(page.locator("#side-time")).toHaveText("0.00");
  await page.click('nav button[data-tab="solves"]');
  await expect(page.locator("#solves-empty")).toBeVisible();
  await expect(page.locator("#solves-scope option")).toHaveText(["This session", "All sessions"]);
  await page.click('nav button[data-tab="timer"]');
  await solve(page);
  const list = await sessions(page);
  expect(list).toHaveLength(1);
  expect(list[0].solve_count).toBe(1);
  expect(errors).toEqual([]);
});

test("reload keeps the same session", async ({ page }) => {
  const errors = await open(page);
  const [first] = await sessions(page);
  await expect(page.locator("#side-time")).not.toHaveText("0.00"); // this run's last solve is shown again
  await solve(page);
  const list = await sessions(page);
  expect(list).toHaveLength(1);
  expect(list[0].id).toBe(first.id);
  expect(list[0].solve_count).toBe(2);
  expect(errors).toEqual([]);
});

test("a second profile gets its own session at its first solve", async ({ page }) => {
  const errors = await open(page);
  await page.click("#new-profile");
  await page.fill("#new-profile-name", "Friend");
  await page.click("#new-profile-ok");
  await expect(page.locator("#profile option:checked")).toHaveText("Friend");
  await expect(page.locator("#side-time")).toHaveText("0.00"); // no solve yet for this profile
  expect(await sessions(page)).toHaveLength(1);
  await solve(page);
  const list = await sessions(page);
  expect(list).toHaveLength(2);
  expect(new Set(list.map((s) => s.profile_id)).size).toBe(2);
  expect(list.map((s) => s.solve_count).sort()).toEqual([1, 2]);
  await page.selectOption("#profile", { label: "Me" });
  await expect(page.locator("#side-stats")).toContainText("solves2");
  expect(errors).toEqual([]);
});

test("Solves scope switches between this session and all sessions", async ({ page }) => {
  // Earlier runs of the app are simulated with sessions made through the API: one with 3 solves, one empty.
  const post = async (path, body) => (await (await page.request.post(path, { data: body })).json());
  const old = (await post("/api/sessions", { name: "Last week", profile_id: 1 })).id;
  await post("/api/sessions", { name: "Never used", profile_id: 1 });
  for (let i = 0; i < 3; i++)
    await post("/api/solves", { session_id: old, time_ms: 9000 + i, penalty: "", scramble: "R U", started_at: 1000 + i, stopped_at: 10000 + i });
  const errors = await open(page);
  await page.click('nav button[data-tab="solves"]');
  const rows = page.locator("#solves-body tr");
  const scope = page.locator("#solves-scope");
  await expect(scope.locator("option")).toHaveText(["This session", "All sessions", "Last week (3 solves)"]); // the empty one is hidden
  await expect(scope).toHaveValue("current");
  await expect(rows).toHaveCount(2);
  await scope.selectOption("all");
  await expect(rows).toHaveCount(5);
  await scope.selectOption(String(old));
  await expect(rows).toHaveCount(3);
  await scope.selectOption("current");
  await expect(rows).toHaveCount(2);
  // Move to: non-empty sessions of every profile, and "This session" for the one of this run
  await page.locator("#solves-body [data-sel]").first().check();
  const moveTo = (await page.locator("#move-to option").allTextContents()).join("|");
  expect(moveTo).toContain("Me › This session");
  expect(moveTo).toContain("Me › Last week");
  expect(moveTo).toMatch(/Friend › \d/); // another profile's session keeps its own name
  expect(moveTo).not.toContain("Never used");
  // Stats scope uses the same list
  await expect(page.locator("#stats-scope option")).toHaveText(["This session", "All sessions", "Last week (3 solves)"]);
  expect(errors).toEqual([]);
});

test("timer keys are ignored while a dialog is open", async ({ page }) => {
  await open(page);
  const total = async () => (await sessions(page)).reduce((n, s) => n + s.solve_count, 0);
  const before = await total();
  await page.evaluate(() => {
    const d = document.createElement("dialog");
    d.innerHTML = "<p>test</p>";
    document.body.append(d);
    d.showModal();
  });
  await page.keyboard.down("Space");
  await page.waitForTimeout(500);
  await page.keyboard.up("Space");
  await page.waitForTimeout(300);
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  await expect(page.locator("body")).not.toHaveClass(/running/);
  expect(await total()).toBe(before);
});
