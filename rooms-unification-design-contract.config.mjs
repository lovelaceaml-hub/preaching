const route = "/rooms-unification-preview";

const preview = (mode, state, direction) => `${route}?mode=${mode}&state=${state}${direction ? `&direction=${direction}` : ""}`;
const interaction = (routeValue, actionSelector, outcomeSelector) => ({
  route: routeValue,
  actionSelector,
  outcomeSelector,
});

const start = (direction) => interaction(
  preview("member", "availability", direction),
  "[data-contract-action='unification-start']",
  "[data-unification-screen='ending']",
);

const config = {
  version: 1,
  baseURL: "http://127.0.0.1:3021",
  candidateManifest: "docs/ROOMS-UNIFICATION-DESIGN-CANDIDATES.json",
  selectedDirectionId: "open-span",
  directions: [
    { id: "open-span", interactions: { phone: start("open-span"), desktop: start("open-span") } },
    {
      id: "quiet-ledger",
      interactions: {
        phone: interaction("/rooms-directions/quiet-ledger?screen=availability&capture=1", "[data-contract-action='quiet-ledger-start']", "[data-prototype-screen='end-time']"),
        desktop: interaction("/rooms-directions/quiet-ledger?screen=availability&capture=1", "[data-contract-action='quiet-ledger-start']", "[data-prototype-screen='end-time']"),
      },
    },
    {
      id: "service-day",
      interactions: {
        phone: interaction("/rooms-directions/service-day?screen=availability&capture=1", "[data-contract-action='service-day-start']", "[data-prototype-screen='end-time']"),
        desktop: interaction("/rooms-directions/service-day?screen=availability&capture=1", "[data-contract-action='service-day-start']", "[data-prototype-screen='end-time']"),
      },
    },
  ],
  primaryJourney: [
    start("open-span"),
    interaction(preview("member", "ending"), "[data-contract-action='unification-ending']", "[data-unification-screen='details']"),
    interaction(preview("member", "details"), "[data-contract-action='unification-confirm']", "[data-unification-screen='confirmation']"),
    interaction(preview("member", "confirmation"), "[data-contract-action='unification-confirm-final']", "[data-unification-screen='booking-success']"),
    interaction(preview("member", "booking-success"), "[data-contract-action='unification-open-mine']", "[data-unification-screen='mine']"),
  ],
  states: {
    empty: { route: preview("member", "empty"), selector: "[data-prototype-state='empty']" },
    loading: { route: preview("member", "loading"), selector: "[data-prototype-state='loading']" },
    error: { route: preview("member", "error"), selector: "[data-prototype-state='error']" },
    success: { route: preview("member", "success"), selector: "[data-prototype-state='success']" },
  },
  signatureMotion: {
    relevant: false,
    reason: "The approved Open Span signature is a calm continuous schedule, not a motion-dependent effect.",
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3021",
    url: "http://127.0.0.1:3021",
    timeoutMs: 120000,
    quiet: true,
  },
};

export default config;
