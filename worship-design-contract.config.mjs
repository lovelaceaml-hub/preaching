const designContractConfig = {
  version: 1,
  baseURL: "http://127.0.0.1:3015",
  candidateManifest: "docs/WORSHIP-DESIGN-CANDIDATES.json",
  selectedDirectionId: "service-timeline",
  directions: [
    {
      id: "command-board",
      interactions: {
        phone: {
          route: "/worship-directions/command-board?screen=schedule",
          actionSelector: "[data-contract-action='command-review']",
          outcomeSelector: "[data-prototype-screen='review']",
        },
        desktop: {
          route: "/worship-directions/command-board?screen=schedule",
          actionSelector: "[data-contract-action='command-review']",
          outcomeSelector: "[data-prototype-screen='review']",
        },
      },
    },
    {
      id: "service-timeline",
      interactions: {
        phone: {
          route: "/worship-directions/service-timeline?screen=schedule",
          actionSelector: "[data-contract-action='timeline-review']",
          outcomeSelector: "[data-prototype-screen='review']",
        },
        desktop: {
          route: "/worship-directions/service-timeline?screen=schedule",
          actionSelector: "[data-contract-action='timeline-review']",
          outcomeSelector: "[data-prototype-screen='review']",
        },
      },
    },
    {
      id: "department-desk",
      interactions: {
        phone: {
          route: "/worship-directions/department-desk?screen=schedule",
          actionSelector: "[data-contract-action='desk-review']",
          outcomeSelector: "[data-prototype-screen='review']",
        },
        desktop: {
          route: "/worship-directions/department-desk?screen=schedule",
          actionSelector: "[data-contract-action='desk-review']",
          outcomeSelector: "[data-prototype-screen='review']",
        },
      },
    },
  ],
  primaryJourney: [
    {
      route: "/worship-directions/service-timeline?screen=schedule",
      actionSelector: "[data-contract-action='timeline-assign']",
      outcomeSelector: "[data-roster-gate]",
    },
    {
      route: "/worship-directions/service-timeline?screen=assign",
      actionSelector: "[data-contract-action='timeline-continue']",
      outcomeSelector: "[data-prototype-screen='review']",
    },
    {
      route: "/worship-directions/service-timeline?screen=review",
      actionSelector: "[data-contract-action='timeline-publish']",
      outcomeSelector: "[data-prototype-screen='success']",
    },
    {
      route: "/worship-directions/service-timeline?role=member&screen=schedule",
      actionSelector: "[data-contract-action='member-duty']",
      outcomeSelector: "[data-prototype-screen='assign']",
    },
  ],
  states: {
    empty: {
      route: "/worship-directions/service-timeline?role=member&screen=empty",
      selector: "[data-prototype-screen='empty']",
    },
    loading: {
      route: "/worship-directions/service-timeline?screen=loading",
      selector: "[data-prototype-screen='loading']",
    },
    error: {
      route: "/worship-directions/service-timeline?screen=error",
      selector: "[data-prototype-screen='error']",
    },
    success: {
      route: "/worship-directions/service-timeline?screen=success",
      selector: "[data-prototype-screen='success']",
    },
  },
  signatureMotion: {
    relevant: false,
    reason:
      "The approved signature is the static time spine; functional transitions remain usable with reduced motion.",
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3015",
    url: "http://127.0.0.1:3015",
    timeoutMs: 120000,
    quiet: true,
  },
};

export default designContractConfig;
