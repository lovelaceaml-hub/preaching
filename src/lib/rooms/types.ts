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
