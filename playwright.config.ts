import { defineConfig, devices } from "@playwright/test";

/**
 * Focused desktop smoke plus mobile shell verification and the opt-in mobile benchmark
 * (`FV_BENCHMARK=1 npm ...` on nightly runs). Responsive CSS/tier behavior is covered on mobile
 * (`390×844`) and desktop (`1440×900` plus the `1100×900` rail check in `smoke-shell.spec.ts`).
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },

  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000",
    trace: "on-first-retry",
    locale: "en-GB",
    timezoneId: "Africa/Dar_es_Salaam",
  },

  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, // xl
      testIgnore: ["**/stock-mobile-benchmark.spec.ts"],
    },
    {
      name: "mobile",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 }, // xs — below the 640px `sm` breakpoint
        hasTouch: true,
        isMobile: true,
      },
      testMatch: ["**/smoke-shell.spec.ts", "**/stock-mobile-benchmark.spec.ts"],
    },
  ],

  webServer: {
    command: "npm run start",
    url: "http://127.0.0.1:3000",
    // Never reuse: a leftover server serves stale client chunks.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
