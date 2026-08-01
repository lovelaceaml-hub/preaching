import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 2,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3212",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "phone-chromium", use: { ...devices["Pixel 5"] } },
  ],
  webServer: {
    command: "npm run build && npm run start -- --hostname 127.0.0.1 --port 3212",
    url: "http://127.0.0.1:3212/partner-preview",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      SQLITE_PATH: `/tmp/preaching-partner-e2e-${process.pid}.sqlite`,
      ADMIN_PASSCODE: "local-e2e-only-passcode",
      PARTNER_PIN_PEPPER: "local-e2e-only-pin-pepper",
      PARTNER_WEBAUTHN_ORIGIN: "http://localhost:3212",
      PARTNER_WEBAUTHN_RP_ID: "localhost",
      PREACHING_COMPANION_ENABLED: "true",
      PREACHING_COMPANION_PILOT_AGE_GROUP_ID: "age_11111111111111111111111111111111",
      PREACHING_PRIVATE_PILOT_AUTO_ADMIN: "false",
      LV_ZION_PUBLIC_DEMO: "false",
    },
  },
});
