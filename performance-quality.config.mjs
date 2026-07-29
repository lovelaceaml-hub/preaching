function requiredTestCookie() {
  const cookie = process.env.PERFORMANCE_TEST_COOKIE;
  if (!cookie || !cookie.includes("=")) {
    throw new Error(
      "PERFORMANCE_TEST_COOKIE is required for a privacy-safe authenticated test account.",
    );
  }
  return cookie;
}

async function authenticate({ page, baseURL }) {
  const [name, ...valueParts] = requiredTestCookie().split("=");
  await page.context().addCookies([{
    name,
    value: valueParts.join("="),
    url: baseURL,
    httpOnly: true,
    secure: baseURL.startsWith("https:"),
    sameSite: "Lax",
  }]);
}

const performanceQualityConfig = {
  version: 1,
  baseURL: "http://127.0.0.1:3013",
  outputDir: "test-results/performance-quality",
  samples: 4,
  routes: [
    {
      id: "companion-path-phone",
      kind: "dynamic",
      path: "/partner",
      viewport: { width: 390, height: 844 },
      networkProfile: "mobile-fast-4g",
      testRepeatVisit: true,
      readySelector: "[data-design-ready]",
      primaryDataSelector: "[data-performance-primary-data-ready]",
      primaryActionSelector: "[data-performance-primary-action]",
      beforeNavigate: authenticate,
    },
    {
      id: "companion-path-desktop",
      kind: "dynamic",
      path: "/partner",
      viewport: { width: 1440, height: 900 },
      networkProfile: "desktop",
      testRepeatVisit: true,
      readySelector: "[data-design-ready]",
      primaryDataSelector: "[data-performance-primary-data-ready]",
      primaryActionSelector: "[data-performance-primary-action]",
      beforeNavigate: authenticate,
    },
  ],
  loadTest: {
    path: "/api/partner/me",
    concurrentUsers: 50,
    timeoutMs: 15000,
    beforeRequest: async () => ({
      headers: { Cookie: requiredTestCookie() },
    }),
  },
  coldStart: {
    strategy: "provider-monitoring",
    evidence: "Pending: attach the dated protected-preview provider chart and measured p95 before this gate can run.",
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
