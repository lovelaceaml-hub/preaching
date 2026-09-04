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
 * The public schedule printed the raw column value (`saturday_morning`) on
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

/**
 * Time-of-day period a member actually recognizes, shown instead of a raw
 * clock time on schedule summary rows.
 *
 * The slot alone cannot be trusted to imply this: songs.ts records that of
 * eighteen historical Third Day (tuesday) setlists, thirteen ran Evening, two
 * Afternoon, two Morning, and one Early morning. Deriving the period from the
 * service's own start time instead handles that spread, the "special" slot
 * (which has no meaningful time-of-day default), and the Feast season
 * retiming in service-calendar.ts.
 */
export const WORSHIP_PERIOD_NAMES = [
  "Early morning",
  "Morning",
  "Afternoon",
  "Evening",
] as const;
export type WorshipPeriodName = (typeof WORSHIP_PERIOD_NAMES)[number];

/**
 * Minute-of-day boundaries between the four periods.
 *
 * Chosen so both service-calendar.ts schedules land on the intended name:
 * NORMAL_TIMES (09:00 / 15:00 / 20:00) and SEASONAL_TIMES (10:00 / 14:30 /
 * 19:30) both need 09:00 and 10:00 to read Morning, 14:30 and 15:00 to read
 * Afternoon, and 19:30 and 20:00 to read Evening. Early morning is left for
 * anything earlier than a normal Morning service, such as a sunrise special
 * service.
 */
export const WORSHIP_PERIOD_BOUNDARY_MINUTES = {
  morningStartsAt: 8 * 60,
  afternoonStartsAt: 12 * 60,
  eveningStartsAt: 17 * 60,
} as const;

export function worshipPeriodForStartTime(localStartTime: string): WorshipPeriodName {
  const [hoursPart = "0", minutesPart = "0"] = localStartTime.split(":");
  const minuteOfDay = Number(hoursPart) * 60 + Number(minutesPart);
  if (minuteOfDay < WORSHIP_PERIOD_BOUNDARY_MINUTES.morningStartsAt) return "Early morning";
  if (minuteOfDay < WORSHIP_PERIOD_BOUNDARY_MINUTES.afternoonStartsAt) return "Morning";
  if (minuteOfDay < WORSHIP_PERIOD_BOUNDARY_MINUTES.eveningStartsAt) return "Afternoon";
  return "Evening";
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

export const WORSHIP_CHANGE_REQUEST_CATEGORIES = [
  "unavailable",
  "schedule_conflict",
  "emergency",
  "other",
] as const;
export type WorshipChangeRequestCategory =
  (typeof WORSHIP_CHANGE_REQUEST_CATEGORIES)[number];

export const WORSHIP_CHANGE_REQUEST_WORKFLOW_STATES = [
  "pending",
  "claimed",
  "replacement_prepared",
  "resolved",
  "declined",
  "cancelled",
] as const;
export type WorshipChangeRequestWorkflowState =
  (typeof WORSHIP_CHANGE_REQUEST_WORKFLOW_STATES)[number];

export type WorshipChangeRequestMemberReason =
  | "replacement_being_arranged"
  | "replacement_published"
  | "please_contact_coordinator"
  | "request_not_approved"
  | "request_cancelled";

export type WorshipUnavailabilityRecurrence = "none" | "weekly";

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
  /** New response contract; optional until migration 1033 is applied. */
  assignmentVersion?: number;
  seenAt?: string | null;
  seenVersion?: number | null;
  confirmedAt?: string | null;
  confirmedVersion?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorshipChangeRequest {
  id: string;
  assignmentId: string;
  category: WorshipChangeRequestCategory;
  workflowState: WorshipChangeRequestWorkflowState;
  requestedAt: string;
  claimedByUserId: string | null;
  claimedAt: string | null;
  claimExpiresAt: string | null;
  replacementAssignmentId: string | null;
  replacementPreparedAt: string | null;
  resolvedPublishBatchId: string | null;
  memberVisibleReason: WorshipChangeRequestMemberReason | null;
  memberVisibleNote: string | null;
  /** The private note is returned only from an audited authorized reveal. */
  privateNoteAvailable: boolean;
}

export interface WorshipOrganizationSettings {
  alertsEnabled: boolean;
  calendarEnabled: boolean;
  fullTeamExpansionEnabled: boolean;
  songsEnabled: boolean;
  memberHistoryEnabled: boolean;
  availabilityEnabled: boolean;
  aggregateUsageEnabled: boolean;
  updatedAt: string;
}

export interface WorshipDepartmentFeatureSettings {
  departmentId: string;
  changeRequestsEnabled: boolean;
  autoAssignEnabled: boolean;
  memberResponsesEnabled: boolean;
  roleGuidanceEnabled: boolean;
  requestClaimingEnabled: boolean;
  updatedAt: string;
}

export interface WorshipMemberPreferences {
  alertsEnabled: boolean;
  assignmentAlertsEnabled: boolean;
  timedRemindersEnabled: boolean;
  changeRequestUpdatesEnabled: boolean;
  reminderOffsetsMinutes: number[];
  calendarAlarmOffsetsMinutes: number[];
  offlineOwnDutiesEnabled: boolean;
  calendarFeedActive: boolean;
  updatedAt: string | null;
}

/** Privacy-safe calendar feed history. Secrets and hashes never enter app payloads. */
export interface WorshipCalendarFeedMetadata {
  id: string;
  userId: string;
  createdAt: string;
  revokedAt: string | null;
  replacedByFeedId: string | null;
  lastDownloadedAt: string | null;
  active: boolean;
}

export interface WorshipCalendarFeedHistory {
  activeFeed: WorshipCalendarFeedMetadata | null;
  feeds: readonly WorshipCalendarFeedMetadata[];
}

export interface WorshipRoleGuidance {
  roleId: string;
  guidance: string | null;
  resource: { id: string; label: string; url: string } | null;
  updatedAt: string | null;
}

export interface WorshipUnavailabilityRule {
  id: string;
  rosterEntryId: string;
  departmentId: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  recurrence: WorshipUnavailabilityRecurrence;
  recurrenceEndsOn: string | null;
}

export interface WorshipUsageDay {
  date: string;
  opens: number;
  uniqueSignedInUsers: number;
  confirmations: number;
  calendarSetups: number;
  changeRequests: number;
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
  guidance?: string | null;
  resource?: { label: string; url: string } | null;
}

export interface WorshipPublishedService extends WorshipService {
  assignments: WorshipScheduleAssignment[];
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
  category?: WorshipChangeRequestCategory;
  privateNote?: string;
  /** Legacy request payload retained only for backward-compatible decryption. */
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

/**
 * Section 8B: which side owns the Worship schedule right now.
 *
 * Authority is a property of the whole schedule rather than of a department,
 * so migration 049 pins worship_authority_state to this single scope. The
 * constant lives here, not in authoring.ts, because the Firebase receiver in
 * firebase-sync.ts reads the same row and must not import the authoring
 * module that already imports it.
 */
export const WORSHIP_AUTHORITY_SCOPE = "lv_zion_worship";

export type WorshipAuthoritativeSource = "firebase" | "vercel";
