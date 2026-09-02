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

describe("strict current-session route boundaries", () => {
  const CURRENT_TOKEN = "current-session-token";
  const LEGACY_TOKEN = "legacy-session-token";
  const adminActor = {
    sessionId: "session_admin",
    sessionExpiresAt: "2026-09-01T00:00:00.000Z",
    user: { id: "user_admin" },
    memberships: [],
    modules: { worship: false, rooms: false },
    isAppAdmin: true,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {},
  };
  const memberActor = { ...adminActor, sessionId: "session_member", user: { id: "user_member" }, isAppAdmin: false };
  let actorFromSessionToken: ReturnType<typeof vi.fn>;
  let renewSessionIfNeeded: ReturnType<typeof vi.fn>;
  let privatePilotActorForRequest: ReturnType<typeof vi.fn>;
  let beginIdempotentMutation: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    actorFromSessionToken = vi.fn(async (token?: string) => token ? adminActor : null);
    renewSessionIfNeeded = vi.fn(async () => undefined);
    privatePilotActorForRequest = vi.fn(async () => null);
    beginIdempotentMutation = vi.fn(async () => ({ kind: "reserved", id: "reservation" }));
    vi.doMock("./service", () => ({ actorFromSessionToken, renewSessionIfNeeded }));
    vi.doMock("./private-pilot", () => ({
      privatePilotActorForRequest,
      PRIVATE_PILOT_SESSION_ID: "ses_private_pilot",
    }));
    vi.doMock("./idempotency", () => ({
      beginIdempotentMutation,
      completeIdempotentMutation: vi.fn(async () => undefined),
      failIdempotentMutation: vi.fn(async () => undefined),
    }));
  });

  afterEach(() => {
    vi.doUnmock("./service");
    vi.doUnmock("./private-pilot");
    vi.doUnmock("./idempotency");
    vi.resetModules();
  });

  it("allows a current-session app administrator and never calls private pilot", async () => {
    const http = await import("./http");
    const handler = vi.fn(async () => http.json({ ok: true }));
    const route = http.partnerAdminRoute(handler, { write: true });
    const response = await route(new NextRequest("https://lvzion.example/api/partner/admin/modules", {
      method: "POST",
      headers: {
        cookie: `${http.PARTNER_SESSION_COOKIE}=${CURRENT_TOKEN}`,
        "idempotency-key": "admin-success",
      },
    }));
    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
    expect(actorFromSessionToken).toHaveBeenCalledWith(CURRENT_TOKEN);
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
  });

  it("does not replay admin writes through the legacy key-only wrapper", async () => {
    const http = await import("./http");
    const handler = vi.fn(async (req: NextRequest) => {
      const body = await req.json() as { value: string };
      return http.json({ ok: true, value: body.value }, 201);
    });
    const route = http.partnerAdminRoute(handler, { write: true });
    const request = (value: string) => new NextRequest(
      "https://lvzion.example/api/partner/admin/modules",
      {
        method: "POST",
        headers: {
          cookie: `${http.PARTNER_SESSION_COOKIE}=${CURRENT_TOKEN}`,
          "content-type": "application/json",
          "idempotency-key": "admin-reused-key",
        },
        body: JSON.stringify({ value }),
      },
    );

    const first = await route(request("A"));
    const second = await route(request("B"));

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    await expect(first.json()).resolves.toEqual({ ok: true, value: "A" });
    await expect(second.json()).resolves.toEqual({ ok: true, value: "B" });
    expect(handler).toHaveBeenCalledTimes(2);
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
  });

  it("retains the legacy idempotency wrapper for ordinary writes", async () => {
    beginIdempotentMutation.mockResolvedValue({
      kind: "completed",
      response: { ok: true, source: "legacy" },
      responseStatus: 201,
    });
    const http = await import("./http");
    const handler = vi.fn(async () => http.json({ shouldNotRun: true }, 201));
    const route = http.partnerRoute(handler, { auth: true, write: true });
    const response = await route(new NextRequest("https://lvzion.example/api/partner/modules", {
      method: "POST",
      headers: {
        cookie: `${http.PARTNER_SESSION_COOKIE}=${CURRENT_TOKEN}`,
        "idempotency-key": "ordinary-reused-key",
      },
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, source: "legacy" });
    expect(handler).not.toHaveBeenCalled();
    expect(beginIdempotentMutation).toHaveBeenCalledOnce();
  });

  it("renews the current session cookie without consulting a legacy cookie", async () => {
    renewSessionIfNeeded.mockResolvedValue("2026-10-01T00:00:00.000Z");
    const http = await import("./http");
    const route = http.partnerAdminRoute(async () => http.json({ ok: true }));
    const response = await route(new NextRequest("https://lvzion.example/api/partner/admin/modules", {
      headers: {
        cookie: `${http.PARTNER_SESSION_COOKIE}=${CURRENT_TOKEN}; ${http.PARTNER_LEGACY_SESSION_COOKIE}=${LEGACY_TOKEN}`,
      },
    }));
    expect(response.status).toBe(200);
    expect(renewSessionIfNeeded).toHaveBeenCalledWith(adminActor, CURRENT_TOKEN);
    expect(response.cookies.get(http.PARTNER_SESSION_COOKIE)?.value).toBe(CURRENT_TOKEN);
    expect(response.cookies.get(http.PARTNER_LEGACY_SESSION_COOKIE)).toBeUndefined();
  });

  it("returns admin_required before idempotency or handler work for a current member", async () => {
    actorFromSessionToken.mockResolvedValue(memberActor);
    const http = await import("./http");
    const handler = vi.fn(async () => http.json({ ok: true }));
    const route = http.partnerAdminRoute(handler, { write: true });
    const response = await route(new NextRequest("https://lvzion.example/api/partner/admin/modules", {
      method: "POST",
      headers: {
        cookie: `${http.PARTNER_SESSION_COOKIE}=${CURRENT_TOKEN}`,
        "idempotency-key": "blocked-before-reservation",
      },
    }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "admin_required" } });
    expect(handler).not.toHaveBeenCalled();
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", ""],
    ["legacy-only", `${"__Host-preaching_partner_session"}=${LEGACY_TOKEN}`],
  ])("returns unauthenticated for %s strict admin calls", async (_label, cookie) => {
    const http = await import("./http");
    const handler = vi.fn(async () => http.json({ ok: true }));
    const route = http.partnerAdminRoute(handler);
    const response = await route(new NextRequest("https://lvzion.example/api/partner/admin/modules", {
      headers: cookie ? { cookie } : undefined,
    }));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not accept private-pilot-only authority for strict admin calls", async () => {
    privatePilotActorForRequest.mockResolvedValue(adminActor);
    const http = await import("./http");
    const handler = vi.fn(async () => http.json({ ok: true }));
    const response = await http.partnerAdminRoute(handler)(new NextRequest(
      "https://lvzion.example/api/partner/admin/modules",
    ));
    expect(response.status).toBe(401);
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("never treats the support-mode cookie as authentication", async () => {
    const http = await import("./http");
    const handler = vi.fn(async () => http.json({ ok: true }));
    const response = await http.partnerAdminRoute(handler)(new NextRequest(
      "https://lvzion.example/api/partner/admin/support-sessions/home",
      { headers: { cookie: `${http.PARTNER_SUPPORT_SESSION_COOKIE}=support-token-only` } },
    ));
    // Support mode is an extra credential on top of a current administrator
    // session, never a way to become one.
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
    expect(handler).not.toHaveBeenCalled();
    expect(actorFromSessionToken).not.toHaveBeenCalled();
  });

  it("reads the support credential only from its own cookie", async () => {
    const http = await import("./http");
    const withCookie = new NextRequest("https://lvzion.example/api/partner/admin/support-sessions/home", {
      headers: { cookie: `${http.PARTNER_SUPPORT_SESSION_COOKIE}=support-token` },
    });
    expect(http.supportSessionTokenFromRequest(withCookie)).toBe("support-token");
    // Not from a query string, not from a header, not from the session cookie.
    const fromUrl = new NextRequest(
      "https://lvzion.example/api/partner/admin/support-sessions/home?support=support-token",
      { headers: { "x-support-token": "support-token", cookie: `${http.PARTNER_SESSION_COOKIE}=session-token` } },
    );
    expect(http.supportSessionTokenFromRequest(fromUrl)).toBeUndefined();
  });

  it("issues and clears the support credential as a strict host-only cookie", async () => {
    const http = await import("./http");
    const { NextResponse } = await import("next/server");
    const issued = NextResponse.json({ ok: true });
    http.setPartnerSupportSessionCookie(issued, "support-token", "2099-01-01T00:15:00.000Z");
    expect(issued.cookies.get(http.PARTNER_SUPPORT_SESSION_COOKIE)).toMatchObject({
      value: "support-token",
      httpOnly: true,
      sameSite: "strict",
      secure: true,
      path: "/",
    });
    const cleared = NextResponse.json({ ok: true });
    http.setPartnerSupportSessionCookie(cleared, "support-token", "2099-01-01T00:15:00.000Z");
    http.clearPartnerSupportSessionCookie(cleared);
    expect(cleared.cookies.get(http.PARTNER_SUPPORT_SESSION_COOKIE)?.value).toBe("");
    // Signing out drops the support credential with the session it rode on.
    const signedOut = NextResponse.json({ ok: true });
    http.setPartnerSupportSessionCookie(signedOut, "support-token", "2099-01-01T00:15:00.000Z");
    http.clearPartnerSessionCookie(signedOut);
    expect(signedOut.cookies.get(http.PARTNER_SUPPORT_SESSION_COOKIE)?.value).toBe("");
    expect(signedOut.cookies.get(http.PARTNER_SESSION_COOKIE)?.value).toBe("");
    expect(signedOut.cookies.get(http.PARTNER_LEGACY_SESSION_COOKIE)?.value).toBe("");
  });

  it("retires a current-session route without parsing the body or reserving idempotency", async () => {
    const http = await import("./http");
    const handler = vi.fn(async () => http.json({
      error: { code: "permanent_deletion_retired" },
    }, 410));
    const route = http.partnerCurrentSessionRoute(handler, { write: true });
    const response = await route(new NextRequest("https://lvzion.example/api/partner/organization/delete", {
      method: "DELETE",
      headers: {
        cookie: `${http.PARTNER_SESSION_COOKIE}=${CURRENT_TOKEN}`,
        "content-type": "application/json",
        "idempotency-key": "retired-route",
      },
      body: "not-json",
    }));
    expect(response.status).toBe(410);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "permanent_deletion_retired" },
    });
    expect(handler).toHaveBeenCalledOnce();
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
    expect(renewSessionIfNeeded).not.toHaveBeenCalled();
  });
});
