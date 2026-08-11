/**
 * Pure worship-duty assignment engine.
 *
 * The engine never publishes assignments. Manual entry is the default, and
 * every automatic mode returns a draft that requires an administrator review.
 * Callers must validate the latest roster/availability snapshot again before
 * saving or publishing the draft.
 */

export const WORSHIP_ASSIGNMENT_ENGINE_VERSION = "1.0.0";
export const DEFAULT_WORSHIP_ASSIGNMENT_MODE = "manual" as const;

export type WorshipAssignmentMode =
  | "manual"
  | "auto_balanced"
  | "auto_fixed"
  | "auto_cast_lots";
export type WorshipAssignmentStrategy = "balanced" | "fixed" | "cast_lots";

export type AssignmentSource = WorshipAssignmentMode;
export type AssignmentReviewStatus =
  | "not_required"
  | "pending_admin_review"
  | "approved"
  | "changes_requested";

export interface WorshipMember {
  id: string;
  /** User identity is required for the member to confirm an availability override. */
  userId: string | null;
  displayName: string;
  active?: boolean;
  assignmentCountsByRole?: Record<string, number>;
  totalAssignmentCount?: number;
  lastAssignedDate?: string | null;
  /** Stable role IDs that automatic assignment must never select. */
  blockedRoleIds?: readonly string[];
}

export interface WorshipRosterConfirmationSnapshot {
  departmentId: string;
  currentRevision: number;
  confirmedRevision: number | null;
  confirmedAt: string | null;
  isCurrent: boolean;
}

export interface WorshipRoleRequirement {
  id: string;
  label: string;
}

export interface WorshipAssignmentService {
  id: string;
  date: string;
  startTime?: string;
  requiredRoles: WorshipRoleRequirement[];
}

export interface MemberConfirmedOverride {
  confirmedByUserId: string;
  confirmedAt: string;
  reason: string;
}

export interface WorshipUnavailability {
  memberId: string;
  date: string;
  serviceId?: string;
  roleId?: string;
  override?: MemberConfirmedOverride;
}

export interface CompatibleRolePair {
  firstRoleId: string;
  secondRoleId: string;
}

export interface AssignmentSelectionInput {
  serviceId: string;
  roleId: string;
  memberId: string;
  unavailabilityOverride?: MemberConfirmedOverride;
  /** Required when a same-service double duty is not a configured pair. */
  doubleDutyReason?: string;
}

export interface WorshipAssignment extends AssignmentSelectionInput {
  source: AssignmentSource;
}

export interface AssignmentReview {
  required: boolean;
  status: AssignmentReviewStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  note: string | null;
}

export type AssignmentExclusionReason =
  | "inactive"
  | "unavailable"
  | "not_in_fixed_roster"
  | "accommodation"
  | "incompatible_double_duty";

export interface AssignmentCandidateAudit {
  memberId: string;
  rank: number;
  balance: {
    roleAssignments: number;
    totalAssignments: number;
    lastAssignedDate: string | null;
  } | null;
  lot: {
    seed: string;
    score: string;
  } | null;
}

export interface AssignmentDecisionAudit {
  serviceId: string;
  roleId: string;
  selectedMemberId: string | null;
  candidates: AssignmentCandidateAudit[];
  excluded: Array<{ memberId: string; reason: AssignmentExclusionReason }>;
}

export interface AssignmentDraftAudit {
  algorithmVersion: string;
  mode: WorshipAssignmentMode;
  seed: string | null;
  snapshotRevision: string | null;
  rosterConfirmation: WorshipRosterConfirmationSnapshot | null;
  generatedAt: string | null;
  decisions: AssignmentDecisionAudit[];
}

export interface WorshipAssignmentDraft {
  id: string;
  status: "draft";
  publishable: false;
  mode: WorshipAssignmentMode;
  assignments: WorshipAssignment[];
  unfilled: Array<{ serviceId: string; roleId: string }>;
  review: AssignmentReview;
  audit: AssignmentDraftAudit;
}

export interface CreateWorshipAssignmentDraftInput {
  services: WorshipAssignmentService[];
  members: WorshipMember[];
  mode?: WorshipAssignmentMode;
  manualAssignments?: AssignmentSelectionInput[];
  /** Existing duties seed same-service compatibility without being emitted in the new draft. */
  existingAssignments?: AssignmentSelectionInput[];
  unavailability?: WorshipUnavailability[];
  compatibleRolePairs?: CompatibleRolePair[];
  /**
   * Each role maps to an ordered list. Fixed-roster mode tries the first
   * eligible member, then the next; it never silently falls back outside it.
   */
  fixedRosterByRole?: Record<string, readonly string[]>;
  /** Required for auto_cast_lots. Stored with every lot score for later auditing. */
  seed?: string;
  snapshotRevision?: string;
  rosterConfirmation?: WorshipRosterConfirmationSnapshot;
  generatedAt?: string;
  draftId?: string;
}

export type AssignmentValidationCode =
  | "admin_review_required"
  | "unknown_service"
  | "unknown_role"
  | "duplicate_role_assignment"
  | "missing_role"
  | "unknown_member"
  | "inactive_member"
  | "roster_unconfirmed"
  | "unavailable"
  | "invalid_unavailability_override"
  | "double_duty";

export interface AssignmentValidationIssue {
  code: AssignmentValidationCode;
  message: string;
  serviceId?: string;
  roleId?: string;
  memberId?: string;
}

export interface ValidateWorshipAssignmentDraftInput {
  draft: WorshipAssignmentDraft;
  services: WorshipAssignmentService[];
  members: WorshipMember[];
  unavailability?: WorshipUnavailability[];
  compatibleRolePairs?: CompatibleRolePair[];
  rosterConfirmation?: WorshipRosterConfirmationSnapshot;
  requireRosterConfirmation?: boolean;
}

export interface AssignmentValidationResult {
  valid: boolean;
  publishable: boolean;
  errors: AssignmentValidationIssue[];
  warnings: AssignmentValidationIssue[];
}

interface CandidateContext {
  member: WorshipMember;
  override?: MemberConfirmedOverride;
}

function stableHash32(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex(value: string): string {
  return stableHash32(value).toString(16).padStart(8, "0");
}

function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const parsed = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  return (
    parsed.getUTCFullYear() === Number(match[1]) &&
    parsed.getUTCMonth() === Number(match[2]) - 1 &&
    parsed.getUTCDate() === Number(match[3])
  );
}

function validMemberOverride(
  override: MemberConfirmedOverride | undefined,
  member: WorshipMember
): override is MemberConfirmedOverride {
  return Boolean(
    override &&
      member.userId &&
      override.confirmedByUserId === member.userId &&
      override.reason.trim() &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(
        override.confirmedAt
      ) &&
      !Number.isNaN(Date.parse(override.confirmedAt))
  );
}

function rolePairKey(firstRoleId: string, secondRoleId: string): string {
  return [firstRoleId, secondRoleId].sort((left, right) =>
    left.localeCompare(right)
  ).join("|");
}

function compatibleRoleSet(pairs: CompatibleRolePair[]): Set<string> {
  return new Set(
    pairs
      .filter((pair) => pair.firstRoleId && pair.secondRoleId)
      .map((pair) => rolePairKey(pair.firstRoleId, pair.secondRoleId))
  );
}

function sortedServices(
  services: WorshipAssignmentService[]
): WorshipAssignmentService[] {
  return services.slice().sort(
    (left, right) =>
      left.date.localeCompare(right.date) ||
      (left.startTime ?? "").localeCompare(right.startTime ?? "") ||
      left.id.localeCompare(right.id)
  );
}

function applicableUnavailability(
  records: WorshipUnavailability[],
  service: WorshipAssignmentService,
  roleId: string,
  memberId: string
): WorshipUnavailability[] {
  return records.filter(
    (record) =>
      record.memberId === memberId &&
      record.date === service.date &&
      (!record.serviceId || record.serviceId === service.id) &&
      (!record.roleId || record.roleId === roleId)
  );
}

function unavailabilityOverride(
  records: WorshipUnavailability[],
  service: WorshipAssignmentService,
  roleId: string,
  member: WorshipMember
): { blocked: boolean; override?: MemberConfirmedOverride } {
  const applicable = applicableUnavailability(
    records,
    service,
    roleId,
    member.id
  );
  if (!applicable.length) return { blocked: false };
  const invalid = applicable.find(
    (record) => !validMemberOverride(record.override, member)
  );
  if (invalid) return { blocked: true };
  return { blocked: false, override: applicable[0].override };
}

function canTakeAnotherRole(
  existingRoleIds: string[],
  nextRoleId: string,
  compatible: Set<string>
): boolean {
  return existingRoleIds.every((roleId) =>
    compatible.has(rolePairKey(roleId, nextRoleId))
  );
}

function compareBalanced(
  left: WorshipMember,
  right: WorshipMember,
  roleId: string,
  runRoleCounts: Map<string, number>,
  runTotalCounts: Map<string, number>
): number {
  const roleCount = (member: WorshipMember) =>
    (member.assignmentCountsByRole?.[roleId] ?? 0) +
    (runRoleCounts.get(`${member.id}|${roleId}`) ?? 0);
  const totalCount = (member: WorshipMember) =>
    (member.totalAssignmentCount ?? 0) +
    (runTotalCounts.get(member.id) ?? 0);
  return (
    roleCount(left) - roleCount(right) ||
    totalCount(left) - totalCount(right) ||
    (left.lastAssignedDate ?? "").localeCompare(right.lastAssignedDate ?? "") ||
    left.id.localeCompare(right.id)
  );
}

function manualDraft(input: CreateWorshipAssignmentDraftInput): WorshipAssignment[] {
  return (input.manualAssignments ?? [])
    .map((assignment) => ({ ...assignment, source: "manual" as const }))
    .sort(
      (left, right) =>
        left.serviceId.localeCompare(right.serviceId) ||
        left.roleId.localeCompare(right.roleId) ||
        left.memberId.localeCompare(right.memberId)
    );
}

function requiredRoleKeys(
  services: WorshipAssignmentService[]
): Array<{ serviceId: string; roleId: string }> {
  return sortedServices(services).flatMap((service) =>
    service.requiredRoles
      .slice()
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((role) => ({ serviceId: service.id, roleId: role.id }))
  );
}

/**
 * Creates a deterministic draft. It performs no persistence and exposes every
 * candidate/exclusion decision so a cast-lots run can be reproduced exactly.
 */
export function createWorshipAssignmentDraft(
  input: CreateWorshipAssignmentDraftInput
): WorshipAssignmentDraft {
  const mode = input.mode ?? DEFAULT_WORSHIP_ASSIGNMENT_MODE;
  const seed = mode === "auto_cast_lots" ? (input.seed ?? "").trim() : null;
  if (mode === "auto_cast_lots" && !seed) {
    throw new Error("auto_cast_lots requires a non-empty auditable seed.");
  }

  const assignments: WorshipAssignment[] =
    mode === "manual" ? manualDraft(input) : [];
  const decisions: AssignmentDecisionAudit[] = [];
  const members = input.members.slice().sort((left, right) =>
    left.id.localeCompare(right.id)
  );
  const memberById = new Map(members.map((member) => [member.id, member]));
  const unavailable = input.unavailability ?? [];
  const compatible = compatibleRoleSet(input.compatibleRolePairs ?? []);
  const assignedRoles = new Map<string, string[]>();
  const runRoleCounts = new Map<string, number>();
  const runTotalCounts = new Map<string, number>();
  const fixedCursorByRole = new Map<string, number>();

  for (const assignment of assignments) {
    const key = `${assignment.serviceId}|${assignment.memberId}`;
    assignedRoles.set(key, [...(assignedRoles.get(key) ?? []), assignment.roleId]);
  }
  for (const assignment of input.existingAssignments ?? []) {
    const key = `${assignment.serviceId}|${assignment.memberId}`;
    assignedRoles.set(key, [...(assignedRoles.get(key) ?? []), assignment.roleId]);
  }

  if (mode !== "manual") {
    for (const service of sortedServices(input.services)) {
      for (const role of service.requiredRoles.slice().sort((left, right) =>
        left.id.localeCompare(right.id)
      )) {
        const excluded: AssignmentDecisionAudit["excluded"] = [];
        let candidateMembers = members;
        const fixedOrder = input.fixedRosterByRole?.[role.id] ?? [];
        const fixedIndex = new Map(
          fixedOrder.map((memberId, index) => [memberId, index])
        );

        if (mode === "auto_fixed") {
          candidateMembers = fixedOrder
            .map((memberId) => memberById.get(memberId))
            .filter((member): member is WorshipMember => Boolean(member));
          for (const member of members) {
            if (!fixedIndex.has(member.id)) {
              excluded.push({ memberId: member.id, reason: "not_in_fixed_roster" });
            }
          }
        }

        const eligible: CandidateContext[] = [];
        for (const member of candidateMembers) {
          if (member.active === false) {
            excluded.push({ memberId: member.id, reason: "inactive" });
            continue;
          }
          if (member.blockedRoleIds?.includes(role.id)) {
            excluded.push({ memberId: member.id, reason: "accommodation" });
            continue;
          }
          const availability = unavailabilityOverride(
            unavailable,
            service,
            role.id,
            member
          );
          if (availability.blocked) {
            excluded.push({ memberId: member.id, reason: "unavailable" });
            continue;
          }
          const roleKey = `${service.id}|${member.id}`;
          if (
            !canTakeAnotherRole(
              assignedRoles.get(roleKey) ?? [],
              role.id,
              compatible
            )
          ) {
            excluded.push({
              memberId: member.id,
              reason: "incompatible_double_duty",
            });
            continue;
          }
          eligible.push({ member, override: availability.override });
        }

        const ranked = eligible.slice();
        if (mode === "auto_fixed") {
          const cursor = fixedCursorByRole.get(role.id) ?? 0;
          const cyclicRank = (memberId: string) => {
            const index = fixedIndex.get(memberId);
            return index === undefined || fixedOrder.length === 0
              ? Number.MAX_SAFE_INTEGER
              : (index - cursor + fixedOrder.length) % fixedOrder.length;
          };
          ranked.sort(
            (left, right) =>
              cyclicRank(left.member.id) -
                cyclicRank(right.member.id) ||
              left.member.id.localeCompare(right.member.id)
          );
        } else if (mode === "auto_balanced") {
          ranked.sort((left, right) =>
            compareBalanced(
              left.member,
              right.member,
              role.id,
              runRoleCounts,
              runTotalCounts
            )
          );
        } else {
          ranked.sort((left, right) => {
            const leftScore = hashHex(
              `${seed}|${service.id}|${role.id}|${left.member.id}`
            );
            const rightScore = hashHex(
              `${seed}|${service.id}|${role.id}|${right.member.id}`
            );
            return (
              leftScore.localeCompare(rightScore) ||
              left.member.id.localeCompare(right.member.id)
            );
          });
        }

        const candidateAudit = ranked.map((candidate, index) => ({
          memberId: candidate.member.id,
          rank: index + 1,
          balance:
            mode === "auto_balanced"
              ? {
                  roleAssignments:
                    (candidate.member.assignmentCountsByRole?.[role.id] ?? 0) +
                    (runRoleCounts.get(`${candidate.member.id}|${role.id}`) ?? 0),
                  totalAssignments:
                    (candidate.member.totalAssignmentCount ?? 0) +
                    (runTotalCounts.get(candidate.member.id) ?? 0),
                  lastAssignedDate: candidate.member.lastAssignedDate ?? null,
                }
              : null,
          lot:
            mode === "auto_cast_lots"
              ? {
                  seed: seed!,
                  score: hashHex(
                    `${seed}|${service.id}|${role.id}|${candidate.member.id}`
                  ),
                }
              : null,
        }));

        const selected = ranked[0];
        if (selected) {
          assignments.push({
            serviceId: service.id,
            roleId: role.id,
            memberId: selected.member.id,
            source: mode,
            ...(selected.override
              ? { unavailabilityOverride: selected.override }
              : {}),
          });
          const serviceMemberKey = `${service.id}|${selected.member.id}`;
          assignedRoles.set(serviceMemberKey, [
            ...(assignedRoles.get(serviceMemberKey) ?? []),
            role.id,
          ]);
          const memberRoleKey = `${selected.member.id}|${role.id}`;
          runRoleCounts.set(
            memberRoleKey,
            (runRoleCounts.get(memberRoleKey) ?? 0) + 1
          );
          runTotalCounts.set(
            selected.member.id,
            (runTotalCounts.get(selected.member.id) ?? 0) + 1
          );
          if (mode === "auto_fixed" && fixedOrder.length) {
            const selectedIndex = fixedIndex.get(selected.member.id);
            if (selectedIndex !== undefined) {
              fixedCursorByRole.set(
                role.id,
                (selectedIndex + 1) % fixedOrder.length
              );
            }
          }
        }

        decisions.push({
          serviceId: service.id,
          roleId: role.id,
          selectedMemberId: selected?.member.id ?? null,
          candidates: candidateAudit,
          excluded: excluded.sort(
            (left, right) =>
              left.memberId.localeCompare(right.memberId) ||
              left.reason.localeCompare(right.reason)
          ),
        });
      }
    }
  }

  assignments.sort(
    (left, right) =>
      left.serviceId.localeCompare(right.serviceId) ||
      left.roleId.localeCompare(right.roleId) ||
      left.memberId.localeCompare(right.memberId)
  );
  const assignedRoleKeys = new Set(
    assignments.map((assignment) => `${assignment.serviceId}|${assignment.roleId}`)
  );
  const unfilled = requiredRoleKeys(input.services).filter(
    (required) => !assignedRoleKeys.has(`${required.serviceId}|${required.roleId}`)
  );
  const requiresReview = mode !== "manual";
  const draftIdentity = JSON.stringify({
    mode,
    seed,
    snapshotRevision: input.snapshotRevision ?? null,
    rosterConfirmation: input.rosterConfirmation ?? null,
    assignments,
    unfilled,
  });

  return {
    id: input.draftId ?? `worship-draft-${hashHex(draftIdentity)}`,
    status: "draft",
    publishable: false,
    mode,
    assignments,
    unfilled,
    review: {
      required: requiresReview,
      status: requiresReview ? "pending_admin_review" : "not_required",
      reviewedBy: null,
      reviewedAt: null,
      note: null,
    },
    audit: {
      algorithmVersion: WORSHIP_ASSIGNMENT_ENGINE_VERSION,
      mode,
      seed,
      snapshotRevision: input.snapshotRevision ?? null,
      rosterConfirmation: input.rosterConfirmation
        ? { ...input.rosterConfirmation }
        : null,
      generatedAt: input.generatedAt ?? null,
      decisions,
    },
  };
}

function issue(
  code: AssignmentValidationCode,
  message: string,
  assignment?: Partial<AssignmentSelectionInput>
): AssignmentValidationIssue {
  return {
    code,
    message,
    ...(assignment?.serviceId ? { serviceId: assignment.serviceId } : {}),
    ...(assignment?.roleId ? { roleId: assignment.roleId } : {}),
    ...(assignment?.memberId ? { memberId: assignment.memberId } : {}),
  };
}

/**
 * Validates a draft against the current roster and availability snapshot.
 * Approval state is included, so `publishable` cannot become true merely
 * because an automatic run happened to fill every role.
 */
export function validateWorshipAssignmentDraft(
  input: ValidateWorshipAssignmentDraftInput
): AssignmentValidationResult {
  const errors: AssignmentValidationIssue[] = [];
  const warnings: AssignmentValidationIssue[] = [];
  const serviceById = new Map(
    input.services.map((service) => [service.id, service])
  );
  const memberById = new Map(input.members.map((member) => [member.id, member]));
  const compatible = compatibleRoleSet(input.compatibleRolePairs ?? []);
  const unavailable = input.unavailability ?? [];
  const requireRosterConfirmation = input.requireRosterConfirmation ?? true;
  const occupiedRoles = new Map<string, WorshipAssignment[]>();
  const occupiedServiceRoles = new Map<string, WorshipAssignment[]>();

  if (
    input.draft.review.required &&
    input.draft.review.status !== "approved"
  ) {
    errors.push(
      issue(
        "admin_review_required",
        "An administrator must review and approve this automatic draft."
      )
    );
  }
  if (
    requireRosterConfirmation &&
    (!input.rosterConfirmation ||
      !input.rosterConfirmation.isCurrent ||
      input.rosterConfirmation.currentRevision < 1 ||
      input.rosterConfirmation.confirmedRevision !==
        input.rosterConfirmation.currentRevision)
  ) {
    errors.push(
      issue(
        "roster_unconfirmed",
        "The department roster revision must be coordinator-confirmed before publishing."
      )
    );
  }

  for (const assignment of input.draft.assignments) {
    const service = serviceById.get(assignment.serviceId);
    if (!service) {
      errors.push(
        issue("unknown_service", "Assignment references an unknown service.", assignment)
      );
      continue;
    }
    if (!isIsoDate(service.date)) {
      errors.push(
        issue("unknown_service", "Service has an invalid calendar date.", assignment)
      );
      continue;
    }
    if (!service.requiredRoles.some((role) => role.id === assignment.roleId)) {
      errors.push(
        issue(
          "unknown_role",
          "Assignment references a role not required by this service.",
          assignment
        )
      );
    }

    const roleKey = `${assignment.serviceId}|${assignment.roleId}`;
    const sameRole = occupiedServiceRoles.get(roleKey) ?? [];
    sameRole.push(assignment);
    occupiedServiceRoles.set(roleKey, sameRole);

    const member = memberById.get(assignment.memberId);
    if (!member) {
      errors.push(
        issue("unknown_member", "Assignment references an unknown member.", assignment)
      );
      continue;
    }
    if (member.active === false) {
      errors.push(
        issue("inactive_member", "Inactive members cannot be assigned.", assignment)
      );
    }
    const blockingRecords = applicableUnavailability(
      unavailable,
      service,
      assignment.roleId,
      assignment.memberId
    );
    if (blockingRecords.length) {
      if (!assignment.unavailabilityOverride) {
        errors.push(
          issue(
            "unavailable",
            "Member marked this service unavailable.",
            assignment
          )
        );
      } else if (
        !validMemberOverride(
          assignment.unavailabilityOverride,
          member
        )
      ) {
        errors.push(
          issue(
            "invalid_unavailability_override",
            "Unavailability can only be overridden by the assigned member with a reason.",
            assignment
          )
        );
      }
    }

    const memberServiceKey = `${assignment.serviceId}|${assignment.memberId}`;
    const sameMember = occupiedRoles.get(memberServiceKey) ?? [];
    sameMember.push(assignment);
    occupiedRoles.set(memberServiceKey, sameMember);
  }

  for (const assignments of occupiedServiceRoles.values()) {
    if (assignments.length > 1) {
      for (const assignment of assignments) {
        errors.push(
          issue(
            "duplicate_role_assignment",
            "A service role may have only one assigned member.",
            assignment
          )
        );
      }
    }
  }

  for (const assignments of occupiedRoles.values()) {
    if (assignments.length < 2) continue;
    for (let leftIndex = 0; leftIndex < assignments.length; leftIndex += 1) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < assignments.length;
        rightIndex += 1
      ) {
        const left = assignments[leftIndex];
        const right = assignments[rightIndex];
        const configured = compatible.has(
          rolePairKey(left.roleId, right.roleId)
        );
        const reason =
          left.doubleDutyReason?.trim() || right.doubleDutyReason?.trim();
        if (!configured && !reason) {
          errors.push(
            issue(
              "double_duty",
              "Same-service double duty requires compatible roles or a recorded reason.",
              left
            )
          );
        }
      }
    }
  }

  for (const service of input.services) {
    for (const role of service.requiredRoles) {
      const assignments =
        occupiedServiceRoles.get(`${service.id}|${role.id}`) ?? [];
      if (assignments.length === 0) {
        errors.push(
          issue("missing_role", "Required service role is unfilled.", {
            serviceId: service.id,
            roleId: role.id,
          })
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    publishable:
      errors.length === 0 &&
      (!input.draft.review.required ||
        input.draft.review.status === "approved"),
    errors,
    warnings,
  };
}
