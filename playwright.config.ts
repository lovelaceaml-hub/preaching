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
  testDir: "./tests/e2e",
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
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "phone-chromium", use: { ...devices["Pixel 5"] } },
  ],
  webServer: {
    command: lvZionStaticConfigGuardCommand("default"),
    url: `${baseURL}/`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: playwrightWebServerEnvironment(process.env),
  },
});
