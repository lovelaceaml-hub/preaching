import { describe, expect, it } from "vitest";
import { partnerAccessPathFor, safePartnerReturnTo } from "./navigation";

describe("safe Partner return paths", () => {
  it("uses the shared LV Zion hub when no destination was requested", () => {
    expect(safePartnerReturnTo(null)).toBe("/");
    expect(safePartnerReturnTo(undefined)).toBe("/");
  });

  it("carries a protected Companion destination through sign-in", () => {
    const accessPath = partnerAccessPathFor("/partner/contacts?view=follow_up");
    expect(accessPath).toBe(
      "/partner/access?returnTo=%2Fpartner%2Fcontacts%3Fview%3Dfollow_up",
    );
    const requestedReturnTo = new URL(accessPath, "https://lvzion.vercel.app")
      .searchParams.get("returnTo");
    expect(safePartnerReturnTo(requestedReturnTo))
      .toBe("/partner/contacts?view=follow_up");
  });

  it("keeps authenticated Partner destinations", () => {
    expect(safePartnerReturnTo("/partner/contacts?view=follow_up"))
      .toBe("/partner/contacts?view=follow_up");
  });

  it("returns members to the shared LV Zion hub or Worship Duty", () => {
    expect(safePartnerReturnTo("/")).toBe("/");
    expect(safePartnerReturnTo("/worship")).toBe("/worship");
    expect(safePartnerReturnTo("/worship?from=2026-08-01"))
      .toBe("/worship?from=2026-08-01");
  });

  it("rejects sign-in, recovery, join, external, and lookalike destinations", () => {
    for (const value of [
      "/partner/access",
      "/partner/access?returnTo=/partner/access",
      "/partner/recover/private",
      "/partner/join/private",
      "/partner/join-group/private",
      "/partner/join-request/private",
      "/partner-elsewhere",
      "https://example.org/partner",
    ]) {
      expect(safePartnerReturnTo(value)).toBe("/");
    }
  });
});
