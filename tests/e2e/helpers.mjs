// Shared by every browser test: one fresh server per spec file, with its own temp data folder and an
// OS-chosen port, so spec files never collide and never touch real data.
import { expect, test as base } from "@playwright/test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PYTHON = process.env.CUBETIMER_PYTHON || (process.platform === "win32" ? "python" : "python3");

/** Holds Space until the timer is armed, then lets go: the timer runs. The page arms after 300 ms, but on a busy
 * test machine the key can arrive late, so a fixed wait sometimes let go too early and no solve began. */
export async function startTimer(page) {
  await page.keyboard.down("Space");
  await expect(page.locator("#side-time")).toHaveClass(/\barmed\b/);
  await page.keyboard.up("Space");
}

/** Starts tests/e2e/serve.py. `onboarded: false` leaves the first-run flow on (a brand-new user). */
export async function startServer({ onboarded = true } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cubetimer-e2e-"));
  const child = spawn(PYTHON, [path.join(ROOT, "tests", "e2e", "serve.py")], {
    cwd: ROOT,
    env: { ...process.env, CUBETIMER_E2E_DATA: dataDir, CUBETIMER_PORT: "0", PYTHONUNBUFFERED: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const port = await new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error("e2e server did not start within 20 s")), 20000);
    child.stdout.on("data", (d) => {
      out += d;
      const m = out.match(/^PORT (\d+)\s*$/m);
      if (!m) return;
      clearTimeout(timer);
      child.stdout.removeAllListeners("data");
      child.stdout.resume(); // keep draining so the server never blocks on a full pipe
      resolve(Number(m[1]));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`e2e server exited (${code}) before it was ready`));
    });
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode === null) {
      const gone = new Promise((r) => child.once("exit", r));
      child.kill();
      await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  if (onboarded) {
    const r = await fetch(`${baseURL}/api/prefs`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ onboarded: true, tour_done: true }),
    });
    if (!r.ok) {
      await stop();
      throw new Error(`PATCH /api/prefs answered ${r.status}`);
    }
  }
  return { baseURL, port, dataDir, stop };
}

/**
 * For a spec file: `const test = serverTest();` then use `test(...)` as usual.
 * `page.goto("/")` goes to this file's own server; the `srv` fixture gives { baseURL, port, dataDir }.
 * Every call makes its own worker fixture, so each spec file gets a fresh server and database.
 */
export function serverTest(options) {
  return base.extend({
    srv: [
      async ({}, use) => {
        const srv = await startServer(options);
        await use(srv);
        await srv.stop();
      },
      { scope: "worker" },
    ],
    baseURL: async ({ srv }, use) => {
      await use(srv.baseURL);
    },
  });
}
