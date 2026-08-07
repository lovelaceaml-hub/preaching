export const WORSHIP_ACCOUNT_ROLES = ["admin", "coordinator", "member"] as const;
export type WorshipAccountRole = (typeof WORSHIP_ACCOUNT_ROLES)[number];

export const WORSHIP_DEPARTMENT_MEMBERSHIP_ROLES = ["coordinator", "member"] as const;
export type WorshipDepartmentMembershipRole =
  (typeof WORSHIP_DEPARTMENT_MEMBERSHIP_ROLES)[number];

export const WORSHIP_SERVICE_SLOTS = [
  "tuesday",
  "saturday_morning",
  "saturday_afternoon",
  "saturday_evening",
  "special",
] as const;
export type WorshipServiceSlot = (typeof WORSHIP_SERVICE_SLOTS)[number];

/**
 * What a service slot is called in front of the congregation.
 *
 * The public schedule printed the raw column value — `saturday_morning` — on
 * the one page anybody in the church can open. Nobody had seen it because
 * public demo mode redirected that page from August 1 until the go-live flip.
 * The card already carries the full date and time above this, so the label only
 * has to say which of the Sabbath services it is.
 */
export const WORSHIP_SERVICE_SLOT_LABELS: Record<WorshipServiceSlot, string> = {
  tuesday: "Third Day",
  saturday_morning: "Morning",
  saturday_afternoon: "Afternoon",
  saturday_evening: "Evening",
  special: "Special service",
};

export function worshipSlotLabel(slot: string): string {
  return WORSHIP_SERVICE_SLOT_LABELS[slot as WorshipServiceSlot] ?? slot;
}

export const WORSHIP_SERVICE_STATES = [
  "draft",
  "published",
  "changed",
  "cancelled",
] as const;
export type WorshipServiceState = (typeof WORSHIP_SERVICE_STATES)[number];

export const WORSHIP_ASSIGNMENT_SOURCES = [
  "manual",
  "auto_balanced",
  "auto_fixed",
  "auto_cast_lots",
] as const;
export type WorshipAssignmentSource = (typeof WORSHIP_ASSIGNMENT_SOURCES)[number];

export const WORSHIP_ASSIGNMENT_STATES = [
  "draft",
  "published",
  "change_requested",
  "replaced",
  "cancelled",
] as const;
export type WorshipAssignmentState = (typeof WORSHIP_ASSIGNMENT_STATES)[number];

export const WORSHIP_AUTO_ASSIGN_STRATEGIES = [
  "balanced",
  "fixed",
  "cast_lots",
] as const;
export type WorshipAutoAssignStrategy =
  (typeof WORSHIP_AUTO_ASSIGN_STRATEGIES)[number];

export type WorshipAssignmentDefault = "manual" | "auto";
export type WorshipSongSuggestionMode = "manual" | "rules" | "ai";
export type WorshipSongPlanState = "draft" | "finalized";
export type WorshipVisibilitySubject = "department" | "duty_role" | "user";

export interface WorshipDepartmentMembershipGrant {
  id: string;
  departmentId: string;
  role: WorshipDepartmentMembershipRole;
  rosterEntryId: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface WorshipAuthorizationSnapshot {
  userId: string;
  active: boolean;
  isAppAdmin: boolean;
  hasActivePasskey: boolean;
  lastAuthenticatedAt: string | null;
  memberships: readonly WorshipDepartmentMembershipGrant[];
}

export interface WorshipCapabilities {
  userId: string;
  accountRole: WorshipAccountRole;
  departmentIds: readonly string[];
  coordinatedDepartmentIds: readonly string[];
  canViewPublishedSchedule: boolean;
  canManageOrganization: boolean;
  privilegedPasskeySatisfied: boolean;
}

export interface WorshipDepartment {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
  defaultAssignmentMode: WorshipAssignmentDefault;
  autoAssignStrategy: WorshipAutoAssignStrategy;
  rosterRevision: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorshipDutyRole {
  id: string;
  departmentId: string;
  name: string;
  stableKey: string;
  sheetColumnKey: string;
  sheetHeader: string;
  positionsPerService: number;
  isPresider: boolean;
  sortOrder: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorshipRosterEntry {
  id: string;
  departmentId: string;
  userId: string | null;
  displayName: string;
  memberTitle: string | null;
  fixedOrder: number | null;
  active: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorshipService {
  id: string;
  serviceDate: string;
  slot: WorshipServiceSlot;
  name: string;
  localStartTime: string;
  durationMinutes: number;
  timezone: string;
  state: WorshipServiceState;
  source: "sheet" | "generated";
  sheetRowKey: string | null;
  sheetRevision: string | null;
  version: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorshipAssignment {
  id: string;
  serviceId: string;
  dutyRoleId: string;
  rosterEntryId: string;
  position: number;
  state: WorshipAssignmentState;
  source: WorshipAssignmentSource;
  publishBatchId: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorshipScheduleAssignment extends WorshipAssignment {
  roleName: string;
  isPresider: boolean;
  departmentId: string;
  departmentName: string;
  memberUserId: string | null;
  memberDisplayName: string;
  isOwnDuty: boolean;
  changeRequestedByMember: boolean;
}

export interface WorshipPublishedService extends WorshipService {
  assignments: WorshipScheduleAssignment[];
}

/**
 * What a signed-out visitor is allowed to be told about a published duty.
 *
 * This is a separate, deliberately tiny type rather than a subset of
 * `WorshipScheduleAssignment`, because `WorshipPublicSchedule` is a client
 * component: whatever the server hands it is serialized into the page and
 * shipped to the browser, so "the component only renders three fields" is not a
 * boundary. Anything not listed here — the member's account id, their roster
 * entry id, the publish batch, whether they have asked for a change — never
 * leaves the server on the public path.
 */
export interface WorshipPublicAssignment {
  id: string;
  roleName: string;
  memberDisplayName: string;
}

export interface WorshipPublicService {
  id: string;
  serviceDate: string;
  localStartTime: string;
  name: string;
  slot: WorshipService["slot"];
  assignments: WorshipPublicAssignment[];
}

export interface WorshipRosterConfirmationStatus {
  departmentId: string;
  currentRevision: number;
  confirmedRevision: number | null;
  confirmedAt: string | null;
  isCurrent: boolean;
}

export interface WorshipOwnRosterEntry {
  departmentId: string;
  rosterEntryId: string;
  departmentName: string;
  displayName: string;
}

export interface WorshipUnavailabilityOverrideOption {
  requestId: string;
  departmentId: string;
  departmentName: string;
  rosterEntryId: string;
  serviceId: string;
  serviceDate: string;
  serviceName: string;
  localStartTime: string;
  dutyRoleId: string;
  roleName: string;
  position: number;
  confirmedAt: string | null;
}

export interface WorshipAppSnapshot {
  capabilities: WorshipCapabilities;
  departments: WorshipDepartment[];
  dutyRoles: WorshipDutyRole[];
  services: WorshipPublishedService[];
  rosterConfirmations: WorshipRosterConfirmationStatus[];
  ownRosterEntries: WorshipOwnRosterEntry[];
  unavailabilityOverrideOptions: WorshipUnavailabilityOverrideOption[];
}

export interface WorshipSensitivePayload {
  summary?: string;
  details?: string;
  limitations?: string[];
  coordinatorNotes?: string;
  memberRequest?: string;
  note?: string;
}

export interface EncryptedWorshipPayload {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

export interface WorshipAuditEventInput {
  id: string;
  actorUserId: string | null;
  departmentId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  createdAt: string;
}

export class WorshipDataError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = "WorshipDataError";
  }
}
