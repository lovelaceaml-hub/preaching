// Fixture provenance: fictional, synthetic Worship preview roster and services; no real member identity.
import type {
  WorshipDepartmentWorkspace,
} from "@/components/worship/WorshipTimelineApp";
import type { WorshipAppSnapshot } from "@/lib/worship/types";

const WORSHIP_PREVIEW_TIMEZONE = "America/Los_Angeles";
const REFERENCE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TUESDAY = 2;
// Original fixture spacing: the Tuesday service fell on 2026-08-11 and the
// Saturday services fell on 2026-08-15, four days later. Keep that gap so the
// weekday pattern (Tuesday, then the following Saturday) is unchanged.
const DAYS_FROM_TUESDAY_TO_SATURDAY = 4;

function formatDateInTimezone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function addDays(value: string, days: number): string {
  const date = parseDateOnly(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function nextWeekdayOnOrAfter(reference: string, targetDayOfWeek: number): string {
  const diff = (targetDayOfWeek - parseDateOnly(reference).getUTCDay() + 7) % 7;
  return addDays(reference, diff);
}

/**
 * Resolves the reference date the Worship preview fixture builds its service
 * dates from. Reads the optional `LV_ZION_PREVIEW_REFERENCE_DATE` (YYYY-MM-DD)
 * environment override so tests can pin a deterministic date; otherwise
 * returns today's date in the app's timezone (America/Los_Angeles).
 */
export function worshipPreviewReferenceDate(): string {
  const override = process.env.LV_ZION_PREVIEW_REFERENCE_DATE;
  if (override && REFERENCE_DATE_PATTERN.test(override)) {
    return override;
  }
  return formatDateInTimezone(new Date(), WORSHIP_PREVIEW_TIMEZONE);
}

const referenceDate = worshipPreviewReferenceDate();
// The next Tuesday on or after the reference date, and the Saturday that
// follows it, matching the original fixture's weekday pattern and spacing.
const previewTuesdayServiceDate = nextWeekdayOnOrAfter(referenceDate, TUESDAY);
const previewSaturdayServiceDate = addDays(
  previewTuesdayServiceDate,
  DAYS_FROM_TUESDAY_TO_SATURDAY,
);

export const worshipPreviewWorkspace: WorshipDepartmentWorkspace = {
  department: {
    id: "wdep_preview",
    name: "Worship",
    defaultAssignmentMode: "manual",
    autoAssignStrategy: "balanced",
    rosterRevision: 4,
  },
  rosterConfirmation: {
    currentRevision: 4,
    confirmedRevision: 4,
    confirmedAt: "2026-07-24T18:00:00.000Z",
    isCurrent: true,
  },
  roles: [
    {
      id: "wrole_presider",
      name: "Presider",
      isPresider: true,
      sheetColumnKey: "I",
      positionsPerService: 1,
      sortOrder: 1,
    },
    {
      id: "wrole_opening",
      name: "Opening prayer",
      isPresider: false,
      sheetColumnKey: "J",
      positionsPerService: 1,
      sortOrder: 2,
    },
    {
      id: "wrole_songs",
      name: "Song support",
      isPresider: false,
      sheetColumnKey: "K",
      positionsPerService: 1,
      sortOrder: 3,
    },
    {
      id: "wrole_closing",
      name: "Closing prayer",
      isPresider: false,
      sheetColumnKey: "L",
      positionsPerService: 1,
      sortOrder: 4,
    },
  ],
  roster: [
    {
      id: "wros_alexis",
      userId: "usr_preview",
      displayName: "Alexis Reed",
      active: true,
      fixedOrder: 1,
    },
    {
      id: "wros_jordan",
      userId: null,
      displayName: "Jordan Ellis",
      active: true,
      fixedOrder: 2,
    },
    {
      id: "wros_morgan",
      userId: null,
      displayName: "Morgan Hale",
      active: true,
      fixedOrder: 3,
    },
    {
      id: "wros_casey",
      userId: null,
      displayName: "Casey Brooks",
      active: true,
      fixedOrder: 4,
    },
  ],
  services: [
    {
      id: "wsvc_tue",
      serviceDate: previewTuesdayServiceDate,
      slot: "tuesday",
      name: "Tuesday service",
      localStartTime: "19:30:00",
      state: "draft",
      sheetRowKey: "service-tue",
      sheetRevision: "preview-revision-18",
      version: 1,
    },
    {
      id: "wsvc_sat_am",
      serviceDate: previewSaturdayServiceDate,
      slot: "saturday_morning",
      name: "Morning service",
      localStartTime: "10:00:00",
      state: "draft",
      sheetRowKey: "service-sat-am",
      sheetRevision: "preview-revision-18",
      version: 1,
    },
    {
      id: "wsvc_sat_pm",
      serviceDate: previewSaturdayServiceDate,
      slot: "saturday_afternoon",
      name: "Afternoon service",
      localStartTime: "14:30:00",
      state: "draft",
      sheetRowKey: "service-sat-pm",
      sheetRevision: "preview-revision-18",
      version: 1,
    },
    {
      id: "wsvc_sat_eve",
      serviceDate: previewSaturdayServiceDate,
      slot: "saturday_evening",
      name: "Evening service",
      localStartTime: "19:30:00",
      state: "draft",
      sheetRowKey: "service-sat-eve",
      sheetRevision: "preview-revision-18",
      version: 1,
    },
  ],
  assignments: [
    {
      id: "wasg_presider",
      serviceId: "wsvc_sat_pm",
      dutyRoleId: "wrole_presider",
      rosterEntryId: "wros_alexis",
      position: 1,
      state: "draft",
      source: "manual",
      acknowledgedAt: null,
    },
    {
      id: "wasg_opening",
      serviceId: "wsvc_sat_pm",
      dutyRoleId: "wrole_opening",
      rosterEntryId: "wros_jordan",
      position: 1,
      state: "draft",
      source: "manual",
      acknowledgedAt: null,
    },
    {
      id: "wasg_songs",
      serviceId: "wsvc_sat_pm",
      dutyRoleId: "wrole_songs",
      rosterEntryId: "wros_morgan",
      position: 1,
      state: "draft",
      source: "manual",
      acknowledgedAt: null,
    },
  ],
  publishBatches: [],
};

export const worshipPreviewSnapshot: WorshipAppSnapshot = {
  capabilities: {
    userId: "usr_preview",
    accountRole: "coordinator",
    departmentIds: ["wdep_preview"],
    coordinatedDepartmentIds: ["wdep_preview"],
    canViewPublishedSchedule: true,
    canManageOrganization: false,
  },
  departments: [
    {
      id: "wdep_preview",
      name: "Worship",
      slug: "worship",
      sortOrder: 1,
      defaultAssignmentMode: "manual",
      autoAssignStrategy: "balanced",
      rosterRevision: 4,
      archivedAt: null,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-24T18:00:00.000Z",
    },
  ],
  dutyRoles: worshipPreviewWorkspace.roles.map((role) => ({
    id: role.id,
    departmentId: "wdep_preview",
    name: role.name,
    stableKey: role.id.replace("wrole_", ""),
    sheetColumnKey: role.sheetColumnKey,
    sheetHeader: role.name,
    positionsPerService: role.positionsPerService,
    isPresider: role.isPresider,
    sortOrder: role.sortOrder,
    archivedAt: null,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-24T18:00:00.000Z",
  })),
  services: [
    {
      id: "wsvc_sat_pm",
      serviceDate: previewSaturdayServiceDate,
      slot: "saturday_afternoon",
      name: "Afternoon service",
      localStartTime: "14:30:00",
      durationMinutes: 120,
      timezone: "America/Los_Angeles",
      state: "published",
      source: "sheet",
      sheetRowKey: "service-sat-pm",
      sheetRevision: "preview-revision-19",
      version: 2,
      publishedAt: "2026-08-01T23:18:00.000Z",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-08-01T23:18:00.000Z",
      assignments: [
        {
          id: "wasg_member_presider",
          serviceId: "wsvc_sat_pm",
          dutyRoleId: "wrole_presider",
          rosterEntryId: "wros_alexis",
          position: 1,
          state: "published",
          source: "manual",
          publishBatchId: "wpub_preview",
          acknowledgedAt: null,
          createdAt: "2026-07-24T18:00:00.000Z",
          updatedAt: "2026-08-01T23:18:00.000Z",
          roleName: "Presider",
          isPresider: true,
          departmentId: "wdep_preview",
          departmentName: "Worship",
          memberUserId: "usr_preview",
          memberDisplayName: "Alexis Reed",
          isOwnDuty: true,
          changeRequestedByMember: false,
        },
        {
          id: "wasg_member_opening",
          serviceId: "wsvc_sat_pm",
          dutyRoleId: "wrole_opening",
          rosterEntryId: "wros_jordan",
          position: 1,
          state: "published",
          source: "manual",
          publishBatchId: "wpub_preview",
          acknowledgedAt: null,
          createdAt: "2026-07-24T18:00:00.000Z",
          updatedAt: "2026-08-01T23:18:00.000Z",
          roleName: "Opening prayer",
          isPresider: false,
          departmentId: "wdep_preview",
          departmentName: "Worship",
          memberUserId: null,
          memberDisplayName: "Jordan Ellis",
          isOwnDuty: false,
          changeRequestedByMember: false,
        },
      ],
    },
    {
      id: "wsvc_tue_published",
      serviceDate: previewTuesdayServiceDate,
      slot: "tuesday",
      name: "Tuesday service",
      localStartTime: "19:30:00",
      durationMinutes: 90,
      timezone: "America/Los_Angeles",
      state: "published",
      source: "sheet",
      sheetRowKey: "service-tue",
      sheetRevision: "preview-revision-19",
      version: 2,
      publishedAt: "2026-08-01T23:18:00.000Z",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-08-01T23:18:00.000Z",
      assignments: [],
    },
    {
      id: "wsvc_sat_eve_published",
      serviceDate: previewSaturdayServiceDate,
      slot: "saturday_evening",
      name: "Evening service",
      localStartTime: "19:30:00",
      durationMinutes: 120,
      timezone: "America/Los_Angeles",
      state: "published",
      source: "sheet",
      sheetRowKey: "service-sat-eve",
      sheetRevision: "preview-revision-19",
      version: 2,
      publishedAt: "2026-08-01T23:18:00.000Z",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-08-01T23:18:00.000Z",
      assignments: [],
    },
  ],
  rosterConfirmations: [
    {
      departmentId: "wdep_preview",
      currentRevision: 4,
      confirmedRevision: 4,
      confirmedAt: "2026-07-24T18:00:00.000Z",
      isCurrent: true,
    },
  ],
  ownRosterEntries: [
    {
      departmentId: "wdep_preview",
      rosterEntryId: "wros_alexis",
      departmentName: "Worship",
      displayName: "Alexis Reed",
    },
  ],
  unavailabilityOverrideOptions: [
    {
      requestId: "wuor_preview",
      departmentId: "wdep_preview",
      departmentName: "Worship",
      rosterEntryId: "wros_alexis",
      serviceId: "wsvc_sat_pm",
      serviceDate: previewSaturdayServiceDate,
      serviceName: "Afternoon service",
      localStartTime: "14:30:00",
      dutyRoleId: "wrole_presider",
      roleName: "Presider",
      position: 1,
      confirmedAt: null,
    },
  ],
};
