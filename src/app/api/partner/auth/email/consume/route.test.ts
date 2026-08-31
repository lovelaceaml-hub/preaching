import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("email consume reset boundary", () => {
  let consumeEmailAuthToken: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    consumeEmailAuthToken = vi.fn(async () => ({
      purpose: "password_reset",
      session: { token: "unexpected-session", expiresAt: "2099-01-01T00:00:00.000Z" },
      authenticated: false,
      signInRequired: true,
      emailMasked: "m•••@example.com",
    }));
    vi.doMock("@/lib/partner/email-auth", () => ({ consumeEmailAuthToken }));
    vi.doMock("@/lib/partner/rate-limit", () => ({
      enforceAuthRateLimit: vi.fn(),
      recordAuthOutcome: vi.fn(),
    }));
    vi.doMock("@/lib/partner/service", () => ({
      actorFromSessionToken: vi.fn(async () => null),
      renewSessionIfNeeded: vi.fn(async () => null),
    }));
    vi.doMock("@/lib/partner/private-pilot", () => ({
      privatePilotActorForRequest: vi.fn(async () => null),
    }));
  });

  afterEach(() => {
    vi.doUnmock("@/lib/partner/email-auth");
    vi.doUnmock("@/lib/partner/rate-limit");
    vi.doUnmock("@/lib/partner/service");
    vi.doUnmock("@/lib/partner/private-pilot");
    vi.resetModules();
  });

  it("returns unauthenticated reset completion and expires both session cookies", async () => {
    const { POST } = await import("./route");
    const response = await POST(new NextRequest(
      "https://lvzion.example/api/partner/auth/email/consume",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "reset-token", password: "new-password", confirmPassword: "new-password" }),
      },
    ));

    expect(await response.json()).toMatchObject({
      purpose: "password_reset",
      authenticated: false,
      signInRequired: true,
    });
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("__Host-lv_zion_session=");
    expect(setCookie).toContain("__Host-preaching_partner_session=");
    expect(setCookie).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    expect(setCookie).not.toContain("unexpected-session");
    expect(consumeEmailAuthToken).toHaveBeenCalledOnce();
  });
});
