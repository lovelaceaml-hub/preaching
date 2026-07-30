import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  companionPilotAgeGroupId,
  isCompanionConfinedToPilot,
  isCompanionPilotAgeGroup,
  requireCompanionPilotAgeGroup,
} from "./companion-access";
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

describe("Preaching Companion age-group scope", () => {
  const pilotAgeGroupId = "age_11111111111111111111111111111111";
  const otherAgeGroupId = "age_22222222222222222222222222222222";
  const previous = {
    enabled: process.env.PREACHING_COMPANION_ENABLED,
    pilot: process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID,
  };

  function setEnvironment(name: string, value: string | undefined): void {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  beforeEach(() => {
    process.env.PREACHING_COMPANION_ENABLED = "true";
    delete process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID;
  });

  afterEach(() => {
    setEnvironment("PREACHING_COMPANION_ENABLED", previous.enabled);
    setEnvironment("PREACHING_COMPANION_PILOT_AGE_GROUP_ID", previous.pilot);
  });

  it("opens the Companion to every age group when no pilot age group is set", () => {
    expect(isCompanionConfinedToPilot()).toBe(false);
    expect(companionPilotAgeGroupId()).toBeNull();
    expect(isCompanionPilotAgeGroup(pilotAgeGroupId)).toBe(true);
    expect(isCompanionPilotAgeGroup(otherAgeGroupId)).toBe(true);
    expect(requireCompanionPilotAgeGroup(otherAgeGroupId)).toBe(otherAgeGroupId);
  });

  it("treats a blank pilot age group the same as unset", () => {
    process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = "   ";
    expect(isCompanionConfinedToPilot()).toBe(false);
    expect(isCompanionPilotAgeGroup(otherAgeGroupId)).toBe(true);
  });

  it("still requires an age group when the Companion is open to all", () => {
    expect(isCompanionPilotAgeGroup(null)).toBe(false);
    expect(isCompanionPilotAgeGroup(undefined)).toBe(false);
    expect(isCompanionPilotAgeGroup("")).toBe(false);
    expect(() => requireCompanionPilotAgeGroup(null)).toThrow("Resource not found.");
  });

  it("confines the Companion again as soon as a pilot age group is set", () => {
    process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = pilotAgeGroupId;
    expect(isCompanionConfinedToPilot()).toBe(true);
    expect(companionPilotAgeGroupId()).toBe(pilotAgeGroupId);
    expect(isCompanionPilotAgeGroup(pilotAgeGroupId)).toBe(true);
    expect(isCompanionPilotAgeGroup(otherAgeGroupId)).toBe(false);
    expect(() => requireCompanionPilotAgeGroup(otherAgeGroupId)).toThrow(
      "Resource not found.",
    );
  });

  it("keeps a malformed pilot age group confined rather than opening to all", () => {
    process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = "age_not-a-real-id";
    expect(isCompanionConfinedToPilot()).toBe(true);
    expect(companionPilotAgeGroupId()).toBeNull();
    expect(isCompanionPilotAgeGroup(pilotAgeGroupId)).toBe(false);
    expect(isCompanionPilotAgeGroup("age_not-a-real-id")).toBe(false);
  });

  it("keeps the master flag as the kill switch in both modes", () => {
    process.env.PREACHING_COMPANION_ENABLED = "false";
    expect(isCompanionConfinedToPilot()).toBe(false);
    expect(isCompanionPilotAgeGroup(pilotAgeGroupId)).toBe(false);
    expect(isCompanionPilotAgeGroup(otherAgeGroupId)).toBe(false);

    process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID = pilotAgeGroupId;
    expect(isCompanionPilotAgeGroup(pilotAgeGroupId)).toBe(false);
    expect(() => requireCompanionPilotAgeGroup(pilotAgeGroupId)).toThrow(
      "Resource not found.",
    );
  });
});
