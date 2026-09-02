import { defineConfig } from "@playwright/test";
import {
  lvZionBaseUrl,
  lvZionStaticConfigGuardCommand,
  playwrightWebServerEnvironment,
  validateLvZionPlaywrightConfigEnvironment,
} from "./scripts/lv-zion-playwright-config-helper";

validateLvZionPlaywrightConfigEnvironment(process.env);
const baseURL = lvZionBaseUrl(process.env);

export default defineConfig({
  testDir: "./docs/design/lv-zion-app/prototype",
  testMatch: "prototype.spec.ts",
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
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "phone-chromium",
      use: { viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: lvZionStaticConfigGuardCommand("prototype"),
    url: `${baseURL}/docs/design/lv-zion-app/prototype/index.html`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: playwrightWebServerEnvironment(process.env),
  },
});
