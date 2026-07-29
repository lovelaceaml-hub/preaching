export type PartnerRole = "member" | "unit_leader" | "group_leader" | "overseer" | "assistant_overseer" | "app_admin";

export type AvailabilityStatus = "available" | "unavailable" | "unsure" | "unknown";
export type AssignmentStatus = "draft" | "published" | "changed" | "cancelled";
export type ConfirmationStatus = "awaiting" | "confirmed" | "changed";

export interface GroupSummary {
  id: string;
  name: string;
}

export interface MemberSummary {
  id: string;
  name: string;
  initials: string;
  groupId: string;
  groupName: string;
  unitName?: string;
  availability: AvailabilityStatus;
  availableRange?: string;
  conflict?: string;
  availabilityByDay?: Record<string, AvailabilityStatus>;
}

export interface LocationSummary {
  id: number;
  label: string;
  name: string;
  detail?: string;
}

export interface AssignmentMember extends MemberSummary {
  confirmation?: ConfirmationStatus;
  confirmationVersion: number;
}

export interface PartnerAssignment {
  id: string;
  version: number;
  dayId: string;
  dateLabel: string;
  time: string;
  location: string;
  locationId?: number;
  locationDetail?: string;
  status: AssignmentStatus;
  members: AssignmentMember[];
  conflict?: string;
}

export interface PlanningDay {
  id: string;
  shortLabel: string;
  dateLabel: string;
  fullDateLabel: string;
  missingAvailability: number;
  needsPartner: number;
  needsLocation: number;
  conflicts: number;
}

export interface AvailabilityDay {
  id: string;
  dayLabel: string;
  dateLabel: string;
  status: AvailabilityStatus;
  start: string;
  end: string;
  slots: Record<string, Exclude<AvailabilityStatus, "unknown">>;
}

export interface PartnerSnapshot {
  currentUser: MemberSummary & { role: PartnerRole };
  ageGroupName: string;
  ageGroupId: string;
  availableAgeGroups: GroupSummary[];
  weekLabel: string;
  weekStart: string;
  planningRevision?: number;
  groups: GroupSummary[];
  days: PlanningDay[];
  members: MemberSummary[];
  assignments: PartnerAssignment[];
  availability: AvailabilityDay[];
  availabilityConfirmed: boolean;
  locations: LocationSummary[];
  lastUpdatedLabel: string;
  companionEnabled: boolean;
}

export interface NewPairInput {
  dayId: string;
  firstMemberId: string;
  partnerId: string;
  time: string;
  location: string;
  locationId: number;
}

export interface SaveResult {
  ok: true;
  message: string;
}
