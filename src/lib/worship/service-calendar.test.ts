import { describe, expect, it } from "vitest";

import {
  addCalendarMonths,
  generateStandardWorshipServiceDrafts,
  getDefaultOneMonthWorshipRange,
  getWorshipTimelineRange,
  isSeasonalWorshipDate,
  lasVegasDate,
  lasVegasLocalDateTimeToInstant,
  validateSeasonalWindows,
} from "./service-calendar";

describe("worship service calendar", () => {
  it("derives the default planning month from the Las Vegas calendar day", () => {
    const nearUtcBoundary = new Date("2026-07-30T05:30:00.000Z");
    expect(lasVegasDate(nearUtcBoundary)).toBe("2026-07-29");
    expect(getDefaultOneMonthWorshipRange(nearUtcBoundary)).toEqual({
      startDate: "2026-07-29",
      endDateExclusive: "2026-08-29",
    });
    expect(addCalendarMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(getWorshipTimelineRange("2026-08-15")).toEqual({
      fromDate: "2026-02-01",
      throughDate: "2027-07-31",
    });
    expect(() => generateStandardWorshipServiceDrafts()).toThrow(
      "explicit Las Vegas anchor"
    );
  });

  it("uses seasonal times from Trumpets through the day before Passover", () => {
    const seasonalWindows = [{
      trumpetsDate: "2026-09-15",
      passoverDate: "2027-04-20",
    }];
    expect(isSeasonalWorshipDate("2026-09-15", seasonalWindows)).toBe(true);
    expect(isSeasonalWorshipDate("2027-04-19", seasonalWindows)).toBe(true);
    expect(isSeasonalWorshipDate("2027-04-20", seasonalWindows)).toBe(false);

    const drafts = generateStandardWorshipServiceDrafts({
      range: {
        startDate: "2027-04-17",
        endDateExclusive: "2027-04-21",
      },
      seasonalWindows,
    });
    expect(drafts.map((draft) => [
      draft.serviceDate,
      draft.slot,
      draft.localStartTime,
      draft.timeProfile,
    ])).toEqual([
      ["2027-04-17", "saturday_morning", "10:00", "seasonal"],
      ["2027-04-17", "saturday_afternoon", "14:30", "seasonal"],
      ["2027-04-17", "saturday_evening", "19:30", "seasonal"],
      ["2027-04-20", "tuesday", "20:00", "normal"],
    ]);
  });

  it("drafts only standard Tuesday and Saturday services for admin review", () => {
    const drafts = generateStandardWorshipServiceDrafts({
      range: {
        startDate: "2026-08-03",
        endDateExclusive: "2026-08-10",
      },
    });

    expect(drafts).toHaveLength(4);
    expect(drafts.map((draft) => draft.slot)).toEqual([
      "tuesday",
      "saturday_morning",
      "saturday_afternoon",
      "saturday_evening",
    ]);
    expect(drafts.every(
      (draft) =>
        draft.state === "draft" &&
        draft.review.required &&
        draft.review.status === "pending_admin_review"
    )).toBe(true);
  });

  it("converts Las Vegas wall-clock times correctly in summer and winter", () => {
    expect(lasVegasLocalDateTimeToInstant("2026-07-07", "20:00"))
      .toBe("2026-07-08T03:00:00.000Z");
    expect(lasVegasLocalDateTimeToInstant("2026-12-01", "20:00"))
      .toBe("2026-12-02T04:00:00.000Z");
  });

  it("rejects invalid and overlapping seasonal windows", () => {
    expect(() =>
      validateSeasonalWindows([{
        trumpetsDate: "2026-09-15",
        passoverDate: "2026-09-15",
      }])
    ).toThrow("before");
    expect(() =>
      validateSeasonalWindows([
        {
          trumpetsDate: "2026-09-15",
          passoverDate: "2027-04-20",
        },
        {
          trumpetsDate: "2027-04-19",
          passoverDate: "2027-10-01",
        },
      ])
    ).toThrow("overlap");
  });
});
