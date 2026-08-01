export const ROOM_RESOURCE_TYPES = ["room", "whiteboard", "tv"] as const;
export type RoomResourceType = (typeof ROOM_RESOURCE_TYPES)[number];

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
  privilegedPasskeySatisfied: boolean;
}

export interface RoomUnit {
  id: string;
  resourceType: RoomResourceType;
  unitNumber: number;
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
