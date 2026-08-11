import { describe, expect, it } from "vitest";

import {
  canCoordinateDepartment,
  canViewDepartmentSensitiveData,
  deriveWorshipCapabilities,
  canEditSongPlan,
  canViewSavedSongDrafts,
  requireDepartmentCoordinator,
  requirePublishedScheduleAccess,
  requireSelfOrWorshipAdmin,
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

  it("gives a coordinator write authority on their own department, and nowhere else", () => {
    // Until 2026-08-07 this also demanded a registered passkey. Under simple
    // sign-in the department appointment IS the authority — no second factor
    // and no passkey enrollment stands between a coordinator and their own
    // department (Anthony's explicit, risk-stated decision).
    const coordinator = deriveWorshipCapabilities(snapshot({
      memberships: [{
        ...snapshot().memberships[0],
        role: "coordinator",
      }],
    }), at);
    expect(canCoordinateDepartment(coordinator, "wdep_worship")).toBe(true);
    expect(() =>
      requireDepartmentCoordinator(coordinator, "wdep_worship"),
    ).not.toThrow();
    expect(() =>
      requireDepartmentCoordinator(coordinator, "wdep_media"),
    ).toThrowError(/do not coordinate/i);
  });

  it("supports several department memberships without crossing coordinator scope", () => {
    const capabilities = deriveWorshipCapabilities(snapshot({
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

  it("gives shared app administrators organization scope across every department", () => {
    const admin = deriveWorshipCapabilities(snapshot({
      isAppAdmin: true,
      memberships: [],
    }), at);
    expect(admin.accountRole).toBe("admin");
    expect(admin.canManageOrganization).toBe(true);
    expect(canCoordinateDepartment(admin, "any_department")).toBe(true);
    expect(admin.canViewPublishedSchedule).toBe(true);
    expect(() =>
      requireDepartmentCoordinator(admin, "any_department"),
    ).not.toThrow();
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

  it("separates saved-song viewing from Presider/coordinator editing", () => {
    const member = deriveWorshipCapabilities(snapshot(), at);
    expect(
      canViewSavedSongDrafts(member, "wdep_worship", []),
    ).toBe(true);
    expect(
      canEditSongPlan(member, "wdep_worship", "usr_member"),
    ).toBe(true);
    expect(
      canEditSongPlan(member, "wdep_worship", "usr_other"),
    ).toBe(false);

    const allowlistedViewer = deriveWorshipCapabilities(snapshot({
      memberships: [{
        ...snapshot().memberships[0],
        departmentId: "wdep_audio",
      }],
    }), at);
    expect(
      canViewSavedSongDrafts(
        allowlistedViewer,
        "wdep_worship",
        ["wdep_audio"],
      ),
    ).toBe(true);
    expect(
      canEditSongPlan(allowlistedViewer, "wdep_worship", null),
    ).toBe(false);
  });

  it("keeps member preferences self-only while administrators can assist", () => {
    const member = deriveWorshipCapabilities(snapshot(), at);
    expect(() =>
      requireSelfOrWorshipAdmin(member, "usr_member"),
    ).not.toThrow();
    expect(() =>
      requireSelfOrWorshipAdmin(member, "usr_other"),
    ).toThrowError(/only your own/i);

    const admin = deriveWorshipCapabilities(
      snapshot({ isAppAdmin: true, memberships: [] }),
      at,
    );
    expect(() =>
      requireSelfOrWorshipAdmin(admin, "usr_other"),
    ).not.toThrow();
  });
});
