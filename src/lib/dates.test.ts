import { describe, expect, it } from "vitest";
import { addDays, formatDate, isPreachingDay, isValidDate, lasVegasDate } from "./dates";
import { currentWeekStart, planningWeekStart } from "@/components/partner/schedule/partner-client";

describe("calendar boundaries", () => {
  it("rejects nonexistent calendar dates instead of accepting JavaScript normalization", () => {
    expect(isValidDate("2026-02-29")).toBe(false);
    expect(isValidDate("2026-02-30")).toBe(false);
    expect(isValidDate("2026-04-31")).toBe(false);
    expect(isValidDate("2028-02-29")).toBe(true);
  });

  it("calculates and displays calendar dates independently of the host timezone", () => {
    expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(isPreachingDay("2026-03-09")).toBe(true);
    expect(formatDate("2026-03-09", "en")).toBe("Mon, Mar 9");
  });

  it("uses Las Vegas midnight across the daylight saving transition", () => {
    expect(lasVegasDate(new Date("2026-03-08T07:59:59Z"))).toBe("2026-03-07");
    expect(lasVegasDate(new Date("2026-03-08T08:00:00Z"))).toBe("2026-03-08");
    expect(lasVegasDate(new Date("2026-03-09T07:00:00Z"))).toBe("2026-03-09");
  });

  it("opens the upcoming planning week on Friday through Sunday", () => {
    expect(planningWeekStart(new Date("2026-07-24T19:00:00Z"))).toBe("2026-07-27");
    expect(planningWeekStart(new Date("2026-07-25T19:00:00Z"))).toBe("2026-07-27");
    expect(planningWeekStart(new Date("2026-07-26T19:00:00Z"))).toBe("2026-07-27");
  });

  it("keeps the current Monday through Thursday planning week", () => {
    expect(planningWeekStart(new Date("2026-07-27T19:00:00Z"))).toBe("2026-07-27");
    expect(planningWeekStart(new Date("2026-07-30T19:00:00Z"))).toBe("2026-07-27");
  });

  it("keeps the actual current week available for same-day preaching", () => {
    expect(currentWeekStart(new Date("2026-07-24T19:00:00Z"))).toBe("2026-07-20");
    expect(currentWeekStart(new Date("2026-07-25T19:00:00Z"))).toBe("2026-07-20");
    expect(currentWeekStart(new Date("2026-07-26T19:00:00Z"))).toBe("2026-07-20");
  });
});
