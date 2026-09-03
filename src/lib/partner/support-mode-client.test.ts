// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { partnerFetch, PartnerHttpError } from "@/lib/partner/client-http";
import { PartnerAppShell } from "@/components/partner/AppShell";
import {
  calculateSupportTimeRemaining,
  clearSharedPartnerMe,
  exitSupportModeSession,
  fetchSharedPartnerMe,
  fetchSupportMemberActivity,
  fetchSupportModuleAccess,
  fetchSupportSessionContext,
  mapSupportMemberActivityItem,
  mapSupportSessionContextDto,
  type SupportMemberActivityItem,
  type SupportSessionContextDto,
} from "./support-mode-client";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockRouter = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => "/partner",
  useRouter: () => mockRouter,
}));

vi.mock("next/link", () => ({
  default: ({ children }: { children?: React.ReactNode }) => children,
}));

vi.mock("next/image", () => ({
  default: () => null,
}));

const mockPartnerFetch = vi.fn();
vi.mock("@/lib/partner/client-http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/partner/client-http")>();
  return {
    ...actual,
    partnerFetch: (...args: unknown[]) => mockPartnerFetch(...args),
  };
});

const asFetch = (fn: unknown): typeof partnerFetch => fn as typeof partnerFetch;

const sampleContext: SupportSessionContextDto = {
  session: {
    id: "sup_123",
    actorUserId: "usr_admin_1",
    subjectUserId: "usr_member_1",
    reason: "Assisting with calendar access",
    reasonCategory: "account_access",
    scopeKey: "default",
    scope: ["worship", "rooms"],
    startedAt: "2026-09-02T10:00:00.000Z",
    expiresAt: "2026-09-02T10:15:00.000Z",
  },
  subject: {
    userId: "usr_member_1",
    displayName: "Jordan Member",
    memberTitle: "Brother",
    accountStatusLabel: "Active",
  },
};

describe("support-mode-client", () => {
  it("fetches support session context successfully", async () => {
    const mockFetch = vi.fn().mockResolvedValue(sampleContext);
    const result = await fetchSupportSessionContext(asFetch(mockFetch));
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/partner/admin/support-sessions/context",
      { method: "GET" },
      expect.any(Object),
    );
    expect(result).toEqual(sampleContext);
  });

  it("returns null on 401, 403, or 404 HTTP errors", async () => {
    const mockFetch404 = vi.fn().mockRejectedValue(new PartnerHttpError("Not found", "not_found", 404));
    const result404 = await fetchSupportSessionContext(asFetch(mockFetch404));
    expect(result404).toBeNull();

    const mockFetch401 = vi.fn().mockRejectedValue(new PartnerHttpError("Unauthorized", "unauthorized", 401));
    const result401 = await fetchSupportSessionContext(asFetch(mockFetch401));
    expect(result401).toBeNull();

    const mockFetch403 = vi.fn().mockRejectedValue(new PartnerHttpError("Forbidden", "forbidden", 403));
    const result403 = await fetchSupportSessionContext(asFetch(mockFetch403));
    expect(result403).toBeNull();
  });

  it("exits support mode session via POST", async () => {
    const mockFetch = vi.fn().mockResolvedValue({});
    await exitSupportModeSession(asFetch(mockFetch));
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/partner/admin/support-sessions/exit",
      { method: "POST" },
      expect.any(Object),
    );
  });

  it("fetches and maps member activity", async () => {
    const activityItem: SupportMemberActivityItem = {
      id: "act_1",
      actorDisplayName: "Elder Admin",
      reasonCategory: "account_access",
      reason: "Troubleshooting access",
      startedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      endedAt: null,
      endedReason: null,
    };
    const mapped = mapSupportMemberActivityItem(activityItem);
    expect(mapped.status).toBe("active");
    expect(mapped.administratorDisplayName).toBe("Elder Admin");

    const mockFetch = vi.fn().mockResolvedValue({ activity: [activityItem] });
    const result = await fetchSupportMemberActivity(asFetch(mockFetch));
    expect(result).toHaveLength(1);
    expect(result[0].administratorDisplayName).toBe("Elder Admin");
    expect(result[0].reason).toBe("Troubleshooting access");
  });

  it("fetches module access items", async () => {
    const modules = [
      {
        moduleKey: "worship",
        displayName: "Worship Duty",
        status: "active",
        available: true,
        explanation: "Authorized duty placement",
      },
    ];
    const mockFetch = vi.fn().mockResolvedValue({ modules });
    const result = await fetchSupportModuleAccess(asFetch(mockFetch));
    expect(result).toEqual(modules);
  });

  it("calculates support time remaining accurately", () => {
    const now = 1000000;
    const futureIso = new Date(now + 120000).toISOString();
    const remaining = calculateSupportTimeRemaining(futureIso, now);
    expect(remaining.isExpired).toBe(false);
    expect(remaining.minutesRemaining).toBe(2);
    expect(remaining.label).toBe("2 minutes remaining");

    const pastIso = new Date(now - 10000).toISOString();
    const expired = calculateSupportTimeRemaining(pastIso, now);
    expect(expired.isExpired).toBe(true);
    expect(expired.label).toBe("Session expired");
  });

  it("maps support session context defensively", () => {
    const mapped = mapSupportSessionContextDto(sampleContext);
    expect(mapped).toEqual(sampleContext);
    expect(mapped.session.scope).not.toBe(sampleContext.session.scope);
  });
});

describe("PartnerAppShell support context gating", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    clearSharedPartnerMe();
    container = document.createElement("div");
    document.body.appendChild(container);
    mockPartnerFetch.mockReset();
  });

  afterEach(() => {
    if (root) {
      root.unmount();
      root = null;
    }
    container.remove();
  });

  it("does not request support context when /api/partner/me returns 401", async () => {
    mockPartnerFetch.mockImplementation(async (path: string) => {
      if (path === "/api/partner/me") {
        throw new PartnerHttpError("Unauthorized", "unauthorized", 401);
      }
      if (path === "/api/partner/admin/support-sessions/context") {
        return sampleContext;
      }
      return {};
    });

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(PartnerAppShell, null, createElement("div", null, "Protected Area")));
    });

    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });

    expect(mockPartnerFetch).toHaveBeenCalledWith(
      "/api/partner/me",
      expect.anything(),
      expect.anything(),
    );

    const supportContextCalls = mockPartnerFetch.mock.calls.filter(
      (call) => call[0] === "/api/partner/admin/support-sessions/context",
    );
    expect(supportContextCalls).toHaveLength(0);
  });

  it("requests support context after /api/partner/me succeeds with 200", async () => {
    mockPartnerFetch.mockImplementation(async (path: string) => {
      if (path === "/api/partner/me") {
        return {
          user: { displayName: "Elder Admin", username: "elder_admin" },
          scopes: {
            isAppAdmin: true,
            managedGroupIds: [],
            managedUnitIds: [],
          },
        };
      }
      if (path === "/api/partner/admin/support-sessions/context") {
        return sampleContext;
      }
      return {};
    });

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(PartnerAppShell, null, createElement("div", null, "Protected Area")));
    });

    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });

    expect(mockPartnerFetch).toHaveBeenCalledWith(
      "/api/partner/me",
      expect.anything(),
      expect.anything(),
    );

    const supportContextCalls = mockPartnerFetch.mock.calls.filter(
      (call) => call[0] === "/api/partner/admin/support-sessions/context",
    );
    expect(supportContextCalls.length).toBeGreaterThanOrEqual(1);
  });

  it("retries a fresh /api/partner/me call after a 401 and then fetches support context on 200", async () => {
    mockPartnerFetch.mockImplementation(async (path: string) => {
      if (path === "/api/partner/me") {
        throw new PartnerHttpError("Unauthorized", "unauthorized", 401);
      }
      return {};
    });

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(PartnerAppShell, null, createElement("div", null, "Protected Area")));
    });
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });

    const meCallsAfterFirstMount = mockPartnerFetch.mock.calls.filter(
      (call) => call[0] === "/api/partner/me",
    );
    expect(meCallsAfterFirstMount).toHaveLength(1);
    expect(
      mockPartnerFetch.mock.calls.filter(
        (call) => call[0] === "/api/partner/admin/support-sessions/context",
      ),
    ).toHaveLength(0);

    root?.unmount();
    root = null;
    container.remove();
    mockPartnerFetch.mockClear();

    // A rejected /api/partner/me call must not be cached: the next mount
    // (the signed-in-again case, after a 401) has to issue a fresh request
    // rather than reusing or forever failing on the dropped in-flight promise.
    mockPartnerFetch.mockImplementation(async (path: string) => {
      if (path === "/api/partner/me") {
        return {
          user: { displayName: "Elder Admin", username: "elder_admin" },
          scopes: {
            isAppAdmin: true,
            managedGroupIds: [],
            managedUnitIds: [],
          },
        };
      }
      if (path === "/api/partner/admin/support-sessions/context") {
        return sampleContext;
      }
      return {};
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(PartnerAppShell, null, createElement("div", null, "Protected Area")));
    });
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });

    const meCallsAfterSecondMount = mockPartnerFetch.mock.calls.filter(
      (call) => call[0] === "/api/partner/me",
    );
    expect(meCallsAfterSecondMount).toHaveLength(1);
    expect(
      mockPartnerFetch.mock.calls.filter(
        (call) => call[0] === "/api/partner/admin/support-sessions/context",
      ).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("deduplicates concurrent requests to /api/partner/me and caches the result", async () => {
    clearSharedPartnerMe();
    const mockMe = vi.fn().mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {
        user: { displayName: "Elder Admin", username: "elder_admin" },
        scopes: {
          isAppAdmin: true,
          managedGroupIds: [],
          managedUnitIds: [],
        },
      };
    });

    const [first, second] = await Promise.all([
      fetchSharedPartnerMe(asFetch(mockMe)),
      fetchSharedPartnerMe(asFetch(mockMe)),
    ]);

    expect(mockMe).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);

    const third = await fetchSharedPartnerMe(asFetch(mockMe));
    expect(mockMe).toHaveBeenCalledTimes(1);
    expect(third).toEqual(first);

    clearSharedPartnerMe();
    await fetchSharedPartnerMe(asFetch(mockMe));
    expect(mockMe).toHaveBeenCalledTimes(2);
  });
});
