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
