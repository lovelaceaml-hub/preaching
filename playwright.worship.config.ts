import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: ["e2e/worship-timeline.spec.ts", "lv-zion-worship-authoring.spec.ts"],
  fullyParallel: false,
  workers: 2,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3215",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "phone-chromium", use: { ...devices["Pixel 5"] } },
  ],
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3215",
    url: "http://127.0.0.1:3215/worship-preview",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      SQLITE_PATH: `/tmp/lv-zion-worship-e2e-${process.pid}.sqlite`,
      ADMIN_PASSCODE: "local-worship-e2e-only-passcode",
      PARTNER_PIN_PEPPER: "local-worship-e2e-only-pin-pepper",
      PARTNER_WEBAUTHN_ORIGIN: "http://127.0.0.1:3215",
      PARTNER_WEBAUTHN_RP_ID: "127.0.0.1",
      LV_ZION_PUBLIC_DEMO: "false",
    },
  },
});
