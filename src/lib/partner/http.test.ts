import { describe, expect, it } from "vitest";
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
