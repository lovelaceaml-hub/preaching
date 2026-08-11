import {
  requireDepartmentCoordinator,
  requireSelfOrWorshipAdmin,
  requireWorshipAdmin,
} from "./authorization";
import type {
  WorshipCapabilities,
  WorshipDepartmentFeatureSettings,
  WorshipMemberPreferences,
  WorshipOrganizationSettings,
} from "./types";
import { WorshipDataError } from "./types";

export const WORSHIP_PERMANENT_SAFEGUARDS = [
  "authentication",
  "authorization",
  "conflict_checks",
  "compatible_role_rules",
  "sheet_verification",
  "audit_logging",
  "private_note_protection",
  "coordinator_gap_visibility",
  "unlinked_account_warnings",
] as const;

export const DEFAULT_WORSHIP_ORGANIZATION_SETTINGS: WorshipOrganizationSettings = {
  alertsEnabled: true,
  calendarEnabled: true,
  fullTeamExpansionEnabled: true,
  songsEnabled: true,
  memberHistoryEnabled: true,
  availabilityEnabled: true,
  aggregateUsageEnabled: true,
  updatedAt: "1970-01-01T00:00:00.000Z",
};

export function defaultWorshipDepartmentSettings(
  departmentId: string,
): WorshipDepartmentFeatureSettings {
  return {
    departmentId,
    changeRequestsEnabled: true,
    autoAssignEnabled: true,
    memberResponsesEnabled: true,
    roleGuidanceEnabled: true,
    requestClaimingEnabled: true,
    updatedAt: "1970-01-01T00:00:00.000Z",
  };
}

export const DEFAULT_WORSHIP_MEMBER_PREFERENCES: WorshipMemberPreferences = {
  alertsEnabled: false,
  assignmentAlertsEnabled: false,
  timedRemindersEnabled: false,
  changeRequestUpdatesEnabled: false,
  reminderOffsetsMinutes: [1440, 120],
  calendarAlarmOffsetsMinutes: [1440, 120],
  offlineOwnDutiesEnabled: false,
  calendarFeedActive: false,
  updatedAt: null,
};

export function preferencesWhenAlertsEnabled(
  current: WorshipMemberPreferences,
): WorshipMemberPreferences {
  return {
    ...current,
    alertsEnabled: true,
    assignmentAlertsEnabled: true,
    timedRemindersEnabled: true,
    changeRequestUpdatesEnabled: true,
    reminderOffsetsMinutes:
      current.reminderOffsetsMinutes.length > 0
        ? current.reminderOffsetsMinutes
        : [1440, 120],
  };
}

export function validateReminderOffsets(value: readonly number[]): number[] {
  const normalized = [...new Set(value)].sort((a, b) => b - a);
  if (
    normalized.length > 6 ||
    normalized.some(
      (offset) => !Number.isInteger(offset) || offset <= 0 || offset > 10_080,
    )
  ) {
    throw new WorshipDataError(
      "invalid_reminder_timing",
      "Choose up to six reminder times between one minute and seven days early.",
      400,
    );
  }
  return normalized;
}

export function requireWorshipSettingsAuthority(
  capabilities: WorshipCapabilities,
  scope:
    | { type: "organization" }
    | { type: "department"; departmentId: string }
    | { type: "member"; userId: string },
): void {
  if (scope.type === "organization") {
    requireWorshipAdmin(capabilities);
    return;
  }
  if (scope.type === "department") {
    requireDepartmentCoordinator(capabilities, scope.departmentId);
    return;
  }
  requireSelfOrWorshipAdmin(capabilities, scope.userId);
}

export function effectiveWorshipFeatureAccess({
  organization = DEFAULT_WORSHIP_ORGANIZATION_SETTINGS,
  department,
  member = DEFAULT_WORSHIP_MEMBER_PREFERENCES,
}: {
  organization?: WorshipOrganizationSettings;
  department?: WorshipDepartmentFeatureSettings;
  member?: WorshipMemberPreferences;
}) {
  return {
    fullTeamExpansion: organization.fullTeamExpansionEnabled,
    songs: organization.songsEnabled,
    memberHistory: organization.memberHistoryEnabled,
    availability: organization.availabilityEnabled,
    aggregateUsage: organization.aggregateUsageEnabled,
    changeRequests:
      organization.availabilityEnabled &&
      (department?.changeRequestsEnabled ?? true),
    autoAssign: department?.autoAssignEnabled ?? true,
    memberResponses: department?.memberResponsesEnabled ?? true,
    roleGuidance: department?.roleGuidanceEnabled ?? true,
    requestClaiming: department?.requestClaimingEnabled ?? true,
    assignmentAlerts:
      organization.alertsEnabled &&
      member.alertsEnabled &&
      member.assignmentAlertsEnabled,
    timedReminders:
      organization.alertsEnabled &&
      member.alertsEnabled &&
      member.timedRemindersEnabled,
    changeRequestUpdates:
      organization.alertsEnabled &&
      member.alertsEnabled &&
      member.changeRequestUpdatesEnabled,
    calendar:
      organization.calendarEnabled && member.calendarFeedActive,
    offlineOwnDuties: member.offlineOwnDutiesEnabled,
    permanentSafeguards: WORSHIP_PERMANENT_SAFEGUARDS,
  } as const;
}
