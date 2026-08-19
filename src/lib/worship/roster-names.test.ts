import { describe, expect, it } from "vitest";

import { canonicalWorshipRosterDisplayName } from "./roster-names";

describe("linked Worship roster names", () => {
  it("uses the exact linked account display name", () => {
    expect(
      canonicalWorshipRosterDisplayName("B. Anthony", "Anthony Lovelace"),
    ).toBe("Anthony Lovelace");
  });

  it("keeps an unlinked source label unchanged", () => {
    expect(canonicalWorshipRosterDisplayName("B. Gio", null)).toBe("B. Gio");
  });

  it("does not treat a blank account name as a usable identity", () => {
    expect(canonicalWorshipRosterDisplayName("S. Martha", "   ")).toBe(
      "S. Martha",
    );
  });
});
