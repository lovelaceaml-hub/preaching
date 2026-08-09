import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { privacySafePartnerRoute } from "./http";

describe("privacy-safe Partner route labels", () => {
  it("redacts bearer links before logs or idempotency storage", () => {
    expect(privacySafePartnerRoute("/api/partner/group-join-links/top-secret"))
      .toBe("/api/partner/group-join-links/[secret]");
    expect(privacySafePartnerRoute("/api/partner/join-applications/status/private-receipt"))
      .toBe("/api/partner/join-applications/status/[secret]");
    expect(privacySafePartnerRoute("/api/partner/invitations/private-token/accept"))
      .toBe("/api/partner/invitations/[secret]/accept");
    expect(privacySafePartnerRoute("/api/partner/recovery/private-token/accept"))
      .toBe("/api/partner/recovery/[secret]/accept");
    expect(privacySafePartnerRoute("/api/worship/invitations/preview/private-token"))
      .toBe("/api/worship/invitations/preview/[secret]");
    expect(privacySafePartnerRoute("/api/worship/invitations/private-token/accept"))
      .toBe("/api/worship/invitations/[secret]/accept");
    expect(privacySafePartnerRoute("/api/worship/invitations/private-token/revoke"))
      .toBe("/api/worship/invitations/[secret]/revoke");
  });

  it("keeps ordinary route labels unchanged", () => {
    expect(privacySafePartnerRoute("/api/partner/calendar"))
      .toBe("/api/partner/calendar");
  });
});

/**
 * The regression this section exists to close.
 *
 * Anthony signed in on a phone that already held a session, and the new
 * session did not stick. The wrapper's opportunistic session-renewal step ran
 * AFTER the handler and re-set the cookie using the REQUEST's token — so
 * whenever the old session happened to be due for renewal, the brand-new
 * sign-in cookie was overwritten by the old one on the way out.
 *
 * The bug is intermittent by nature (renewal only fires inside a window), so
 * this forces renewSessionIfNeeded to return a date every time.
 */
describe("the session cookie a handler sets", () => {
  const OLD_TOKEN = "old-session-token-from-the-phone";
  const NEW_TOKEN = "brand-new-session-token";

  beforeEach(() => {
    vi.resetModules();
    vi.doMock("./service", () => ({
      actorFromSessionToken: vi.fn(async () => ({
        sessionId: "ses_existing",
        sessionExpiresAt: "2026-09-01T00:00:00.000Z",
        user: { id: "usr_existing" },
        memberships: [],
        modules: { worship: false, rooms: false },
        isAppAdmin: false,
        ageGroupIds: [],
        managedGroupIds: [],
        managedUnitIds: [],
        capabilities: {},
      })),
      // Always "renewed": the bug only shows when this returns a date.
      renewSessionIfNeeded: vi.fn(async () => "2026-10-01T00:00:00.000Z"),
    }));
    vi.doMock("./private-pilot", () => ({
      privatePilotActorForRequest: vi.fn(async () => null),
      PRIVATE_PILOT_SESSION_ID: "ses_private_pilot",
    }));
  });

  afterEach(() => {
    vi.doUnmock("./service");
    vi.doUnmock("./private-pilot");
    vi.resetModules();
  });

  async function callWithExistingSession(
    handlerSetsCookie: boolean,
    options: { loadActor?: boolean } = {},
  ): Promise<string | undefined> {
    const http = await import("./http");
    const route = http.partnerRoute(async () => {
      const response = http.json({ ok: true });
      if (handlerSetsCookie) {
        http.setPartnerSessionCookie(response, NEW_TOKEN, "2026-12-01T00:00:00.000Z");
      }
      return response;
    }, { write: true, ...options });
    const request = new NextRequest("https://lvzion.example/api/partner/auth/signin", {
      method: "POST",
      headers: { cookie: `${http.PARTNER_SESSION_COOKIE}=${OLD_TOKEN}` },
    });
    const response = await route(request);
    return response.cookies.get(http.PARTNER_SESSION_COOKIE)?.value;
  }

  it("survives the wrapper's renewal step", async () => {
    expect(await callWithExistingSession(true)).toBe(NEW_TOKEN);
  });

  it("is still renewed normally when the handler set no cookie of its own", async () => {
    expect(await callWithExistingSession(false)).toBe(OLD_TOKEN);
  });

  it("is untouched on a route that does not load an actor at all", async () => {
    // Every auth route passes loadActor: false, which skips renewal outright.
    // The guard above is the belt for anything that forgets the braces.
    expect(await callWithExistingSession(true, { loadActor: false })).toBe(NEW_TOKEN);
  });

  it("runs route authorization before idempotency or the handler", async () => {
    const http = await import("./http");
    const { PartnerError } = await import("./types");
    let called = false;
    const route = http.partnerRoute(async () => {
      called = true;
      return http.json({ ok: true });
    }, {
      auth: true,
      write: true,
      authorize: (actor) => {
        expect(actor.modules).toEqual({ worship: false, rooms: false });
        throw new PartnerError("account_not_included", "Module access is required.", 403);
      },
    });
    const response = await route(new NextRequest("https://lvzion.example/api/rooms/snapshot", {
      method: "POST",
      headers: {
        cookie: `${http.PARTNER_SESSION_COOKIE}=${OLD_TOKEN}`,
        "idempotency-key": "blocked-before-reservation",
      },
    }));
    expect(response.status).toBe(403);
    expect(called).toBe(false);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "account_not_included" },
    });
  });
});
