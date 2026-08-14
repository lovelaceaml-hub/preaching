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
