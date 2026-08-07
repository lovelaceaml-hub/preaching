import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "public-demo.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3217",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "phone-chromium", use: { ...devices["Pixel 5"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3217",
    url: "http://127.0.0.1:3217/",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      LV_ZION_PUBLIC_DEMO: "true",
      PREACHING_COMPANION_ENABLED: "false",
      STUDY_ROOMS_ENABLED: "false",
      // This suite's whole subject is what a STRANGER sees. `.env.local` turns
      // on the private-pilot auto-admin for day-to-day development, which mints
      // an administrator session for anyone who asks — so without this the run
      // browsed the public site while quietly signed in as an admin, and the
      // "a member's private API refuses an anonymous caller" assertion passed a
      // 200 off as proof. Production has never had this flag.
      PREACHING_PRIVATE_PILOT_AUTO_ADMIN: "false",
    },
  },
});
