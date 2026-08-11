import { describe, expect, it } from "vitest";

import { worshipServiceChronologyKey } from "./MemberWorshipDutyApp";

describe("member Worship Duty chronology", () => {
  it("treats a later service on the same date as a later duty", () => {
    const morning = worshipServiceChronologyKey({
      serviceDate: "2026-08-15",
      localStartTime: "09:00:00",
    });
    const afternoon = worshipServiceChronologyKey({
      serviceDate: "2026-08-15",
      localStartTime: "14:30:00",
    });
    expect(afternoon > morning).toBe(true);
  });
});
