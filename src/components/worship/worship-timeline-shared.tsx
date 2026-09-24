"use client";

import { type WorshipToolPanel } from "@/components/worship/WorshipCoordinatorTools";

export type WorshipTimelineRole = "coordinator" | "member";
export type WorshipPanel =
  | WorshipToolPanel
  | "admin"
  | "availability"
  | "songs";
export type WorshipTimelineScreen =
  | "schedule"
  | "assign"
  | "review"
  | "published"
  | "empty"
  | "loading"
  | "error"
  | "success";

type WorkspaceRole = {
  id: string;
  name: string;
  isPresider: boolean;
  sheetColumnKey: string;
  positionsPerService: number;
  sortOrder: number;
};

export type WorkspaceRosterEntry = {
  id: string;
  userId: string | null;
  displayName: string;
  active: boolean;
  fixedOrder: number | null;
};

type WorkspaceService = {
  id: string;
  serviceDate: string;
  slot: string;
  name: string;
  localStartTime: string;
  state: string;
  sheetRowKey: string | null;
  sheetRevision: string | null;
  version: number;
};

export type WorkspaceAssignment = {
  id: string;
  serviceId: string;
  dutyRoleId: string;
  rosterEntryId: string;
  position: number;
  state: string;
  source: string;
  acknowledgedAt: string | null;
};

export type WorshipDepartmentWorkspace = {
  department: {
    id: string;
    name: string;
    defaultAssignmentMode: string;
    autoAssignStrategy: string;
    rosterRevision: number;
  };
  rosterConfirmation: {
    currentRevision: number;
    confirmedRevision: number | null;
    confirmedAt: string | null;
    isCurrent: boolean;
  };
  roles: WorkspaceRole[];
  roster: WorkspaceRosterEntry[];
  services: WorkspaceService[];
  assignments: WorkspaceAssignment[];
  publishBatches: Array<{
    id: string;
    state: string;
    expectedRevision: string;
    observedRevision: string | null;
    requestedAt: string;
    verifiedAt: string | null;
    errorCode: string | null;
  }>;
};

export type PublishPreview = {
  departmentId: string;
  expectedRevision: string;
  previewToken: string;
  assignmentCount: number;
  serviceCount: number;
  affectedServices: Array<{ id: string; serviceDate: string; name: string; localStartTime: string }>;
  gapCount: number;
  unlinkedCount: number;
  unlinkedAssignees: Array<{ rosterEntryId: string; displayName: string }>;
  warningsRequireAcknowledgement: boolean;
  changes: Array<{
    rowKey: string;
    columnKey: string;
    value: string;
  }>;
};

export const coordinatorSteps: Array<{
  id: Extract<WorshipTimelineScreen, "schedule" | "assign" | "review" | "published">;
  label: string;
}> = [
  { id: "schedule", label: "Services" },
  { id: "assign", label: "Assign" },
  { id: "review", label: "Review" },
  { id: "published", label: "Publish" },
];

export const stateScreens: Array<{
  id: Extract<WorshipTimelineScreen, "empty" | "loading" | "error" | "success">;
  label: string;
}> = [
  { id: "empty", label: "Empty" },
  { id: "loading", label: "Loading" },
  { id: "error", label: "Error" },
  { id: "success", label: "Success" },
];

export function displayTime(value: string): string {
  const [hours = "0", minutes = "00"] = value.split(":");
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minutes} ${hour >= 12 ? "PM" : "AM"}`;
}

export function serviceMonth(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date(`${value}T12:00:00-07:00`));
}

export function serviceDateParts(value: string): {
  day: string;
  date: string;
  month: string;
  long: string;
} {
  const date = new Date(`${value}T12:00:00-07:00`);
  return {
    day: new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      timeZone: "America/Los_Angeles",
    }).format(date),
    date: new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      timeZone: "America/Los_Angeles",
    }).format(date),
    month: new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: "America/Los_Angeles",
    }).format(date),
    long: new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: "America/Los_Angeles",
    }).format(date),
  };
}

export function initials(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}
