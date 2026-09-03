// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STORAGE_PREFIX = "preaching-partner-mutation:";
const LEGACY_LOGOUT_KEY = `${STORAGE_PREFIX}6434ef0f914cd5c50ed194a4aaeff84ba0df9382cf238b6873ef0559c12727f7`;

describe("partnerFetch authentication idempotency boundary", () => {
  beforeEach(() => {
    vi.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("does not send or store an idempotency key for auth logout", async () => {
    // The exact pre-v2 literal key a browser signed in before the account-
    // scoped storage migration may still hold, plus a v2 key for a signed-in
    // actor: logout must clear both.
    window.localStorage.setItem(
      "lvzion:worship:offline-own-duties:v1",
      JSON.stringify([{ assignmentId: "private-duty" }]),
    );
    window.localStorage.setItem(
      "lvzion:worship:v2:member-1:-:offline-own-duties:-",
      JSON.stringify({ savedAt: Date.now(), value: [{ assignmentId: "private-duty" }] }),
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { partnerFetch } = await import("./client-http");

    await partnerFetch("/api/partner/auth/logout", { method: "POST" });

    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(requestInit.headers).has("Idempotency-Key")).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("lvzion:worship:offline-own-duties:v1")).toBeNull();
    expect(window.localStorage.getItem("lvzion:worship:v2:member-1:-:offline-own-duties:-")).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it("does not touch storage while the module is imported", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");

    await import("./client-http");

    expect(getItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });

  it("clears the legacy fixed logout record during the one-time load sweep", async () => {
    window.localStorage.setItem(
      LEGACY_LOGOUT_KEY,
      JSON.stringify({ key: "old-key", createdAt: Date.now(), completionUnconfirmed: true }),
    );
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { partnerFetch } = await import("./client-http");

    await partnerFetch("/api/partner/auth/logout", { method: "POST" });

    expect(window.localStorage.getItem(LEGACY_LOGOUT_KEY)).toBeNull();
  });

  it("keeps idempotency behavior for non-authentication mutations", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { partnerFetch } = await import("./client-http");

    await partnerFetch("/api/rooms/manage", { method: "POST", body: "{}" });

    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(requestInit.headers).has("Idempotency-Key")).toBe(true);
    expect(setItem).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "/api/partner/admin/accounts/account-1/recovery",
      "POST",
      JSON.stringify({ expectedAccountRevision: 4, reason: "Fresh sign-in link requested" }),
    ],
    [
      "/api/partner/admin/accounts/account-1/modules/rooms",
      "PATCH",
      JSON.stringify({ enabled: true, expectedAccessRevision: 4, reason: "Current service" }),
    ],
    [
      "/api/partner/admin/accounts/account-1/lifecycle",
      "PATCH",
      JSON.stringify({ action: "suspend", expectedAccountRevision: 4, reason: "Current service" }),
    ],
  ])("reuses one pending mutation key when a %s request outcome is uncertain", async (path, method, body) => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("Network unavailable"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { partnerFetch } = await import("./client-http");

    await expect(partnerFetch(path, { method, body })).rejects.toThrow("Network unavailable");
    await partnerFetch(path, { method, body });

    const firstInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const secondInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(new Headers(firstInit.headers).get("Idempotency-Key")).toBeTruthy();
    expect(new Headers(secondInit.headers).get("Idempotency-Key")).toBe(
      new Headers(firstInit.headers).get("Idempotency-Key"),
    );
  });
});
