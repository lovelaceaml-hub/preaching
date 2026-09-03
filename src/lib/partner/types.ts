import type { ModuleAccess, ModuleAccessDecisions } from "../module-access";
import type { AccountLifecycleState } from "./account-contracts";

/**
 * One stable policy response for every direct module-grant path. Keep this
 * boundary shared by the central grant service and Study Rooms approval so a
 * caller cannot infer which authorization path was attempted.
 */
export const UNVERIFIED_MODULE_GRANT_ERROR = Object.freeze({
  code: "email_verification_required",
  message: "Verify the account email before granting module access.",
  status: 409,
} as const);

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
  /** Present on PostgreSQL lifecycle rows, omitted only by legacy SQLite fixtures. */
  lifecycleState?: AccountLifecycleState;
  lifecycleVersion?: number;
  accountRevision?: number;
  authGeneration?: number;
  transferInProgress?: boolean;
  transferRevision?: number;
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
  modules: ModuleAccess;
  moduleDecisions?: ModuleAccessDecisions;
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
  role: "partner" | "bible_teacher";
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

export const PREACHING_COUNT_GROUPS = [
  {
    key: "male_adult",
    label: "Male Adult",
    segments: [
      { key: "20s", label: "20s" },
      { key: "30s", label: "30s" },
      { key: "40s", label: "40s" },
      { key: "50s", label: "50s" },
      { key: "60s", label: "60s" },
      { key: "70s", label: "70s" },
    ],
  },
  {
    key: "female_adult",
    label: "Female Adult",
    segments: [
      { key: "20s", label: "20s" },
      { key: "30s", label: "30s" },
      { key: "40s", label: "40s" },
      { key: "50s", label: "50s" },
      { key: "60s", label: "60s" },
      { key: "70s", label: "70s" },
    ],
  },
  {
    key: "young_adult",
    label: "Young Adult",
    segments: [
      { key: "office_worker_m", label: "Office Worker (M)" },
      { key: "office_worker_f", label: "Office Worker (F)" },
      { key: "university_student_m", label: "Univ. Student (M)" },
      { key: "university_student_f", label: "Univ. Student (F)" },
    ],
  },
  {
    key: "student",
    label: "Student",
    segments: [
      { key: "high_school_m", label: "High Sch. Student (M)" },
      { key: "high_school_f", label: "High Sch. Student (F)" },
      { key: "middle_school_m", label: "Middle Sch. Student (M)" },
      { key: "middle_school_f", label: "Middle Sch. Student (F)" },
    ],
  },
] as const;

export type PreachingCountCategory = (typeof PREACHING_COUNT_GROUPS)[number]["key"];
export type PreachingCountSegment =
  (typeof PREACHING_COUNT_GROUPS)[number]["segments"][number]["key"];

export interface PreachingCount {
  category: PreachingCountCategory;
  segment: PreachingCountSegment;
  count: number;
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
  preachingCountTotal: number;
  preachingCounts: PreachingCount[];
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
