import { describe, expect, it } from "vitest";
import {
  COMPANION_DAY_END,
  COMPANION_DAY_START,
  COMPANION_SLOT_KEYS,
  COMPANION_WEEKDAYS,
  isCompanionTimeRange,
} from "./schedule-policy";
import { PREACHING_COUNT_GROUPS } from "./types";

describe("Preaching Companion policy", () => {
  it("offers every day from 6 AM through 10 PM in half-hour blocks", () => {
    expect(COMPANION_WEEKDAYS).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(COMPANION_DAY_START).toBe("06:00");
    expect(COMPANION_DAY_END).toBe("22:00");
    expect(COMPANION_SLOT_KEYS).toHaveLength(32);
    expect(COMPANION_SLOT_KEYS[0]).toBe("06:00");
    expect(COMPANION_SLOT_KEYS.at(-1)).toBe("21:30");
    expect(isCompanionTimeRange("06:00", "06:30")).toBe(true);
    expect(isCompanionTimeRange("21:30", "22:00")).toBe(true);
    expect(isCompanionTimeRange("05:30", "06:30")).toBe(false);
    expect(isCompanionTimeRange("21:30", "22:30")).toBe(false);
  });

  it("keeps the screenshot preaching categories and ages exactly", () => {
    expect(PREACHING_COUNT_GROUPS).toEqual([
      {
        key: "male_adult",
        label: "Male Adult",
        segments: ["20s", "30s", "40s", "50s", "60s", "70s"].map((label) => ({
          key: label,
          label,
        })),
      },
      {
        key: "female_adult",
        label: "Female Adult",
        segments: ["20s", "30s", "40s", "50s", "60s", "70s"].map((label) => ({
          key: label,
          label,
        })),
      },
      {
        key: "young_adult",
        label: "Young Adult",
        segments: [
          { key: "office_worker_m", label: "Office Worker (M)" },
          { key: "office_worker_f", label: "Office Worker (F)" },
          { key: "university_student_m", label: "Univ. Student (M)" },
          { key: "university_student_f", label: "Univ. Student (F)" },
        ],
      },
      {
        key: "student",
        label: "Student",
        segments: [
          { key: "high_school_m", label: "High Sch. Student (M)" },
          { key: "high_school_f", label: "High Sch. Student (F)" },
          { key: "middle_school_m", label: "Middle Sch. Student (M)" },
          { key: "middle_school_f", label: "Middle Sch. Student (F)" },
        ],
      },
    ]);
  });
});
