import { describe, expect, it } from "vitest";
import { safePartnerReturnTo } from "./navigation";

describe("safe Partner return paths", () => {
  it("keeps authenticated Partner destinations", () => {
    expect(safePartnerReturnTo("/partner/contacts?view=follow_up"))
      .toBe("/partner/contacts?view=follow_up");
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
      expect(safePartnerReturnTo(value)).toBe("/partner");
    }
  });
});
