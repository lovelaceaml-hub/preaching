import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "lv-zion-member-home.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3218",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "phone-chromium",
      use: { ...devices["Pixel 5"], deviceScaleFactor: 1, viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: "node scripts/start-lv-zion-member-e2e.mjs",
    url: "http://127.0.0.1:3218/",
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      ...process.env,
      LV_ZION_TEST_MODE: "true",
      LV_ZION_TEST_PORT: "3218",
      LV_ZION_PUBLIC_DEMO: "false",
      PREACHING_COMPANION_ENABLED: "false",
      STUDY_ROOMS_ENABLED: "true",
    },
  },
});
