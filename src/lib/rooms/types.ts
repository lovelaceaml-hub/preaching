export const ROOM_RESOURCE_TYPES = ["room", "whiteboard", "tv"] as const;
export type RoomResourceType = (typeof ROOM_RESOURCE_TYPES)[number];

export type RoomProjection = "public" | "member" | "owner" | "coordinator";

export interface RoomFeatureTag {
  key: string;
  value: string;
  label: string;
}

export const ROOM_PURPOSES = [
  "contact",
  "new-member",
  "group",
  "study-member",
  "meeting",
  "other",
  "blocked",
] as const;
export type RoomPurpose = (typeof ROOM_PURPOSES)[number];

/**
 * The locked priority ladder, derived on the server from the purpose a member
 * chose. Clients never submit a numeric priority; `blocked` and every
 * non-member row (services, closures, maintenance holds, inactive units) sit
 * outside the ladder entirely and can never be displaced.
 */
export const ROOM_PRIORITY_LEVELS = [1, 2, 3, 4] as const;
export type RoomPriorityLevel = (typeof ROOM_PRIORITY_LEVELS)[number];

export type RoomOverrideResolution =
  | "equivalent_move"
  | "shortening"
  | "cancellation"
  | "replacement_offer";

export type RoomOverrideRequestStatus =
  | "pending"
  | "awaiting_owner"
  | "approved"
  | "declined"
  | "withdrawn";

export type RoomOverrideAppealStatus =
  | "pending"
  | "upheld"
  | "reversed"
  | "reversal_blocked";

export type RoomRestorationHoldState = "open" | "claimed" | "expired" | "released";

/** Section 5 day-of tools. */
export type RoomTransferOfferState = "pending" | "accepted" | "revoked" | "superseded";

export type RoomIssueReportStatus = "open" | "acknowledged";

export type RoomWaitlistEntryStatus =
  | "waiting"
  | "offered"
  | "claimed"
  | "withdrawn"
  | "expired";

export type RoomWaitlistOfferState =
  | "pending"
  | "claimed"
  | "passed"
  | "expired"
  | "withdrawn"
  | "superseded";

export interface RoomWaitlistEntryView {
  id: string;
  date: string;
  start: string;
  end: string;
  resourceType: RoomResourceType;
  preferredUnitId: string | null;
  purpose: RoomPurpose;
  purposeLabel: string;
  priorityLevel: RoomPriorityLevel;
  status: RoomWaitlistEntryStatus;
  requestedAt: string;
  offer: RoomWaitlistOfferView | null;
}

export interface RoomWaitlistOfferView {
  id: string;
  entryId: string;
  date: string;
  start: string;
  end: string;
  resourceType: RoomResourceType;
  unitLabel: string | null;
  expiresAt: string;
  state: RoomWaitlistOfferState;
}

/** The locked default is 30 minutes before the reservation. */
export const ROOM_REMINDER_LEAD_MINUTES = [10, 15, 30, 60, 120] as const;
export type RoomReminderLeadMinutes = (typeof ROOM_REMINDER_LEAD_MINUTES)[number];
export const ROOM_DEFAULT_REMINDER_LEAD_MINUTES: RoomReminderLeadMinutes = 30;

/** One reservation's day-of state, owner-scoped. */
export interface RoomDayOfReservationState {
  reservationId: string;
  date: string;
  start: string;
  end: string;
  resourceType: RoomResourceType;
  unitId: string | null;
  unitLabel: string;
  version: number;
  checkedInAt: string | null;
  checkInAvailable: boolean;
  reminder: { enabled: boolean; leadMinutes: RoomReminderLeadMinutes; remindAt: string } | null;
  extension: { available: boolean; nextEnd: string | null; reason: string | null };
  transferOffer: {
    id: string;
    state: RoomTransferOfferState;
    /** Whether the offer names a recipient. Never who — that is server-only. */
    directed: boolean;
  } | null;
}

/** A transfer offer as another member is allowed to see it. */
export interface RoomTransferOfferView {
  id: string;
  reservationId: string;
  state: RoomTransferOfferState;
  date: string;
  start: string;
  end: string;
  resourceType: RoomResourceType;
  unitLabel: string;
  purposeLabel: string;
  /** Abbreviated only. A full name never crosses this boundary. */
  offeredByPublicName: string;
  directed: boolean;
  mine: boolean;
}

export interface RoomIssueReportView {
  id: string;
  resourceUnitId: string;
  resourceType: RoomResourceType;
  unitLabel: string;
  status: RoomIssueReportStatus;
  reportedAt: string;
  acknowledgedAt: string | null;
  /** Present only for the reporter and for coordinators. */
  reportText?: string;
  reporterPublicName?: string;
  acknowledgementNote?: string;
}

export type RoomNotificationDeliveryOutcome =
  | "recorded"
  | "queued"
  | "sent"
  | "failed"
  | "unavailable";

export interface RoomCapabilities {
  userId: string;
  accountRole: "admin" | "coordinator" | "member";
  canManage: boolean;
  canAppointCoordinators: boolean;
}

export interface RoomUnit {
  id: string;
  resourceType: RoomResourceType;
  unitNumber: number;
  label: string;
  features?: RoomFeatureTag[];
}

export type RoomHoldKind = "maintenance" | "safety" | "coordinator_reserved";

export interface RoomHoldOccupancy {
  resourceType: RoomResourceType;
  unitId: string;
  start: string;
  end: string;
}

export interface RoomManualHold extends RoomHoldOccupancy {
  id: string;
  unitLabel: string;
  date: string;
  kind: RoomHoldKind;
  label: string;
  createdAt: string;
  createdByUserId: string;
}

export interface RoomManualHoldDetail extends RoomManualHold {
  reason: string;
}

export type RoomConsoleCheckInState = "checked_in" | "not_checked_in" | "pending";

export interface RoomConsoleReservation {
  id: string;
  version: number;
  date: string;
  start: string;
  end: string;
  status: "confirmed" | "pending_legacy" | "cancelled" | "declined";
  ownerUserId: string | null;
  ownerDisplayName: string;
  purpose: string;
  purposeLabel: string;
  hasDetails: boolean;
  hasPrivateNote: boolean;
  legacyBundle: boolean;
  allocations: Array<{ resourceType: RoomResourceType; unitId: string; label: string }>;
  checkInState: RoomConsoleCheckInState | null;
  pendingOverride: boolean;
  pendingTransfer: boolean;
  started: boolean;
  editable: {
    note: boolean;
    row: boolean;
    blockedReason:
      | "started"
      | "override_pending"
      | "transfer_pending"
      | "legacy_bundle_read_only"
      | "legacy_hold"
      | "not_confirmed"
      | null;
  };
}

export interface RoomConsoleReservationDetail extends RoomConsoleReservation {
  details: string;
  privateNote: string | null;
}

export interface RoomConsoleMapProjection {
  date: string;
  dates: string[];
  today: string;
  lastUpdatedAt: string | null;
  capabilities: RoomCapabilities & {
    features: {
      memberBooking: boolean;
      priorityWorkflows: boolean;
      dayOfEnhancements: boolean;
    };
  };
  units: RoomUnit[];
  serviceBands: RoomPublicServiceBand[];
  closures: Array<{ id: string; start: string; end: string; label: string; blockType: string }>;
  reservations: RoomConsoleReservation[];
  holds: RoomManualHold[];
  restorationHolds: RoomConsoleRestorationHold[];
}

export interface RoomConsoleQueueState<T> {
  available: boolean;
  count: number;
  items: T[];
  oldestAgeMinutes: number | null;
}

export interface RoomConsolePushFailure {
  notificationId: string;
  kind: string;
  recipientPublicName: string;
  lastMinute: boolean;
  outcome: "queued" | "failed" | "unavailable";
  failureCode: string | null;
  createdAt: string;
  attemptedAt: string;
  retries: number;
  lastRetryAt: string | null;
  reservationId: string | null;
}

export interface RoomConsoleWaitlistItem {
  entryId: string;
  publicName: string;
  priorityLevel: RoomPriorityLevel;
  resourceType: RoomResourceType;
  date: string;
  start: string;
  end: string;
  state: string;
  position: number;
  offer: { offerId: string; unitId: string; expiresAt: string; state: string } | null;
}

export interface RoomConsoleTransferItem {
  offerId: string;
  reservationId: string;
  date: string;
  start: string;
  end: string;
  resourceLabel: string;
  fromPublicName: string;
  toPublicName: string | null;
  createdAt: string;
}

export interface RoomConsoleAppealItem {
  appealId: string;
  requestId: string;
  priorityCategory: string;
  submittedAt: string;
  requesterPublicName: string;
}

export interface RoomConsoleRestorationHold {
  holdId: string;
  publicName: string;
  displacedUserId: string;
  resourceType: RoomResourceType;
  unitId: string | null;
  date: string;
  start: string;
  end: string;
  expiresAt: string;
}

export interface RoomConsoleSuspension {
  suspensionId: string;
  userId: string;
  displayName: string;
  startsAt: string;
  endsAt: string;
}

export interface RoomConsoleQueuesProjection {
  date: string;
  generatedAt: string;
  queues: {
    access: RoomConsoleQueueState<RoomAccessRequest>;
    overrides: RoomConsoleQueueState<unknown>;
    appeals: RoomConsoleQueueState<RoomConsoleAppealItem>;
    waitlist: RoomConsoleQueueState<RoomConsoleWaitlistItem>;
    transfers: RoomConsoleQueueState<RoomConsoleTransferItem>;
    issues: RoomConsoleQueueState<unknown>;
    pushFailures: RoomConsoleQueueState<RoomConsolePushFailure>;
    restorations: RoomConsoleQueueState<RoomConsoleRestorationHold>;
    misuse: RoomConsoleQueueState<RoomConsoleSuspension>;
  };
  coordinators: { available: boolean; items: unknown[]; candidates: unknown[] };
}

export interface RoomConsoleMember {
  id: string;
  displayName: string;
}

export interface RoomConsoleSummary {
  windowDays: number;
  generatedAt: string;
  queueAges: Record<
    "access" | "overrides" | "appeals" | "waitlist" | "transfers" | "issues" | "pushFailures" | "restorations" | "misuse",
    { pending: number; oldestAgeMinutes: number | null }
  >;
  outcomesByCategory: Array<{ priorityLevel: RoomPriorityLevel; outcome: string; count: number }>;
  lastMinuteChanges: number;
  pushFailures: { open: number; retried: number; resolved: number };
  restorations: { holdsCreated: number; claimed: number; expired: number };
  misuseFlags: { activeSuspensions: number; suspensionsInWindow: number };
  coordinatorEdits: number;
  manualHoldsCreated: number;
  activeManualHolds: number;
}

/**
 * Least-privilege read-only coordinator board data. This deliberately does
 * not share the mutation-oriented management snapshot: private notes, member
 * directories, and reservation purpose details never cross this boundary.
 */
export interface RoomCoordinatorLiveReservation {
  id: string;
  date: string;
  start: string;
  end: string;
  displayName: string;
  purposeLabel: string;
  status: "confirmed" | "pending_legacy" | "cancelled" | "declined";
  allocations: Array<{
    resourceType: RoomResourceType;
    unitId: string;
    label: string;
  }>;
}

export interface RoomCoordinatorLiveProjection {
  date: string;
  lastUpdatedAt: string | null;
  reservations: RoomCoordinatorLiveReservation[];
}

export interface RoomAccessRequest {
  id: string;
  requesterUserId: string;
  requesterDisplayName: string;
  status: "pending" | "approved" | "declined" | "cancelled";
  requestReason: string;
  requestedAt: string;
  reviewedAt: string | null;
  reviewedByUserId?: string;
  reviewReason?: string;
}

export interface RoomActivityUpdate {
  id: string;
  kind: "created" | "cancelled" | "ended_early" | "completed";
  date: string;
  start: string;
  end: string;
  resourceLabel: string;
  purpose: string;
  occurredAt: string;
}

export interface RoomPublicServiceBand {
  start: string;
  end: string;
  label: string;
}

export class RoomsDataError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "RoomsDataError";
  }
}
