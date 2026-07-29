import { installCompanionFixture } from "./tests/design-fidelity/companion-fixture.mjs";

const performanceQualityConfig = {
  version: 1,
  baseURL: "http://127.0.0.1:3013",
  outputDir: "test-results/performance-quality",
  samples: 4,
  routes: [
    {
      id: "companion-path-phone",
      kind: "dynamic",
      path: "/companion-directions/companion-path?screen=today",
      viewport: { width: 390, height: 844 },
      networkProfile: "mobile-fast-4g",
      testRepeatVisit: true,
      readySelector: "[data-design-ready]",
      primaryDataSelector: "[data-design-ready]",
      primaryActionSelector: "button",
      beforeNavigate: async ({ page }) => installCompanionFixture(page),
    },
    {
      id: "companion-path-desktop",
      kind: "dynamic",
      path: "/companion-directions/companion-path?screen=today",
      viewport: { width: 1440, height: 900 },
      networkProfile: "desktop",
      testRepeatVisit: true,
      readySelector: "[data-design-ready]",
      primaryDataSelector: "[data-design-ready]",
      primaryActionSelector: "button",
      beforeNavigate: async ({ page }) => installCompanionFixture(page),
    },
  ],
  loadTest: {
    path: "/companion-directions/companion-path?screen=today",
    concurrentUsers: 50,
    timeoutMs: 15000,
  },
  coldStart: {
    strategy: "provider-monitoring",
    evidence: "Review the protected Vercel preview first-request measurement; production remains unchanged.",
    maxMs: 1500,
  },
  approvedExceptions: [],
  webServer: {
    buildCommand: "npm run build",
    command: "npm run start -- --hostname 127.0.0.1 --port 3013",
    url: "http://127.0.0.1:3013",
    timeoutMs: 120000,
  },
};

export default performanceQualityConfig;
