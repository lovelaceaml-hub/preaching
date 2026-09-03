import { defineConfig, devices } from "@playwright/test";
import {
  lvZionBaseUrl,
  lvZionStaticConfigGuardCommand,
  playwrightWebServerEnvironment,
  validateLvZionPlaywrightConfigEnvironment,
} from "./scripts/lv-zion-playwright-config-helper";

validateLvZionPlaywrightConfigEnvironment(process.env);
const baseURL = lvZionBaseUrl(process.env);

export default defineConfig({
  testDir: "/Users/anthony/Projects/preaching/tests/e2e",
  testMatch: ["lv-zion-admin-accounts.spec.ts", "lv-zion-admin-operations.spec.ts"],
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL,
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
    command: lvZionStaticConfigGuardCommand("admin"),
    url: `${baseURL}/`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: playwrightWebServerEnvironment(process.env),
  },
});
