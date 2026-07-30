const designContractConfig = {
  version: 1,
  baseURL: "http://127.0.0.1:3014",
  candidateManifest: "docs/DESIGN-CANDIDATES.json",
  selectedDirectionId: "companion-path",
  directions: [
    {
      id: "companion-path",
      interactions: {
        phone: {
          route: "/companion-directions/companion-path?screen=today",
          actionSelector: "[data-prototype-primary-action]",
          outcomeSelector: "[data-prototype-screen='report']"
        },
        desktop: {
          route: "/companion-directions/companion-path?screen=today",
          actionSelector: "[data-prototype-primary-action]",
          outcomeSelector: "[data-prototype-screen='report']"
        }
      }
    },
    {
      id: "field-notes",
      interactions: {
        phone: {
          route: "/companion-directions/field-notes",
          actionSelector: "[data-prototype-primary-action]",
          outcomeSelector: "[data-prototype-screen='moment-2']"
        },
        desktop: {
          route: "/companion-directions/field-notes",
          actionSelector: "[data-prototype-primary-action]",
          outcomeSelector: "[data-prototype-screen='moment-2']"
        }
      }
    },
    {
      id: "ready-board",
      interactions: {
        phone: {
          route: "/companion-directions/ready-board",
          actionSelector: "[data-prototype-primary-action]",
          outcomeSelector: "[data-prototype-screen='moment-2']"
        },
        desktop: {
          route: "/companion-directions/ready-board",
          actionSelector: "[data-prototype-primary-action]",
          outcomeSelector: "[data-prototype-screen='moment-2']"
        }
      }
    }
  ],
  primaryJourney: [
    {
      route: "/companion-directions/companion-path?screen=today",
      actionSelector: "[data-prototype-primary-action]",
      outcomeSelector: "[data-prototype-screen='report']"
    },
    {
      route: "/companion-directions/companion-path?screen=report",
      actionSelector: "[data-prototype-primary-action]",
      outcomeSelector: "[data-prototype-screen='contact']"
    },
    {
      route: "/companion-directions/companion-path?screen=contact",
      actionSelector: "[data-prototype-primary-action]",
      outcomeSelector: "[data-prototype-screen='follow-up']"
    },
    {
      route: "/companion-directions/companion-path?screen=follow-up",
      actionSelector: "[data-prototype-primary-action]",
      outcomeSelector: "[data-prototype-screen='success']"
    }
  ],
  states: {
    empty: {
      route: "/companion-directions/companion-path?screen=empty",
      selector: "[data-prototype-screen='empty']"
    },
    loading: {
      route: "/companion-directions/companion-path?screen=loading",
      selector: "[data-prototype-screen='loading']"
    },
    error: {
      route: "/companion-directions/companion-path?screen=error",
      selector: "[data-prototype-screen='error']"
    },
    success: {
      route: "/companion-directions/companion-path?screen=success",
      selector: "[data-prototype-screen='success']"
    }
  },
  signatureMotion: {
    relevant: false,
    reason: "No signature animation is approved; all state transitions have reduced-motion-safe equivalents."
  },
  webServer: {
    command: "npm run build && npm run start -- --hostname 127.0.0.1 --port 3014",
    url: "http://127.0.0.1:3014",
    timeoutMs: 120000,
    quiet: true
  }
};

export default designContractConfig;
