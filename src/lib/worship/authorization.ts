import type {
  WorshipAuthorizationSnapshot,
  WorshipCapabilities,
} from "./types";
import { WorshipDataError } from "./types";

function isActive(startedAt: string, endedAt: string | null, at: string): boolean {
  return startedAt <= at && (endedAt === null || endedAt > at);
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

export function deriveWorshipCapabilities(
  snapshot: WorshipAuthorizationSnapshot,
  at: string,
): WorshipCapabilities {
  const memberships = snapshot.active
    ? snapshot.memberships.filter((membership) =>
        isActive(membership.startedAt, membership.endedAt, at),
      )
    : [];
  const departmentIds = unique(
    memberships.map((membership) => membership.departmentId),
  );
  const coordinatedDepartmentIds = unique(
    memberships
      .filter((membership) => membership.role === "coordinator")
      .map((membership) => membership.departmentId),
  );
  const accountRole = snapshot.isAppAdmin
    ? "admin"
    : coordinatedDepartmentIds.length > 0
      ? "coordinator"
      : "member";
  const isPrivileged = accountRole === "admin" || accountRole === "coordinator";

  return {
    userId: snapshot.userId,
    accountRole,
    departmentIds,
    coordinatedDepartmentIds,
    canViewPublishedSchedule: snapshot.active && (snapshot.isAppAdmin || departmentIds.length > 0),
    canManageOrganization: snapshot.active && snapshot.isAppAdmin,
    privilegedPasskeySatisfied: !isPrivileged || snapshot.hasActivePasskey,
  };
}

export function canCoordinateDepartment(
  capabilities: WorshipCapabilities,
  departmentId: string,
): boolean {
  return (
    capabilities.canManageOrganization ||
    capabilities.coordinatedDepartmentIds.includes(departmentId)
  );
}

export function canViewDepartmentSensitiveData(
  capabilities: WorshipCapabilities,
  departmentId: string,
  subjectUserId: string | null,
): boolean {
  return (
    subjectUserId === capabilities.userId ||
    canCoordinateDepartment(capabilities, departmentId)
  );
}

export function requirePublishedScheduleAccess(
  capabilities: WorshipCapabilities,
): void {
  if (!capabilities.canViewPublishedSchedule) {
    throw new WorshipDataError(
      "forbidden",
      "A current LV Zion account is required to view the worship schedule.",
      403,
    );
  }
}

export function requireDepartmentCoordinator(
  capabilities: WorshipCapabilities,
  departmentId: string,
): void {
  if (!canCoordinateDepartment(capabilities, departmentId)) {
    throw new WorshipDataError(
      "forbidden",
      "You do not coordinate this department.",
      403,
    );
  }
  if (!capabilities.privilegedPasskeySatisfied) {
    throw new WorshipDataError(
      "passkey_required",
      "Set up a passkey before managing worship duties.",
      403,
    );
  }
}

export function requireWorshipAdmin(
  capabilities: WorshipCapabilities,
): void {
  if (!capabilities.canManageOrganization) {
    throw new WorshipDataError(
      "forbidden",
      "Administrator access is required.",
      403,
    );
  }
  if (!capabilities.privilegedPasskeySatisfied) {
    throw new WorshipDataError(
      "passkey_required",
      "Set up a passkey before managing worship settings.",
      403,
    );
  }
}
