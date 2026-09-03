import { defineConfig, devices } from "@playwright/test";
import {
  lvZionBaseUrl,
  playwrightWebServerEnvironment,
  lvZionStaticConfigGuardCommand,
  validateLvZionPlaywrightConfigEnvironment,
} from "./scripts/lv-zion-playwright-config-helper";

validateLvZionPlaywrightConfigEnvironment(process.env);
const baseURL = lvZionBaseUrl(process.env);

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["lv-zion-member-home.spec.ts", "lv-zion-support-mode.spec.ts"],
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // The production PWA registers a service worker that calls
    // `skipWaiting()` + `clients.claim()` on install, which fires
    // `controllerchange` on the very first page load and triggers a
    // same-page `window.location.reload()` in `PwaRegistration`. That reload
    // is a real top-level navigation racing with whatever the test does next
    // (axe injection, a second `page.goto`, keyboard focus): it tore down the
    // execution context mid-test ("Execution context was destroyed, most
    // likely because of a navigation") and reset focus after Tab presses.
    // Neither spec exercises the service worker itself, so block it here
    // instead of touching the production registration or worker source.
    serviceWorkers: "block",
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
    command: lvZionStaticConfigGuardCommand("member"),
    url: `${baseURL}/`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: playwrightWebServerEnvironment(process.env),
  },
});
