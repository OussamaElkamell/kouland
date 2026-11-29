import { defineConfig, devices } from "@playwright/test";
import { API_PORT, apiEnv, repoRoot, WEB_PORT, WEB_URL, webEnv } from "./env";

/**
 * End-to-end tests of the website and the CRM, in Chromium at desktop and phone sizes.
 *   pnpm e2e            build, start everything on a fresh database, run all tests
 *   pnpm e2e --ui       the same, in Playwright's window
 * The run takes a few minutes: the API and the website are built for production first.
 */
export default defineConfig({
  testDir: "./tests",
  outputDir: "./results",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: "./report", open: "never" }]],
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "en-US",
    timezoneId: "America/Chicago",
    // The Google Chrome installed on the computer: no browser download needed.
    channel: "chrome",
  },
  projects: [
    { name: "setup", testMatch: /setup\.ts/ },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, dependencies: ["setup"], testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, dependencies: ["setup"], testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    {
      // Rebuilds the test database from every migration, creates the first administrator, starts the API.
      command: "node e2e/prepare-db.mjs && node apps/api/dist/main.js",
      cwd: repoRoot,
      url: `http://localhost:${API_PORT}/api/health`,
      env: apiEnv,
      timeout: 180_000,
      // E2E_REUSE=1: use servers already running (faster while writing tests).
      reuseExistingServer: process.env.E2E_REUSE === "1",
      stdout: "pipe",
    },
    {
      command: `pnpm --filter @kouland/web exec next build && pnpm --filter @kouland/web exec next start --port ${WEB_PORT}`,
      cwd: repoRoot,
      url: `${WEB_URL}/en`,
      env: { ...process.env, ...webEnv } as Record<string, string>,
      timeout: 600_000,
      // E2E_REUSE=1: use servers already running (faster while writing tests).
      reuseExistingServer: process.env.E2E_REUSE === "1",
    },
  ],
});
