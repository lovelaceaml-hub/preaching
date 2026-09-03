// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MemberActivityPanel,
  type MemberActivityEntry,
} from "./MemberActivityPanel";

describe("MemberActivityPanel", () => {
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

  it("renders empty state when there are no activity records", () => {
    act(() => {
      root.render(
        createElement(MemberActivityPanel, {
          entries: [],
        }),
      );
    });

    expect(container.textContent).toContain("No support activity yet");
    expect(container.textContent).toContain("Support activity");
    expect(container.textContent).toContain("Read only");
  });

  it("renders activity entries with administrator, reason, and status badge", () => {
    const entries: readonly MemberActivityEntry[] = [
      {
        administratorDisplayName: "Elder Admin",
        reason: "Checking calendar sync permissions",
        startedAt: {
          iso: "2026-09-02T10:00:00.000Z",
          timeZone: "America/Los_Angeles",
        },
        endedAt: {
          iso: "2026-09-02T10:15:00.000Z",
          timeZone: "America/Los_Angeles",
        },
        status: "ended",
      },
      {
        administratorDisplayName: "Pastor Support",
        reason: "Investigating room booking collision",
        startedAt: {
          iso: "2026-09-01T14:30:00.000Z",
          timeZone: "America/Los_Angeles",
        },
        expiresAt: {
          iso: "2026-09-01T14:45:00.000Z",
          timeZone: "America/Los_Angeles",
        },
        status: "expired",
      },
    ];

    act(() => {
      root.render(
        createElement(MemberActivityPanel, {
          entries,
          memberDisplayName: "Jordan Member",
        }),
      );
    });

    expect(container.textContent).toContain("Read-only support records for Jordan Member.");
    expect(container.textContent).toContain("Elder Admin");
    expect(container.textContent).toContain("Checking calendar sync permissions");
    expect(container.textContent).toContain("Pastor Support");
    expect(container.textContent).toContain("Investigating room booking collision");
  });

  it("renders loading state with progress indicator", () => {
    act(() => {
      root.render(
        createElement(MemberActivityPanel, {
          entries: [],
          loading: true,
        }),
      );
    });

    expect(container.textContent).toContain("Loading support activity");
  });

  it("renders error state when error is provided", () => {
    act(() => {
      root.render(
        createElement(MemberActivityPanel, {
          entries: [],
          error: "Failed to connect to activity service",
        }),
      );
    });

    expect(container.textContent).toContain("Failed to connect to activity service");
  });
});
