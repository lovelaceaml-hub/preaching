import { describe, expect, it } from "vitest";

import { deriveWorshipCapabilities } from "./authorization";
import {
  DEFAULT_WORSHIP_MEMBER_PREFERENCES,
  DEFAULT_WORSHIP_ORGANIZATION_SETTINGS,
  effectiveWorshipFeatureAccess,
  preferencesWhenAlertsEnabled,
  requireWorshipSettingsAuthority,
  validateReminderOffsets,
} from "./settings";
import type { WorshipAuthorizationSnapshot } from "./types";

function capabilities(role: "member" | "coordinator" | "admin") {
  const snapshot: WorshipAuthorizationSnapshot = {
    userId: "usr_self",
    active: true,
    isAppAdmin: role === "admin",
    lastAuthenticatedAt: null,
    memberships:
      role === "admin"
        ? []
        : [{
            id: "wmem_self",
            departmentId: "wdep_worship",
            role: role === "coordinator" ? "coordinator" : "member",
            rosterEntryId: "wrost_self",
            startedAt: "2026-01-01T00:00:00.000Z",
            endedAt: null,
          }],
  };
  return deriveWorshipCapabilities(snapshot, "2026-08-10T12:00:00.000Z");
}

describe("Worship settings hierarchy", () => {
  it("turns every alert category on with the 24-hour and 2-hour defaults", () => {
    expect(
      preferencesWhenAlertsEnabled(DEFAULT_WORSHIP_MEMBER_PREFERENCES),
    ).toMatchObject({
      alertsEnabled: true,
      assignmentAlertsEnabled: true,
      timedRemindersEnabled: true,
      changeRequestUpdatesEnabled: true,
      reminderOffsetsMinutes: [1440, 120],
    });
  });

  it("keeps organization switches above member preferences", () => {
    const access = effectiveWorshipFeatureAccess({
      organization: {
        ...DEFAULT_WORSHIP_ORGANIZATION_SETTINGS,
        alertsEnabled: false,
        calendarEnabled: false,
      },
      member: {
        ...preferencesWhenAlertsEnabled(DEFAULT_WORSHIP_MEMBER_PREFERENCES),
        calendarFeedActive: true,
      },
    });
    expect(access.assignmentAlerts).toBe(false);
    expect(access.timedReminders).toBe(false);
    expect(access.calendar).toBe(false);
    expect(access.permanentSafeguards).toContain("authorization");
  });

  it("enforces organization, department, and self preference authority", () => {
    expect(() =>
      requireWorshipSettingsAuthority(capabilities("member"), {
        type: "organization",
      }),
    ).toThrow(/Administrator/i);
    expect(() =>
      requireWorshipSettingsAuthority(capabilities("coordinator"), {
        type: "department",
        departmentId: "wdep_worship",
      }),
    ).not.toThrow();
    expect(() =>
      requireWorshipSettingsAuthority(capabilities("coordinator"), {
        type: "department",
        departmentId: "wdep_other",
      }),
    ).toThrow(/do not coordinate/i);
    expect(() =>
      requireWorshipSettingsAuthority(capabilities("member"), {
        type: "member",
        userId: "usr_other",
      }),
    ).toThrow(/only your own/i);
  });

  it("normalizes exact early reminder timings and rejects unsafe bounds", () => {
    expect(validateReminderOffsets([120, 1440, 120])).toEqual([1440, 120]);
    expect(() => validateReminderOffsets([0])).toThrow(/one minute/i);
    expect(() => validateReminderOffsets([20_000])).toThrow(/seven days/i);
  });
});
