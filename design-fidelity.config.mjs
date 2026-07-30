import {
  ids,
  installCompanionFixture,
} from "./tests/design-fidelity/companion-fixture.mjs";

const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };
const prototype = (screen) => ({
  type: "route",
  path: `/companion-directions/companion-path?screen=${screen}`,
});
const fixture = (state, extra = {}) => async ({ page }) => {
  await installCompanionFixture(page, { state, ...extra });
};

const designFidelityConfig = {
  version: 1,
  baseURL: "http://127.0.0.1:3013",
  referenceDir: "tests/design-fidelity/approved",
  outputDir: "test-results/design-fidelity",
  maxDiffPixelRatio: 0.01,
  pixelThreshold: 0.2,
  direction: {
    id: "companion-path",
    status: "approved",
    approvedBy: "Anthony",
    approvedOn: "2026-07-29",
    approvalRevision: 3,
    approvalNote: "Anthony selected Companion Path; revision 3 keeps the same design while using a deterministic real loading-state target.",
  },
  webServer: {
    command: "npm run build && npm run start -- --hostname 127.0.0.1 --port 3013",
    url: "http://127.0.0.1:3013",
    timeoutMs: 120000,
  },
  cases: [
    {
      id: "today-phone",
      role: "primary",
      source: prototype("today"),
      target: { path: "/partner" },
      viewport: phone,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("primary"),
    },
    {
      id: "today-desktop",
      role: "primary",
      source: prototype("today"),
      target: { path: "/partner" },
      viewport: desktop,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("primary"),
    },
    {
      id: "report-phone",
      role: "decisive-action",
      source: prototype("report"),
      target: { path: `/partner/assignments/${ids.assignment}/report` },
      viewport: phone,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("primary"),
    },
    {
      id: "contacts-empty-phone",
      role: "empty",
      source: prototype("empty"),
      target: { path: "/partner/contacts" },
      viewport: phone,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("empty"),
    },
    {
      id: "contacts-loading-phone",
      role: "loading",
      source: prototype("loading"),
      target: { path: "/companion-directions/implementation-states?state=loading" },
      viewport: phone,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("primary"),
    },
    {
      id: "contacts-error-phone",
      role: "error",
      source: prototype("error"),
      target: { path: "/partner/contacts" },
      viewport: phone,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("error"),
    },
    {
      id: "report-success-phone",
      role: "success",
      source: prototype("success"),
      target: { path: `/partner/assignments/${ids.assignment}/report` },
      viewport: phone,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("success", { completedReport: true }),
    },
    {
      id: "contact-phone",
      role: "primary",
      source: prototype("contact"),
      target: { path: `/partner/contacts/${ids.contact}` },
      viewport: phone,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("primary"),
    },
    {
      id: "follow-up-desktop",
      role: "decisive-action",
      source: prototype("follow-up"),
      target: { path: `/partner/contacts/${ids.contact}` },
      viewport: desktop,
      fullPage: false,
      readySelector: "[data-design-ready]",
      masks: [],
      beforeNavigate: fixture("primary"),
    },
  ],
};

export default designFidelityConfig;
