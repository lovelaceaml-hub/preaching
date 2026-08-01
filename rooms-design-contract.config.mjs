const roomsDesignContractConfig = {
  version: 1,
  baseURL: "http://127.0.0.1:3017",
  candidateManifest: "docs/ROOMS-DESIGN-CANDIDATES.json",
  selectedDirectionId: "open-span",
  directions: [
    {
      id: "open-span",
      interactions: {
        phone: {
          route: "/rooms-directions/open-span?screen=availability&capture=1",
          actionSelector: "[data-contract-action='open-span-start']",
          outcomeSelector: "[data-prototype-screen='end-time']",
        },
        desktop: {
          route: "/rooms-directions/open-span?screen=availability&capture=1",
          actionSelector: "[data-contract-action='open-span-start']",
          outcomeSelector: "[data-prototype-screen='end-time']",
        },
      },
    },
    {
      id: "quiet-ledger",
      interactions: {
        phone: {
          route: "/rooms-directions/quiet-ledger?screen=availability&capture=1",
          actionSelector: "[data-contract-action='quiet-ledger-start']",
          outcomeSelector: "[data-prototype-screen='end-time']",
        },
        desktop: {
          route: "/rooms-directions/quiet-ledger?screen=availability&capture=1",
          actionSelector: "[data-contract-action='quiet-ledger-start']",
          outcomeSelector: "[data-prototype-screen='end-time']",
        },
      },
    },
    {
      id: "service-day",
      interactions: {
        phone: {
          route: "/rooms-directions/service-day?screen=availability&capture=1",
          actionSelector: "[data-contract-action='service-day-start']",
          outcomeSelector: "[data-prototype-screen='end-time']",
        },
        desktop: {
          route: "/rooms-directions/service-day?screen=availability&capture=1",
          actionSelector: "[data-contract-action='service-day-start']",
          outcomeSelector: "[data-prototype-screen='end-time']",
        },
      },
    },
  ],
  primaryJourney: [
    {
      route: "/rooms-directions/open-span?screen=availability&capture=1",
      actionSelector: "[data-contract-action='open-span-start']",
      outcomeSelector: "[data-prototype-screen='end-time']",
    },
    {
      route: "/rooms-directions/open-span?screen=end-time&capture=1",
      actionSelector: "[data-contract-action='rooms-ending']",
      outcomeSelector: "[data-prototype-screen='details']",
    },
    {
      route: "/rooms-directions/open-span?screen=details&capture=1",
      actionSelector: "[data-contract-action='rooms-confirm']",
      outcomeSelector: "[data-prototype-screen='success']",
    },
    {
      route: "/rooms-directions/open-span?screen=success&capture=1",
      actionSelector: "[data-contract-action='rooms-open-mine']",
      outcomeSelector: "[data-prototype-screen='mine']",
    },
  ],
  states: {
    empty: {
      route: "/rooms-directions/open-span?screen=empty&capture=1",
      selector: "[data-prototype-screen='empty']",
    },
    loading: {
      route: "/rooms-directions/open-span?screen=loading&capture=1",
      selector: "[data-prototype-screen='loading']",
    },
    error: {
      route: "/rooms-directions/open-span?screen=error&capture=1",
      selector: "[data-prototype-screen='error']",
    },
    success: {
      route: "/rooms-directions/open-span?screen=success&capture=1",
      selector: "[data-prototype-screen='success']",
    },
  },
  signatureMotion: {
    relevant: false,
    reason: "Open Span's signature is a static continuous selected range; functional transitions remain reduced-motion safe.",
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3017",
    url: "http://127.0.0.1:3017",
    timeoutMs: 120000,
    quiet: true,
  },
};

export default roomsDesignContractConfig;
