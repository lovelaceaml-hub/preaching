import "server-only";

import type { RoomsSnapshotView, RoomReservationView } from "@/components/rooms/RoomsApp";
import type { WorshipAppSnapshot, WorshipServiceSlot } from "@/lib/worship/types";
import type { PublicRoomBooking, PublicWorshipService } from "@/lib/firebase-public-schedules";

function nowIso(): string {
  return new Date().toISOString();
}

function publicId(prefix: string, ...parts: Array<string | number>): string {
  return [prefix, ...parts]
    .join("_")
    .replace(/[^a-zA-Z0-9_-]+/g, "-");
}

/** The days the public lobby board offers: today plus the coming Tuesdays and Saturdays. */
export function publicRoomEligibleDates(now = new Date()): string[] {
  return publicRoomDates(now);
}

function publicRoomDates(now = new Date()): string[] {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const today = `${get("year")}-${get("month")}-${get("day")}`;
  const addDays = (date: string, days: number) => {
    const next = new Date(`${date}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + days);
    return next.toISOString().slice(0, 10);
  };
  const dates = [today];
  for (let offset = 0; offset <= 6; offset += 1) {
    const date = addDays(today, offset);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (weekday === 2 || weekday === 6) dates.push(date);
  }
  return [...new Set(dates)].sort();
}

function serviceSlot(service: PublicWorshipService): WorshipServiceSlot {
  const label = `${service.worship} ${service.service}`.toLowerCase();
  if (label.includes("tuesday")) return "tuesday";
  if (label.includes("morning")) return "saturday_morning";
  if (label.includes("afternoon")) return "saturday_afternoon";
  if (label.includes("evening")) return "saturday_evening";
  return "special";
}

/**
 * Keeps the established Worship Timeline design while replacing only its
 * fictional fixture with the schedule-only Firebase projection.
 */
export function worshipTimelineSnapshot(services: PublicWorshipService[]): WorshipAppSnapshot {
  const generatedAt = nowIso();
  const roles = [...new Set(services.flatMap((service) => Object.keys(service.assignments)))];
  const roleIds = new Map(roles.map((role, index) => [role, publicId("public_role", index, role)]));

  return {
    capabilities: {
      userId: "public-schedule",
      accountRole: "member",
      departmentIds: [],
      coordinatedDepartmentIds: [],
      canViewPublishedSchedule: true,
      canManageOrganization: false,
    },
    departments: [{
      id: "public-worship-duty",
      name: "Worship Duty",
      slug: "worship-duty",
      sortOrder: 1,
      defaultAssignmentMode: "manual",
      autoAssignStrategy: "balanced",
      rosterRevision: 1,
      archivedAt: null,
      createdAt: generatedAt,
      updatedAt: generatedAt,
    }],
    dutyRoles: roles.map((role, index) => ({
      id: roleIds.get(role) ?? publicId("public_role", index, role),
      departmentId: "public-worship-duty",
      name: role,
      stableKey: publicId("role", role),
      sheetColumnKey: "",
      sheetHeader: role,
      positionsPerService: 1,
      isPresider: /presider/i.test(role),
      sortOrder: index + 1,
      archivedAt: null,
      createdAt: generatedAt,
      updatedAt: generatedAt,
    })),
    services: services.map((service, serviceIndex) => {
      const id = publicId("public_service", serviceIndex, service.date, service.time);
      const name = [service.worship, service.service].filter(Boolean).join(" · ") || "Worship service";
      return {
        id,
        serviceDate: service.date,
        slot: serviceSlot(service),
        name,
        localStartTime: `${service.time}:00`,
        durationMinutes: 90,
        timezone: "America/Los_Angeles",
        state: "published" as const,
        source: "sheet" as const,
        sheetRowKey: null,
        sheetRevision: "firebase-public-schedule",
        version: 1,
        publishedAt: generatedAt,
        createdAt: generatedAt,
        updatedAt: generatedAt,
        assignments: Object.entries(service.assignments).map(([role, member], assignmentIndex) => ({
          id: publicId("public_assignment", serviceIndex, assignmentIndex, role),
          serviceId: id,
          dutyRoleId: roleIds.get(role) ?? publicId("public_role", role),
          rosterEntryId: publicId("public_member", serviceIndex, assignmentIndex, member),
          position: 1,
          state: "published" as const,
          source: "manual" as const,
          publishBatchId: null,
          acknowledgedAt: null,
          createdAt: generatedAt,
          updatedAt: generatedAt,
          roleName: role,
          isPresider: /presider/i.test(role),
          departmentId: "public-worship-duty",
          departmentName: "Worship Duty",
          memberUserId: null,
          memberDisplayName: member,
          isOwnDuty: false,
          changeRequestedByMember: false,
        })),
      };
    }),
    rosterConfirmations: [],
    ownRosterEntries: [],
    unavailabilityOverrideOptions: [],
  };
}

/**
 * Keeps the established Rooms availability design while showing the exact
 * read-only four-room timetable returned by the Firebase lobby projection.
 */
export function roomsScheduleSnapshot(bookings: PublicRoomBooking[]): RoomsSnapshotView {
  const generatedAt = nowIso();
  const eligibleDates = publicRoomDates();
  const schedule: RoomReservationView[] = bookings.map((booking, index) => ({
    id: publicId("public_room_booking", index, booking.date, booking.room, booking.start, booking.end),
    date: booking.date,
    start: booking.start,
    end: booking.end,
    originalEnd: booking.end,
    displayName: booking.name,
    purpose: "other",
    purposeDetails: undefined,
    status: "confirmed",
    isMine: false,
    allocations: [{
      resourceType: "room",
      unitId: booking.room,
      label: `Study Room ${booking.room.replace("room-", "")}`,
    }],
    endedEarlyAt: null,
    cancelledAt: null,
    createdAt: generatedAt,
    version: 1,
  }));

  return {
    date: eligibleDates[0] ?? new Date().toISOString().slice(0, 10),
    eligibleDates,
    capabilities: {
      userId: "public-schedule",
      accountRole: "member",
      canManage: false,
      canAppointCoordinators: false,
    },
    units: [1, 2, 3, 4].map((unitNumber) => ({
      id: `room-${unitNumber}`,
      resourceType: "room" as const,
      unitNumber,
      label: `Study Room ${unitNumber}`,
    })),
    schedule,
    myReservations: [],
  };
}

/**
 * Adapts the server-side public Rooms projection to the existing read-only
 * availability board. The projection already contains only shortened names,
 * coarse purposes, confirmed reservations, and study rooms.
 */
export function publicRoomScheduleSnapshot(snapshot: {
  date: string;
  reservations: Array<{ unitId: string; start: string; end: string; name: string; purpose: string }>;
}): RoomsSnapshotView {
  const generatedAt = nowIso();
  const schedule: RoomReservationView[] = snapshot.reservations.map((reservation, index) => ({
    id: publicId("public_room_reservation", index, snapshot.date, reservation.unitId, reservation.start, reservation.end),
    date: snapshot.date,
    start: reservation.start,
    end: reservation.end,
    originalEnd: reservation.end,
    displayName: reservation.name,
    purpose: "other",
    purposeDetails: undefined,
    status: "confirmed",
    isMine: false,
    allocations: [{
      resourceType: "room",
      unitId: reservation.unitId,
      label: `Study Room ${reservation.unitId.replace("room-", "")}`,
    }],
    endedEarlyAt: null,
    cancelledAt: null,
    createdAt: generatedAt,
    version: 1,
  }));

  return {
    date: snapshot.date,
    eligibleDates: [snapshot.date],
    capabilities: {
      userId: "public-schedule",
      accountRole: "member",
      canManage: false,
      canAppointCoordinators: false,
    },
    units: [1, 2, 3, 4].map((unitNumber) => ({
      id: `room-${unitNumber}`,
      resourceType: "room" as const,
      unitNumber,
      label: `Study Room ${unitNumber}`,
    })),
    schedule,
    myReservations: [],
  };
}

/**
 * The lobby display's day, taken from the same Firebase feed the public Rooms
 * page reads.
 *
 * The Firebase lobby projection carries no purpose text — it never has, because
 * the lobby board has only ever shown who and when. `purpose` is therefore an
 * empty string rather than an invented label; `RoomsTv` omits the separator when
 * it is blank instead of printing a stray middot.
 */
export function publicRoomsTvSnapshot(
  bookings: PublicRoomBooking[],
  requestedDate?: string | null,
): { date: string; reservations: Array<{ unitId: string; start: string; end: string; name: string; purpose: string }> } {
  const eligible = publicRoomDates();
  const date = requestedDate && eligible.includes(requestedDate)
    ? requestedDate
    : eligible[0] ?? new Date().toISOString().slice(0, 10);

  return {
    date,
    reservations: bookings
      .filter((booking) => booking.date === date)
      .map((booking) => ({
        unitId: booking.room,
        start: booking.start,
        end: booking.end,
        name: booking.name,
        purpose: "",
      }))
      .sort((left, right) => left.start.localeCompare(right.start)),
  };
}
