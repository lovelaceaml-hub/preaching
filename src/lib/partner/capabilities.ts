export const GLOBAL_PARTNER_ROLES = ["app_admin", "overseer", "assistant_overseer"] as const;
export type GlobalPartnerRole = (typeof GLOBAL_PARTNER_ROLES)[number];

export const SCOPED_PARTNER_ROLES = ["group_leader", "unit_leader"] as const;
export type ScopedPartnerRole = (typeof SCOPED_PARTNER_ROLES)[number];

export interface RosterPlacementGrant {
  id: string;
  userId: string;
  ageGroupId: string;
  groupId: string;
  unitId: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface ScopedRoleGrant {
  id: string;
  userId: string;
  role: ScopedPartnerRole;
  ageGroupId: string;
  groupId: string;
  unitId: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface GlobalRoleGrant {
  id: string;
  userId: string;
  role: GlobalPartnerRole;
  supervisingOverseerAppointmentId: string | null;
  /** Must be set by the repository after validating the active supervisor row. */
  supervisionActive: boolean;
  startedAt: string;
  endedAt: string | null;
}

export interface AuthorizationSnapshot {
  userId: string;
  rosterPlacements: readonly RosterPlacementGrant[];
  scopedRoles: readonly ScopedRoleGrant[];
  globalRoles: readonly GlobalRoleGrant[];
}

export interface ScopeGrant {
  all: boolean;
  ageGroupIds: readonly string[];
}

export interface PartnerCapabilities {
  userId: string;
  activeRosterPlacement: RosterPlacementGrant | null;
  activeScopedRoles: readonly ScopedRoleGrant[];
  activeGlobalRoles: readonly GlobalRoleGrant[];
  viewPublished: ScopeGrant;
  viewDraftAndAvailability: ScopeGrant;
  scheduleDrafts: ScopeGrant;
  publish: ScopeGrant;
  recordAvailabilityForOthers: ScopeGrant;
  manageUnitsInGroupIds: readonly string[];
  inviteIntoGroupIds: readonly string[];
  inviteIntoUnitIds: readonly string[];
  issueRecoveryInGroupIds: readonly string[];
  issueRecoveryInUnitIds: readonly string[];
  canManageAllOrganization: boolean;
  canManageGlobalAppointments: boolean;
  canInviteGlobally: boolean;
  canIssueRecoveryGlobally: boolean;
  canViewPhoneNumbers: boolean;
  canViewFullAudit: boolean;
  canViewGlobalSchedulingAudit: boolean;
}

function isActive(startedAt: string, endedAt: string | null, at: string): boolean {
  return startedAt <= at && (endedAt === null || endedAt > at);
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function scoped(all: boolean, ageGroupIds: readonly string[]): ScopeGrant {
  return { all, ageGroupIds: all ? [] : unique(ageGroupIds) };
}

export function scopeAllows(scope: ScopeGrant, ageGroupId: string): boolean {
  return scope.all || scope.ageGroupIds.includes(ageGroupId);
}

export function derivePartnerCapabilities(
  snapshot: AuthorizationSnapshot,
  at: string,
): PartnerCapabilities {
  const placements = snapshot.rosterPlacements.filter(
    (placement) =>
      placement.userId === snapshot.userId &&
      isActive(placement.startedAt, placement.endedAt, at),
  );
  if (placements.length > 1) {
    throw new Error("Authorization snapshot contains multiple active roster placements.");
  }

  const placement = placements[0] ?? null;
  const scopedRoles = snapshot.scopedRoles.filter((grant) => {
    if (
      grant.userId !== snapshot.userId ||
      !isActive(grant.startedAt, grant.endedAt, at) ||
      placement === null ||
      placement.ageGroupId !== grant.ageGroupId ||
      placement.groupId !== grant.groupId
    ) {
      return false;
    }
    return grant.role === "group_leader" || placement.unitId === grant.unitId;
  });
  const globalRoles = snapshot.globalRoles.filter(
    (grant) =>
      grant.userId === snapshot.userId &&
      isActive(grant.startedAt, grant.endedAt, at) &&
      (grant.role !== "assistant_overseer" ||
        (grant.supervisingOverseerAppointmentId !== null && grant.supervisionActive)),
  );

  const hasAdmin = globalRoles.some((grant) => grant.role === "app_admin");
  const hasGlobalScheduler = globalRoles.some(
    (grant) => grant.role === "overseer" || grant.role === "assistant_overseer",
  );
  const scopedAgeGroups = unique(scopedRoles.map((grant) => grant.ageGroupId));
  const groupLeaderAgeGroups = unique(
    scopedRoles.filter((grant) => grant.role === "group_leader").map((grant) => grant.ageGroupId),
  );
  const ownAgeGroups = unique(placements.map((placement) => placement.ageGroupId));
  const availabilityAll = hasAdmin || hasGlobalScheduler;

  const groupLeaderGroups = unique(
    scopedRoles.filter((grant) => grant.role === "group_leader").map((grant) => grant.groupId),
  );
  const unitLeaderUnits = unique(
    scopedRoles
      .filter((grant) => grant.role === "unit_leader" && grant.unitId !== null)
      .map((grant) => grant.unitId as string),
  );

  return {
    userId: snapshot.userId,
    activeRosterPlacement: placements[0] ?? null,
    activeScopedRoles: scopedRoles,
    activeGlobalRoles: globalRoles,
    viewPublished: scoped(hasAdmin || hasGlobalScheduler, [...ownAgeGroups, ...scopedAgeGroups]),
    viewDraftAndAvailability: scoped(availabilityAll, scopedAgeGroups),
    scheduleDrafts: scoped(hasGlobalScheduler, scopedAgeGroups),
    publish: scoped(hasGlobalScheduler, groupLeaderAgeGroups),
    recordAvailabilityForOthers: scoped(availabilityAll, scopedAgeGroups),
    manageUnitsInGroupIds: groupLeaderGroups,
    inviteIntoGroupIds: groupLeaderGroups,
    inviteIntoUnitIds: unitLeaderUnits,
    issueRecoveryInGroupIds: groupLeaderGroups,
    issueRecoveryInUnitIds: [],
    canManageAllOrganization: hasAdmin,
    canManageGlobalAppointments: hasAdmin,
    canInviteGlobally: hasAdmin,
    canIssueRecoveryGlobally: hasAdmin,
    canViewPhoneNumbers: hasAdmin,
    canViewFullAudit: hasAdmin,
    canViewGlobalSchedulingAudit: hasGlobalScheduler,
  };
}

export function canRecordAvailability(
  capabilities: PartnerCapabilities,
  targetUserId: string,
  targetAgeGroupId: string,
): boolean {
  if (targetUserId === capabilities.userId) {
    return capabilities.activeRosterPlacement?.ageGroupId === targetAgeGroupId;
  }
  return scopeAllows(capabilities.recordAvailabilityForOthers, targetAgeGroupId);
}

export function canScheduleAgeGroup(
  capabilities: PartnerCapabilities,
  ageGroupId: string,
): boolean {
  return scopeAllows(capabilities.scheduleDrafts, ageGroupId);
}

export function canPublishAgeGroup(
  capabilities: PartnerCapabilities,
  ageGroupId: string,
): boolean {
  return scopeAllows(capabilities.publish, ageGroupId);
}

export type PairingCandidateTier = "same_unit" | "same_group" | "other_group";

export interface PairingPlacement {
  userId: string;
  ageGroupId: string;
  groupId: string;
  unitId: string | null;
}

/**
 * "Own unit/group" is relative to the first member being paired, never the
 * operator. Returning null means the candidate must not be suggested.
 */
export function pairingCandidateTier(
  firstMember: PairingPlacement,
  candidate: PairingPlacement,
  includeOtherGroups: boolean,
): PairingCandidateTier | null {
  if (
    firstMember.userId === candidate.userId ||
    firstMember.ageGroupId !== candidate.ageGroupId
  ) {
    return null;
  }
  if (firstMember.unitId !== null && firstMember.unitId === candidate.unitId) {
    return "same_unit";
  }
  if (firstMember.groupId === candidate.groupId) return "same_group";
  return includeOtherGroups ? "other_group" : null;
}
