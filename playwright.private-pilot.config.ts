import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/private-pilot-e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3213",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "phone-chromium",
      dependencies: ["desktop-chromium"],
      use: { ...devices["Pixel 5"] },
    },
  ],
  webServer: {
    command: "npm run start:pilot",
    url: "http://127.0.0.1:3213/partner/access",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      SQLITE_PATH: `/tmp/preaching-private-pilot-e2e-${process.pid}.sqlite`,
      ADMIN_PASSCODE: "private-pilot-e2e-only",
      PREACHING_PRIVATE_PILOT_ENV_PATH:
        `/tmp/preaching-private-pilot-e2e-${process.pid}.env.local`,
      PREACHING_PRIVATE_PILOT_PORT: "3213",
      PARTNER_MINISTRY_ENCRYPTION_KEY_V1:
        "cHJpdmF0ZS1waWxvdC1lMmUtdGVzdC1rZXktMDAwMDA=",
      // Today and Places both read the shared /api/directory endpoint (see
      // ensurePrivatePilotActor's "shared scheduling foundation" comment in
      // src/lib/partner/private-pilot.ts). The proxy closes that path along
      // with the rest of legacy Prime Time unless this is exactly "true", so
      // the pilot needs it to load its own Today dashboard locally.
      LEGACY_PRIME_TIME_ENABLED: "true",
    },
  },
});
