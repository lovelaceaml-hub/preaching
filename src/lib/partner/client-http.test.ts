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
    window.localStorage.setItem(
      "lvzion:worship:offline-own-duties:v1",
      JSON.stringify([{ assignmentId: "private-duty" }]),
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
    expect(window.localStorage.length).toBe(0);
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
});
