// Fixture provenance: fictional, synthetic Rooms preview data authored for this repository; no real member, unit, or booking identity.
import type { RoomPurpose, RoomResourceType } from "@/lib/rooms/types";

import type { RoomReservationView, RoomsSnapshotView } from "./RoomsApp";

const units = [
  ...Array.from({ length: 4 }, (_, index) => ({ id: `room-${index + 1}`, resourceType: "room" as const, unitNumber: index + 1, label: `Study Room ${index + 1}` })),
  ...Array.from({ length: 5 }, (_, index) => ({ id: `wb-${index + 1}`, resourceType: "whiteboard" as const, unitNumber: index + 1, label: `Whiteboard ${index + 1}` })),
  ...Array.from({ length: 3 }, (_, index) => ({ id: `tv-${index + 1}`, resourceType: "tv" as const, unitNumber: index + 1, label: `TV ${index + 1}` })),
];

function reservation(input: {
  id: string;
  date: string;
  start: string;
  end: string;
  name: string;
  purpose: RoomPurpose;
  resourceType: RoomResourceType;
  unitId: string;
  mine?: boolean;
}): RoomReservationView {
  return {
    id: input.id,
    date: input.date,
    start: input.start,
    end: input.end,
    originalEnd: input.end,
    displayName: input.name,
    purpose: input.purpose,
    purposeDetails: "",
    status: "confirmed",
    isMine: input.mine ?? false,
    ownerUserId: input.mine ? "usr_preview" : undefined,
    allocations: [{
      resourceType: input.resourceType,
      unitId: input.unitId,
      label: units.find((unit) => unit.id === input.unitId)?.label ?? input.unitId,
    }],
    endedEarlyAt: null,
    cancelledAt: null,
    createdAt: "2026-07-31T18:00:00.000Z",
    version: 1,
  };
}

const schedule = [
  reservation({ id: "rrsv_preview_1", date: "2026-08-01", start: "10:00", end: "12:00", name: "Elena M.", purpose: "contact", resourceType: "room", unitId: "room-1" }),
  reservation({ id: "rrsv_preview_grace", date: "2026-08-01", start: "10:00", end: "10:30", name: "Grace L.", purpose: "contact", resourceType: "room", unitId: "room-2" }),
  reservation({ id: "rrsv_preview_2", date: "2026-08-01", start: "10:30", end: "11:30", name: "Isaac V.", purpose: "meeting", resourceType: "room", unitId: "room-2" }),
  reservation({ id: "rrsv_preview_3", date: "2026-08-01", start: "10:00", end: "11:30", name: "Grace L.", purpose: "new-member", resourceType: "room", unitId: "room-3", mine: true }),
  reservation({ id: "rrsv_preview_4", date: "2026-08-01", start: "10:00", end: "11:00", name: "Isaac V.", purpose: "meeting", resourceType: "whiteboard", unitId: "wb-1" }),
  reservation({ id: "rrsv_preview_5", date: "2026-08-01", start: "10:00", end: "11:00", name: "Grace L.", purpose: "new-member", resourceType: "tv", unitId: "tv-1" }),
];

const mine = [
  reservation({ id: "rrsv_preview_mine_1", date: "2026-08-01", start: "10:30", end: "11:30", name: "Grace L.", purpose: "contact", resourceType: "room", unitId: "room-4", mine: true }),
  reservation({ id: "rrsv_preview_mine_2", date: "2026-08-04", start: "14:00", end: "15:00", name: "Grace L.", purpose: "new-member", resourceType: "tv", unitId: "tv-1", mine: true }),
];

export function roomsPreviewSnapshot(options: { coordinator?: boolean; empty?: boolean } = {}): RoomsSnapshotView {
  return {
    date: "2026-08-01",
    eligibleDates: ["2026-08-01", "2026-08-04"],
    capabilities: {
      userId: "usr_preview",
      accountRole: options.coordinator ? "admin" : "member",
      canManage: options.coordinator ?? false,
      canAppointCoordinators: options.coordinator ?? false,
    },
    units,
    schedule,
    myReservations: options.empty ? [] : mine,
    services: [
      { start: "15:00", end: "16:00", label: "Afternoon service" },
      { start: "20:00", end: "21:00", label: "Evening service" },
    ],
    closures: [],
  };
}
