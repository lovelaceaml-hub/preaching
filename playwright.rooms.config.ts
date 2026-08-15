import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "rooms-open-span.spec.ts",
  fullyParallel: false,
  workers: 2,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3216",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // The public TV offline assertion exercises the board's stale/offline
    // state directly; the service-worker navigation fallback is covered by
    // the fixed SW regression tests and must not replace the app under test.
    serviceWorkers: "block",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "phone-chromium", use: { ...devices["Pixel 5"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3216",
    url: "http://127.0.0.1:3216/rooms-preview",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      STUDY_ROOMS_ENABLED: "true",
      ADMIN_PASSCODE: "local-rooms-e2e-only-passcode",
      LV_ZION_PUBLIC_DEMO: "false",
    },
  },
});
