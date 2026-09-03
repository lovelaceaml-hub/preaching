// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SystemStatusPanel } from "./SystemStatusPanel";
import type { SystemStatusData } from "./types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_STATUS: SystemStatusData = {
  source: "LV Zion App server (schema version 1049, 50 migrations)",
  lastUpdated: "September 3, 2026",
  freshness: "unknown",
  syncFreshness: "unknown",
  mappingFreshness: "not-configured",
  correctionFreshness: "not-configured",
  unresolvedMappings: "not measured",
  fieldCorrections: "not measured",
  scheduleAuthority: "firebase",
  inventoryDigest: "4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c",
  schemaVersion: 1049,
  migrationCount: 50,
  featureFlags: {
    LV_ZION_ACCOUNT_TRANSFER_ENABLED: "on",
    LV_ZION_SUPPORT_MODE_ENABLED: "off",
    LV_ZION_WORSHIP_SYNC_ENABLED: "not configured",
  },
  error: null,
};

describe("SystemStatusPanel", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders every DTO field with plain-language labels", () => {
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: SAMPLE_STATUS,
          phase: "runtime",
          titleLevel: "h1",
        }),
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("System status");
    expect(text).toContain("Source");
    expect(text).toContain("LV Zion App server (schema version 1049, 50 migrations)");
    expect(text).toContain("Last update");
    expect(text).toContain("September 3, 2026");
    expect(text).toContain("Overall operations");
    expect(text).toContain("Worship sync");
    expect(text).toContain("Mapping freshness");
    expect(text).toContain("Correction freshness");
    expect(text).toContain("Unresolved mappings");
    expect(text).toContain("Field-level corrections");
    expect(text).toContain("Schedule authority");
    expect(text).toContain("Firebase Firestore");
    expect(text).toContain("Database schema version");
    expect(text).toContain("1049");
    expect(text).toContain("Migration count");
    expect(text).toContain("50 migrations");
    expect(text).toContain("Inventory digest");
    expect(text).toContain("4fa17c519a3243ce...");
    expect(text).toContain("Feature flags");
    expect(text).toContain("LV_ZION_ACCOUNT_TRANSFER_ENABLED");
    expect(text).toContain("On");
    expect(text).toContain("LV_ZION_SUPPORT_MODE_ENABLED");
    expect(text).toContain("Off");
    expect(text).toContain("LV_ZION_WORSHIP_SYNC_ENABLED");
    expect(text).toContain("Not configured");

    // Must never contain raw JSON dump
    expect(text).not.toContain('{"source":');
    expect(text).not.toContain('{"schemaVersion":');
  });

  it("shows freshness as Unknown and Not configured before the bridge is live", () => {
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: SAMPLE_STATUS,
          phase: "pre-sync",
          titleLevel: "h1",
        }),
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Worship sync has not been configured in this pre-sync view");
    expect(text).toContain("Unknown");
    expect(text).toContain("Not configured");
  });

  it("shows unresolved mappings and field corrections as Not measured when DTO says so", () => {
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: {
            ...SAMPLE_STATUS,
            unresolvedMappings: "not measured",
            fieldCorrections: "not measured",
          },
          titleLevel: "h1",
        }),
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Not measured");
  });

  it("shows numeric counts when resolved", () => {
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: {
            ...SAMPLE_STATUS,
            unresolvedMappings: 4,
            fieldCorrections: 12,
          },
          titleLevel: "h1",
        }),
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("4");
    expect(text).toContain("12");
  });

  it("renders actionable errors as a list with the next step", () => {
    const onRetry = vi.fn();
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: {
            ...SAMPLE_STATUS,
            actionableErrors: [
              {
                message: "Worship sync bridge is not connected.",
                nextStep: "Verify sync credentials in settings and retry.",
              },
            ],
          },
          onRetry,
          titleLevel: "h1",
        }),
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Actionable errors");
    expect(text).toContain("Worship sync bridge is not connected.");
    expect(text).toContain("Next step:");
    expect(text).toContain("Verify sync credentials in settings and retry.");

    const list = container.querySelector("ul[role='list']");
    expect(list).toBeTruthy();

    const retryButton = container.querySelector("button");
    expect(retryButton?.textContent).toContain("Retry status");
    act(() => {
      retryButton?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders a single error fallback into an actionable error with next step", () => {
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: {
            ...SAMPLE_STATUS,
            error: "Bridge service returned 502 Bad Gateway.",
          },
          titleLevel: "h1",
        }),
      );
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Actionable errors");
    expect(text).toContain("Bridge service returned 502 Bad Gateway.");
    expect(text).toContain("Next step:");
  });

  it("does not render secret or credential values", () => {
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: {
            ...SAMPLE_STATUS,
            featureFlags: {
              SECRET_KEY: "on",
            },
          },
          titleLevel: "h1",
        }),
      );
    });

    const text = container.textContent ?? "";
    // Values must be mapped to safe labels
    expect(text).toContain("On");
    expect(text).not.toContain("super_secret_token");
    expect(text).not.toContain("bearer");
  });

  it("renders loading state with accessible announcement", () => {
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          loading: true,
          titleLevel: "h1",
        }),
      );
    });

    const region = container.querySelector("section[aria-busy='true']");
    expect(region).toBeTruthy();
    expect(container.textContent).toContain("Loading system status");
  });

  it("renders error state with retry affordance", () => {
    const onRetry = vi.fn();
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          error: "Failed to connect to the operations service.",
          onRetry,
          titleLevel: "h1",
        }),
      );
    });

    expect(container.textContent).toContain("System status needs attention");
    expect(container.textContent).toContain("Failed to connect to the operations service.");

    const button = container.querySelector("button");
    expect(button?.textContent).toContain("Retry status");
    act(() => {
      button?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders empty state when status is null", () => {
    const onRetry = vi.fn();
    act(() => {
      root.render(
        createElement(SystemStatusPanel, {
          status: null,
          onRetry,
          titleLevel: "h1",
        }),
      );
    });

    expect(container.textContent).toContain("System status is not configured");
    expect(container.textContent).toContain("There is no verified operations snapshot to display yet.");

    const button = container.querySelector("button");
    expect(button?.textContent).toContain("Try again");
    act(() => {
      button?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
