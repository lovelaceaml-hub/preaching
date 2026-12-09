// Public entry point for the Worship service. The implementation is split by
// area under ./service-modules/; this file keeps every existing import path
// working unchanged.

export {
  audit,
} from "./service-modules/shared";

export {
  SHEET_SERVICE_ID_PATTERN,
  previewCanonicalWorshipSheetImport,
  applyCanonicalWorshipSheetImport,
  createStandardWorshipServiceDrafts,
  previewGeneratedWorshipServiceSheetRows,
  writeGeneratedWorshipServiceSheetRows,
} from "./service-modules/sheet-import";

export {
  listWorshipRoster,
  createWorshipRosterEntry,
  updateWorshipRosterEntry,
  archiveWorshipRosterEntry,
  type RosterCsvRow,
  type RosterCsvPreview,
  previewWorshipRosterCsv,
  importWorshipRosterCsv,
} from "./service-modules/roster";

export {
  saveWorshipAssignmentDraft,
  cancelWorshipAssignment,
  markWorshipAssignmentSeen,
  confirmWorshipAssignment,
  acknowledgeWorshipAssignment,
} from "./service-modules/assignments";

export {
  previewWorshipPublish,
  publishWorshipDepartment,
  publishPreviewToken,
} from "./service-modules/publishing";

export {
  getWorshipDepartmentSettings,
  getWorshipDepartmentWorkspace,
  saveWorshipDepartmentSettings,
  listWorshipResourceLinks,
  createWorshipResourceLink,
  archiveWorshipResourceLink,
  listWorshipCompatibleRolePairs,
  replaceWorshipCompatibleRolePairs,
  createWorshipDepartment,
  updateWorshipDepartment,
  archiveWorshipDepartment,
  deleteUnusedWorshipDepartment,
  previewWorshipDutyRoleColumn,
  createWorshipDutyRole,
  updateWorshipDutyRole,
  archiveWorshipDutyRole,
  deleteUnusedWorshipDutyRole,
} from "./service-modules/departments";

export {
  rankWorshipSongSuggestions,
  suggestWorshipSongs,
  getWorshipSongPlan,
  saveWorshipSongPlan,
  finalizeWorshipSongPlan,
  reopenWorshipSongPlan,
  setWorshipSongPlanVisibility,
} from "./service-modules/songs";

export {
  listWorshipUnavailability,
  revealWorshipSensitiveDetail,
  createWorshipUnavailability,
  revokeWorshipUnavailability,
  confirmWorshipUnavailabilityOverride,
  requestWorshipUnavailabilityOverride,
} from "./service-modules/unavailability";

export {
  submitWorshipChangeRequest,
  approveWorshipChangeRequest,
  listWorshipChangeRequests,
  claimWorshipChangeRequest,
  declineWorshipChangeRequest,
  cancelWorshipChangeRequest,
} from "./service-modules/change-requests";

export {
  previewWorshipRosterMerge,
  mergeWorshipRosterEntries,
} from "./service-modules/roster-merge";

export {
  applyWorshipEntryRepair,
  previewWorshipEntryRepair,
} from "./entry-repair";
