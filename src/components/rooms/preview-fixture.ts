import type { RoomAccessRequest, RoomConsoleAppealItem, RoomConsoleMapProjection, RoomConsoleMember, RoomConsolePushFailure, RoomConsoleQueuesProjection, RoomConsoleReservation, RoomConsoleReservationDetail, RoomConsoleRestorationHold, RoomConsoleSummary, RoomConsoleSuspension, RoomConsoleTransferItem, RoomConsoleWaitlistItem, RoomHoldKind, RoomManualHold, RoomManualHoldDetail, RoomPurpose, RoomResourceType } from "@/lib/rooms/types";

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

function consoleReservation(input: {
  id: string;
  date: string;
  start: string;
  end: string;
  status?: RoomConsoleReservation["status"];
  ownerUserId: string;
  ownerDisplayName: string;
  purpose: RoomPurpose;
  resourceType: RoomResourceType;
  unitId: string;
  started?: boolean;
  blockedReason?: RoomConsoleReservation["editable"]["blockedReason"];
  checkInState?: RoomConsoleReservation["checkInState"];
}): RoomConsoleReservation {
  const legacyHold = input.purpose === "blocked";
  const blockedReason = input.blockedReason ?? (input.started ? "started" : legacyHold ? "legacy_hold" : input.status === "pending_legacy" ? "not_confirmed" : null);
  return {
    id: input.id,
    version: 4,
    date: input.date,
    start: input.start,
    end: input.end,
    status: input.status ?? "confirmed",
    ownerUserId: input.ownerUserId,
    ownerDisplayName: input.ownerDisplayName,
    purpose: input.purpose,
    purposeLabel: legacyHold ? "Hold" : input.purpose === "new-member" ? "New Member" : input.purpose === "contact" ? "Contact" : "Meeting",
    hasDetails: input.purpose === "other",
    hasPrivateNote: input.started ?? false,
    legacyBundle: false,
    allocations: [{
      resourceType: input.resourceType,
      unitId: input.unitId,
      label: units.find((unit) => unit.id === input.unitId)?.label ?? input.unitId,
    }],
    checkInState: input.checkInState ?? null,
    pendingOverride: false,
    pendingTransfer: false,
    started: input.started ?? false,
    editable: { note: true, row: blockedReason === null, blockedReason },
  };
}

function consoleReservationDetail(reservation: RoomConsoleReservation, details: string, privateNote: string | null): RoomConsoleReservationDetail {
  return { ...reservation, details, privateNote };
}

function consoleHold(input: { id: string; date: string; unitId: string; kind: RoomHoldKind; label: string }): RoomManualHold {
  const unit = units.find((item) => item.id === input.unitId);
  return {
    id: input.id,
    resourceType: unit?.resourceType ?? "room",
    unitId: input.unitId,
    unitLabel: unit?.label ?? input.unitId,
    date: input.date,
    kind: input.kind,
    label: input.label,
    createdAt: "2026-07-31T18:00:00.000Z",
    createdByUserId: "usr_preview_coordinator",
    start: "16:00",
    end: "17:00",
  };
}

export function roomsConsolePreviewFixture(): {
  map: RoomConsoleMapProjection;
  queues: RoomConsoleQueuesProjection;
  summary: RoomConsoleSummary;
  details: Record<string, RoomConsoleReservationDetail>;
  holds: Record<string, RoomManualHoldDetail>;
  members: RoomConsoleMember[];
} {
  const date = "2026-08-01";
  const nextDate = "2026-08-04";
  const started = consoleReservation({
    id: "rrsv_console_started",
    date,
    start: "10:00",
    end: "11:00",
    ownerUserId: "usr_preview",
    ownerDisplayName: "Grace Lee",
    purpose: "contact",
    resourceType: "room",
    unitId: "room-1",
    started: true,
    checkInState: "not_checked_in",
  });
  const legacy = consoleReservation({
    id: "rrsv_console_legacy",
    date,
    start: "11:00",
    end: "12:00",
    status: "pending_legacy",
    ownerUserId: "usr_preview_je",
    ownerDisplayName: "J. E.",
    purpose: "meeting",
    resourceType: "room",
    unitId: "room-2",
  });
  const legacyHold = consoleReservation({
    id: "rrsv_console_legacy_hold",
    date,
    start: "12:00",
    end: "13:00",
    ownerUserId: "usr_preview_coordinator",
    ownerDisplayName: "Coordinator",
    purpose: "blocked",
    resourceType: "room",
    unitId: "room-3",
  });
  const whiteboard = consoleReservation({
    id: "rrsv_console_whiteboard",
    date,
    start: "13:00",
    end: "14:00",
    ownerUserId: "usr_preview_isaac",
    ownerDisplayName: "Isaac Vega",
    purpose: "meeting",
    resourceType: "whiteboard",
    unitId: "wb-1",
  });
  const nextReservation = consoleReservation({
    id: "rrsv_console_next_day",
    date: nextDate,
    start: "10:00",
    end: "11:00",
    ownerUserId: "usr_preview_je",
    ownerDisplayName: "J. E.",
    purpose: "new-member",
    resourceType: "room",
    unitId: "room-4",
  });
  const hold = consoleHold({ id: "rhld_console_1", date, unitId: "room-4", kind: "coordinator_reserved", label: "Projector safety check" });
  const restoration: RoomConsoleRestorationHold = {
    holdId: "rrest_console_1",
    publicName: "J. E.",
    displacedUserId: "usr_preview_je",
    resourceType: "room",
    unitId: "room-4",
    date,
    start: "14:00",
    end: "15:00",
    expiresAt: "2026-08-01T21:00:00.000Z",
  };
  const reservations = [started, legacy, legacyHold, whiteboard, nextReservation];
  const members: RoomConsoleMember[] = [
    { id: "usr_preview", displayName: "Grace Lee" },
    { id: "usr_preview_je", displayName: "J. E." },
    { id: "usr_preview_isaac", displayName: "Isaac Vega" },
    { id: "usr_preview_coordinator", displayName: "Coordinator" },
  ];
  const access: RoomAccessRequest = {
    id: "raccess_console_1",
    requesterUserId: "usr_preview_je",
    requesterDisplayName: "J. E.",
    status: "pending",
    requestReason: "Rooms access requested.",
    requestedAt: "2026-07-31T18:00:00.000Z",
    reviewedAt: null,
  };
  const override = {
    id: "rovr_console_1",
    status: "pending",
    requesterUserId: "usr_preview_je",
    requesterDisplayName: "J. E.",
    onBehalfOf: false,
    submittedByUserId: "usr_preview_je",
    date,
    start: "10:00",
    end: "11:00",
    resourceType: "room" as const,
    purpose: "contact" as const,
    correctedPurpose: null,
    priorityLevel: 1,
    effectivePriorityLevel: 1,
    targetReservationId: started.id,
    targetReservationVersion: 4,
    targetCurrentVersion: 4,
    staleTargetVersion: false,
    targetPriorityLevel: 2,
    displacedUserId: started.ownerUserId,
    displacedDisplayName: started.ownerDisplayName,
    exceptionalNeed: false,
    operationalReason: "Fictional operational reason.",
    slotReason: "Fictional slot reason.",
    exceptionalJustification: null,
    submittedAt: "2026-07-31T18:01:00.000Z",
  };
  const appeal: RoomConsoleAppealItem = {
    appealId: "rapl_console_1",
    requestId: "rovr_console_old",
    priorityCategory: "Contact",
    submittedAt: "2026-07-31T18:02:00.000Z",
    requesterPublicName: "J. E.",
  };
  const waitlist: RoomConsoleWaitlistItem = {
    entryId: "rwl_console_1",
    publicName: "Grace L.",
    priorityLevel: 2,
    resourceType: "room",
    date,
    start: "16:00",
    end: "17:00",
    state: "offered",
    position: 1,
    offer: { offerId: "rwlo_console_1", unitId: "room-4", expiresAt: "2026-08-01T20:15:00.000Z", state: "pending" },
  };
  const transfer: RoomConsoleTransferItem = {
    offerId: "rtrf_console_1",
    reservationId: started.id,
    date,
    start: "10:00",
    end: "11:00",
    resourceLabel: "Study Room 1",
    fromPublicName: "Grace L.",
    toPublicName: "J. E.",
    createdAt: "2026-07-31T18:03:00.000Z",
  };
  const pushFailure: RoomConsolePushFailure = {
    notificationId: "rnot_console_1",
    kind: "coordinator_reservation_edited",
    recipientPublicName: "Grace L.",
    lastMinute: true,
    outcome: "failed",
    failureCode: "push_unavailable",
    createdAt: "2026-07-31T18:04:00.000Z",
    attemptedAt: "2026-07-31T18:04:00.000Z",
    retries: 1,
    lastRetryAt: "2026-07-31T18:05:00.000Z",
    reservationId: started.id,
  };
  const suspension: RoomConsoleSuspension = {
    suspensionId: "rsus_console_1",
    userId: "usr_preview_isaac",
    displayName: "Isaac Vega",
    startsAt: "2026-07-31T18:00:00.000Z",
    endsAt: "2026-08-02T18:00:00.000Z",
  };
  const queue = <T,>(items: T[], available = true) => ({ available, count: items.length, items, oldestAgeMinutes: items.length ? 18 : null });
  const queues: RoomConsoleQueuesProjection = {
    date,
    generatedAt: "2026-07-31T18:10:00.000Z",
    queues: {
      access: queue([access]),
      overrides: queue([override]),
      appeals: queue([appeal]),
      waitlist: queue([waitlist]),
      transfers: queue([transfer]),
      issues: queue([{ id: "rissue_console_1", resourceUnitId: "room-2", resourceType: "room", unitLabel: "Study Room 2", status: "open", reportedAt: "2026-07-31T18:07:00.000Z" }]),
      pushFailures: queue([pushFailure]),
      restorations: queue([restoration]),
      misuse: queue([suspension]),
    },
    coordinators: {
      available: true,
      items: [{ id: "rcor_console_1", userId: "usr_preview_coordinator", displayName: "Coordinator", startedAt: "2026-07-01T18:00:00.000Z", endedAt: null }],
      candidates: [{ id: "usr_preview_je", displayName: "J. E.", isActiveCoordinator: false }],
    },
  };
  const queueAges = {
    access: { pending: 1, oldestAgeMinutes: 18 },
    overrides: { pending: 1, oldestAgeMinutes: 18 },
    appeals: { pending: 1, oldestAgeMinutes: 18 },
    waitlist: { pending: 1, oldestAgeMinutes: 18 },
    transfers: { pending: 1, oldestAgeMinutes: 18 },
    issues: { pending: 1, oldestAgeMinutes: 18 },
    pushFailures: { pending: 1, oldestAgeMinutes: 18 },
    restorations: { pending: 1, oldestAgeMinutes: 18 },
    misuse: { pending: 1, oldestAgeMinutes: 18 },
  } as RoomConsoleSummary["queueAges"];
  const summary: RoomConsoleSummary = {
    windowDays: 30,
    generatedAt: "2026-07-31T18:10:00.000Z",
    queueAges,
    outcomesByCategory: [{ priorityLevel: 1, outcome: "equivalent_move", count: 2 }],
    lastMinuteChanges: 2,
    pushFailures: { open: 1, retried: 1, resolved: 0 },
    restorations: { holdsCreated: 1, claimed: 1, expired: 0 },
    misuseFlags: { activeSuspensions: 1, suspensionsInWindow: 1 },
    coordinatorEdits: 3,
    manualHoldsCreated: 1,
    activeManualHolds: 1,
  };
  const details: Record<string, RoomConsoleReservationDetail> = {
    [started.id]: consoleReservationDetail(started, "Fictional contact details.", "Fictional private note."),
    [legacy.id]: consoleReservationDetail(legacy, "", null),
    [legacyHold.id]: consoleReservationDetail(legacyHold, "", null),
    [whiteboard.id]: consoleReservationDetail(whiteboard, "", null),
    [nextReservation.id]: consoleReservationDetail(nextReservation, "", null),
  };
  const holds: Record<string, RoomManualHoldDetail> = {
    [hold.id]: { ...hold, reason: "Fictional safety inspection reason for the preview." },
  };
  const map: RoomConsoleMapProjection = {
    date,
    dates: [date, nextDate],
    today: date,
    lastUpdatedAt: "2026-07-31T18:10:00.000Z",
    capabilities: {
      userId: "usr_preview_coordinator",
      accountRole: "admin",
      canManage: true,
      canAppointCoordinators: true,
      features: { memberBooking: true, priorityWorkflows: true, dayOfEnhancements: true },
    },
    units,
    serviceBands: [{ start: "15:00", end: "16:00", label: "Afternoon service" }, { start: "20:00", end: "21:00", label: "Evening service" }],
    closures: [{ id: "closure_console_1", start: "18:00", end: "19:00", label: "Maintenance closure", blockType: "maintenance" }],
    reservations,
    holds: [hold],
    restorationHolds: [restoration],
  };
  return { map, queues, summary, details, holds, members };
}
