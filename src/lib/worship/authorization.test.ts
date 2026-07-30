import { describe, expect, it } from "vitest";

import {
  canCoordinateDepartment,
  canViewDepartmentSensitiveData,
  deriveWorshipCapabilities,
  requireDepartmentCoordinator,
  requirePublishedScheduleAccess,
} from "./authorization";
import type { WorshipAuthorizationSnapshot } from "./types";

const at = "2026-07-29T12:00:00.000Z";

function snapshot(
  overrides: Partial<WorshipAuthorizationSnapshot> = {},
): WorshipAuthorizationSnapshot {
  return {
    userId: "usr_member",
    active: true,
    isAppAdmin: false,
    hasActivePasskey: false,
    lastAuthenticatedAt: null,
    memberships: [{
      id: "wmem_1",
      departmentId: "wdep_worship",
      role: "member",
      rosterEntryId: "wrost_1",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
    }],
    ...overrides,
  };
}

describe("Worship Duty authorization", () => {
  it("lets every active department member view the private published schedule", () => {
    const capabilities = deriveWorshipCapabilities(snapshot(), at);
    expect(capabilities.accountRole).toBe("member");
    expect(capabilities.canViewPublishedSchedule).toBe(true);
    expect(() => requirePublishedScheduleAccess(capabilities)).not.toThrow();
    expect(canViewDepartmentSensitiveData(
      capabilities,
      "wdep_worship",
      "usr_member",
    )).toBe(true);
    expect(canViewDepartmentSensitiveData(
      capabilities,
      "wdep_worship",
      "usr_other",
    )).toBe(false);
  });

  it("requires a passkey before a coordinator receives write authority", () => {
    const withoutPasskey = deriveWorshipCapabilities(snapshot({
      memberships: [{
        ...snapshot().memberships[0],
        role: "coordinator",
      }],
    }), at);
    expect(canCoordinateDepartment(withoutPasskey, "wdep_worship")).toBe(true);
    expect(() =>
      requireDepartmentCoordinator(withoutPasskey, "wdep_worship"),
    ).toThrowError(/passkey/i);

    const withPasskey = deriveWorshipCapabilities(snapshot({
      hasActivePasskey: true,
      memberships: [{
        ...snapshot().memberships[0],
        role: "coordinator",
      }],
    }), at);
    expect(() =>
      requireDepartmentCoordinator(withPasskey, "wdep_worship"),
    ).not.toThrow();
  });

  it("supports several department memberships without crossing coordinator scope", () => {
    const capabilities = deriveWorshipCapabilities(snapshot({
      hasActivePasskey: true,
      memberships: [
        {
          ...snapshot().memberships[0],
          role: "coordinator",
        },
        {
          ...snapshot().memberships[0],
          id: "wmem_2",
          departmentId: "wdep_media",
          rosterEntryId: "wrost_2",
          role: "member",
        },
      ],
    }), at);
    expect(capabilities.departmentIds).toEqual([
      "wdep_media",
      "wdep_worship",
    ]);
    expect(capabilities.coordinatedDepartmentIds).toEqual(["wdep_worship"]);
    expect(canCoordinateDepartment(capabilities, "wdep_worship")).toBe(true);
    expect(canCoordinateDepartment(capabilities, "wdep_media")).toBe(false);
  });

  it("gives shared app administrators organization scope but still requires a passkey", () => {
    const withoutPasskey = deriveWorshipCapabilities(snapshot({
      isAppAdmin: true,
      memberships: [],
    }), at);
    expect(withoutPasskey.accountRole).toBe("admin");
    expect(withoutPasskey.canManageOrganization).toBe(true);
    expect(withoutPasskey.privilegedPasskeySatisfied).toBe(false);

    const withPasskey = deriveWorshipCapabilities(snapshot({
      isAppAdmin: true,
      hasActivePasskey: true,
      memberships: [],
    }), at);
    expect(canCoordinateDepartment(withPasskey, "any_department")).toBe(true);
    expect(withPasskey.canViewPublishedSchedule).toBe(true);
  });

  it("fails closed for inactive and ended membership records", () => {
    const inactive = deriveWorshipCapabilities(snapshot({ active: false }), at);
    expect(inactive.canViewPublishedSchedule).toBe(false);
    expect(() => requirePublishedScheduleAccess(inactive)).toThrow();

    const ended = deriveWorshipCapabilities(snapshot({
      memberships: [{
        ...snapshot().memberships[0],
        endedAt: "2026-07-01T00:00:00.000Z",
      }],
    }), at);
    expect(ended.departmentIds).toEqual([]);
    expect(ended.canViewPublishedSchedule).toBe(false);
  });
});
