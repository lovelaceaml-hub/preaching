export const PARTNER_ROLES = ["app_admin", "group_leader", "unit_leader", "member"] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

export const AVAILABILITY_STATUSES = ["available", "unavailable", "unsure", "unknown"] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

export const CONFIRMATION_STATUSES = ["not_requested", "awaiting", "confirmed", "plans_changed"] as const;
export type ConfirmationStatus = (typeof CONFIRMATION_STATUSES)[number];

export interface PartnerProfile {
  id: string;
  displayName: string;
  username: string | null;
  memberTitle: import("./titles").MemberTitle | null;
  language: "en" | "es";
  active: boolean;
}

export interface PartnerMembership {
  id: string;
  userId: string;
  role: PartnerRole;
  ageGroupId: string | null;
  groupId: string | null;
  unitId: string | null;
  active: boolean;
}

export interface PartnerActor {
  sessionId: string;
  sessionExpiresAt?: string;
  sessionRenewedAt?: string;
  user: PartnerProfile;
  memberships: PartnerMembership[];
  isAppAdmin: boolean;
  ageGroupIds: string[];
  managedGroupIds: string[];
  managedUnitIds: string[];
  capabilities: PartnerCapabilities;
}

export interface InvitationPlacement {
  role: PartnerRole;
  ageGroupId: string | null;
  groupId: string | null;
  unitId: string | null;
}

export interface AssignmentInput {
  planningWeekId: string;
  date: string;
  startTime: string;
  endTime: string;
  locationId: number | null;
  memberIds: string[];
  exceptionReason?: string | null;
}

export const CONTACT_VISIBILITIES = ["collaborators", "group"] as const;
export type ContactVisibility = (typeof CONTACT_VISIBILITIES)[number];

export const MINISTRY_CONTACT_STATUSES = [
  "follow_up",
  "studying",
  "active",
  "dnc",
  "closed",
] as const;
export type MinistryContactStatus = (typeof MINISTRY_CONTACT_STATUSES)[number];

export const MINISTRY_EVENT_TYPES = [
  "contact_created",
  "call",
  "text",
  "visit",
  "study",
  "study_scheduled",
  "church_visit",
  "follow_up_scheduled",
  "status_changed",
] as const;
export type MinistryEventType = (typeof MINISTRY_EVENT_TYPES)[number];

export const MINISTRY_CURRICULUM_KEYS = ["ea", "som", "pa"] as const;
export type MinistryCurriculumKey = (typeof MINISTRY_CURRICULUM_KEYS)[number];

export interface MinistryContactCollaborator {
  userId: string;
  displayName: string;
  source: "assignment" | "manual";
  canRemoveSelf: boolean;
}

export interface CompletedMinistrySubject {
  curriculum: MinistryCurriculumKey;
  subjectNumber: number;
}

export interface MinistryEvent {
  id: string;
  contactId: string;
  reportId: string | null;
  actorUserId: string;
  actorDisplayName: string;
  type: MinistryEventType;
  occurredAt: string;
  scheduledFor: string | null;
  responseRating: number | null;
  notes: string;
  meetingDetails: string;
  completedSubjects: CompletedMinistrySubject[];
  createdAt: string;
}

export interface MinistryContact {
  id: string;
  ownerUserId: string;
  ageGroupId: string;
  name: string;
  phone: string;
  meetingDetails: string;
  notes: string;
  visibility: ContactVisibility;
  status: MinistryContactStatus;
  responseRating: number | null;
  followUpDueAt: string | null;
  lastActivityAt: string;
  version: number;
  isOwner: boolean;
  accessReason: "owner" | "collaborator" | "group";
  collaborators: MinistryContactCollaborator[];
  events?: MinistryEvent[];
  completedSubjects?: CompletedMinistrySubject[];
  createdAt: string;
  updatedAt: string;
}

export interface AssignmentReport {
  id: string;
  assignmentId: string;
  ageGroupId: string;
  locationId: number | null;
  assignmentDate: string;
  assignmentStartTime: string;
  assignmentEndTime: string;
  locationName: string | null;
  status: "open" | "completed";
  outcome: "no_new_contact" | "contact_activity" | "mixed" | null;
  contactCount: number;
  activityCount: number;
  version: number;
  memberIds: string[];
  contacts: Array<{ id: string; name: string }>;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PartnerErrorBody {
  error: { code: string; message: string };
}

export class PartnerError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400
  ) {
    super(message);
    this.name = "PartnerError";
  }
}
import type { PartnerCapabilities } from "./capabilities";
