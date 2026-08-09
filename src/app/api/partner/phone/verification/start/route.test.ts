import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PartnerActor } from "@/lib/partner/types";

const actor = {
  sessionId: "ses_phone_boundary",
  user: { id: "usr_phone_boundary" },
  modules: { worship: false, rooms: true },
} as PartnerActor;

let rateLimit: ReturnType<typeof vi.fn>;
let startPhoneVerification: ReturnType<typeof vi.fn>;

describe("phone verification route boundary", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("@/lib/partner/service", () => ({
      actorFromSessionToken: vi.fn(async () => actor),
      renewSessionIfNeeded: vi.fn(async () => null),
    }));
    vi.doMock("@/lib/partner/private-pilot", () => ({
      privatePilotActorForRequest: vi.fn(async () => null),
    }));
    rateLimit = vi.fn();
    vi.doMock("@/lib/partner/rate-limit", () => ({
      enforceAuthRateLimit: rateLimit,
    }));
    startPhoneVerification = vi.fn();
    vi.doMock("@/lib/partner/texting", () => ({
      startPhoneVerification,
    }));
  });

  afterEach(() => {
    vi.doUnmock("@/lib/partner/service");
    vi.doUnmock("@/lib/partner/private-pilot");
    vi.doUnmock("@/lib/partner/rate-limit");
    vi.doUnmock("@/lib/partner/texting");
    vi.resetModules();
  });

  it("denies before the phone-verification rate limit or Twilio service", async () => {
    const http = await import("@/lib/partner/http");
    const { POST } = await import("./route");
    const response = await POST(new NextRequest(
      "https://lvzion.example/api/partner/phone/verification/start",
      {
        method: "POST",
        headers: {
          cookie: `${http.PARTNER_SESSION_COOKIE}=existing-session`,
        },
      },
    ));

    expect(response.status).toBe(403);
    expect(rateLimit).not.toHaveBeenCalled();
    expect(startPhoneVerification).not.toHaveBeenCalled();
  });
});
