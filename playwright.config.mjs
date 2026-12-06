import { defineConfig } from "@playwright/test";

// Each spec file starts its own server (tests/e2e/helpers.mjs), so there is no shared web server here.
const CI = !!process.env.CI;
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "*.spec.mjs",
  workers: 1,
  // a hosted runner is slow and shared: give it more time, and one that passes on a retry is listed as flaky, not hidden
  retries: CI ? 2 : 0,
  expect: { timeout: CI ? 15000 : 5000 },
  reporter: "list",
  use: {
    channel: "chrome", // the installed Google Chrome; no browser download
    launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  },
});
