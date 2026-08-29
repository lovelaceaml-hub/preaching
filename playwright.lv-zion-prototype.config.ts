import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./docs/design/lv-zion-app/prototype",
  testMatch: "prototype.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  outputDir: "/private/tmp/lv-zion-app-prototype-playwright",
  use: {
    baseURL: "http://127.0.0.1:3022",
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
    command: "python3 -m http.server 3022 --bind 127.0.0.1",
    url: "http://127.0.0.1:3022/docs/design/lv-zion-app/prototype/index.html",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
