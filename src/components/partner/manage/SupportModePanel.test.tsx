// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SupportModeActiveBanner,
  SupportModePanel,
} from "./SupportModePanel";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SupportModeActiveBanner", () => {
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

  it("renders active support session details with administrator, subject, and time remaining", () => {
    const onExit = vi.fn();

    act(() => {
      root.render(
        createElement(SupportModeActiveBanner, {
          actorDisplayName: "Elder Admin",
          subjectDisplayName: "Jordan Member",
          reason: "Assisting with account login",
          expiresAt: {
            iso: new Date(Date.now() + 12 * 60 * 1000).toISOString(),
            timeZone: "America/Los_Angeles",
          },
          onExit,
        }),
      );
    });

    expect(container.textContent).toContain("Read-only support mode is active");
    expect(container.textContent).toContain("Elder Admin");
    expect(container.textContent).toContain("Jordan Member");
    expect(container.textContent).toContain("Assisting with account login");
    expect(container.textContent).toContain("Exit support mode");

    // Click Exit button
    const exitButton = container.querySelector("button");
    expect(exitButton).toBeTruthy();
    act(() => {
      exitButton?.click();
    });
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});

describe("SupportModePanel", () => {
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

  it("validates reason length and requires at least 2 characters to submit", () => {
    const onStart = vi.fn().mockResolvedValue(undefined);

    // Initial render with empty reason: submit is disabled
    act(() => {
      root.render(
        createElement(SupportModePanel, {
          key: "empty",
          member: {
            displayName: "Jordan Member",
            initials: "JM",
          },
          accountId: "usr_jordan_1",
          expectedTargetRevision: 1,
          initialReason: "",
          onStart,
        }),
      );
    });

    expect(container.textContent).toContain("Jordan Member");
    const disabledSubmit = container.querySelector("button[type=\"submit\"]") as HTMLButtonElement | null;
    expect(disabledSubmit).toBeTruthy();
    expect(disabledSubmit?.disabled).toBe(true);

    // Render with valid reason (at least 2 chars): submit is enabled
    act(() => {
      root.render(
        createElement(SupportModePanel, {
          key: "valid",
          member: {
            displayName: "Jordan Member",
            initials: "JM",
          },
          accountId: "usr_jordan_1",
          expectedTargetRevision: 1,
          initialReason: "Assisting member with schedule access",
          onStart,
        }),
      );
    });

    const enabledSubmit = container.querySelector("button[type=\"submit\"]") as HTMLButtonElement | null;
    expect(enabledSubmit?.disabled).toBe(false);

    // Submit form
    const form = container.querySelector("form");
    expect(form).toBeTruthy();
    act(() => {
      form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onStart).toHaveBeenCalledWith({
      accountId: "usr_jordan_1",
      expectedTargetRevision: 1,
      category: "account_access",
      reason: "Assisting member with schedule access",
    });
  });

  it("displays directory search when no member is passed", () => {
    const onSearchAccount = vi.fn().mockResolvedValue([
      { id: "usr_search_1", displayName: "Taylor User", accountRevision: 1 },
    ]);

    act(() => {
      root.render(
        createElement(SupportModePanel, {
          onStart: vi.fn(),
          onSearchAccount,
        }),
      );
    });

    expect(container.textContent).toContain("Choose member from directory");
    const searchInput = container.querySelector("input") as HTMLInputElement | null;
    expect(searchInput).toBeTruthy();
  });

  it("enables start button after searching directory, selecting member, and entering reason", async () => {
    const onStart = vi.fn().mockResolvedValue(undefined);
    const onSearchAccount = vi.fn().mockResolvedValue([
      {
        id: "usr_44444444444444444444444444444444",
        displayName: "Taylor User",
        accountRevision: 1,
        placementLabel: "Young Adults",
        accountStatusLabel: "Active",
      },
    ]);

    act(() => {
      root.render(
        createElement(SupportModePanel, {
          onStart,
          onSearchAccount,
        }),
      );
    });

    // Start support mode button should be disabled initially
    const submitButton = Array.from(container.querySelectorAll("button[type=\"submit\"]")).find((btn) =>
      btn.textContent?.includes("Start support mode"),
    ) as HTMLButtonElement | undefined;
    expect(submitButton).toBeTruthy();
    expect(submitButton?.disabled).toBe(true);

    // Helper to simulate typing into React controlled inputs
    const setControlValue = (control: HTMLInputElement | HTMLTextAreaElement, val: string) => {
      const proto = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) {
        setter.call(control, val);
      } else {
        control.value = val;
      }
      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
    };

    // Enter search query and submit search
    const searchInput = container.querySelector("input[type=\"search\"]") as HTMLInputElement | null;
    expect(searchInput).toBeTruthy();
    act(() => {
      if (searchInput) {
        setControlValue(searchInput, "Taylor");
      }
    });

    const searchForm = searchInput?.closest("form");
    expect(searchForm).toBeTruthy();
    await act(async () => {
      searchForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    // Select the member from search results
    const resultButton = Array.from(container.querySelectorAll("button")).find((btn) =>
      btn.textContent === "Select",
    );
    expect(resultButton).toBeTruthy();
    act(() => {
      resultButton?.click();
    });

    // Reason is still empty, submit should still be disabled
    expect(submitButton?.disabled).toBe(true);

    // Enter reason (at least 2 chars)
    const reasonTextarea = container.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(reasonTextarea).toBeTruthy();
    act(() => {
      if (reasonTextarea) {
        setControlValue(reasonTextarea, "Help with schedule verification");
      }
    });

    // Now submit button should be enabled
    expect(submitButton?.disabled).toBe(false);

    // Submit the support session
    const mainForm = submitButton?.closest("form");
    expect(mainForm).toBeTruthy();
    act(() => {
      mainForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onStart).toHaveBeenCalledWith({
      accountId: "usr_44444444444444444444444444444444",
      expectedTargetRevision: 1,
      category: "account_access",
      reason: "Help with schedule verification",
    });
  });
});

