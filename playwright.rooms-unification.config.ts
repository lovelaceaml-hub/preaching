import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "rooms-unification-preview.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3021",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "phone-chromium", use: { ...devices["Pixel 5"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3021",
    url: "http://127.0.0.1:3021/rooms-unification-preview",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      STUDY_ROOMS_ENABLED: "true",
      LV_ZION_PUBLIC_DEMO: "false",
    },
  },
});
