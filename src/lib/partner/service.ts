// Public entry point for the Partner service. The implementation is split by
// area under ./service-modules/; this file keeps every existing import path
// working unchanged.

export {
  resetAuthorizationTableCacheForTests,
} from "./service-modules/shared";

export {
  replaceLeader,
  listGlobalRoles,
  appointGlobalRole,
  endGlobalRole,
  appointGroupLeader,
  appointUnitLeader,
  endLeaderAppointment,
} from "./service-modules/leadership";

export {
  listModuleGrants,
  setModuleGrant,
  listModuleCatalog,
  createModuleCatalogEntry,
  updateModuleCatalogEntry,
  archiveModule,
  restoreModule,
} from "./service-modules/modules";

export {
  DEFAULT_INVITE_HOURS,
  invitationPlacementFromInput,
  createInvitationRecord,
  createApprovedJoinInvitationRecord,
  createInvitation,
  purgeExpiredInvitationContacts,
  listInvitations,
  type PartnerInvitationReplacementSnapshot,
  type PartnerInvitationAuthorityDiscovery,
  discoverClaimedInvitationAuthority,
  discoverRelatedInvitationAuthority,
  discoverAllClaimedTransitionAuthority,
  revalidateClaimedInvitation,
  previewInvitation,
  acceptInvitation,
  activateClaimedInvitation,
  revokeInvitation,
  resendInvitation,
} from "./service-modules/invitations";

export {
  getOrganization,
  createOrganization,
  createOrganizationBulk,
  updateOrganization,
  previewOrganizationDelete,
  deleteOrganization,
  previewMemberDelete,
  deleteMember,
  previewOrganizationArchive,
  setOrganizationArchived,
  getMembers,
} from "./service-modules/organizations";

export {
  actorDto,
  loadMemberHomeCatalog,
  actorFromSessionToken,
  activeActorForUser,
  createSession,
  renewSessionIfNeeded,
  bootstrapAdmin,
  revokeSession,
  revokeSessionToken,
  setUsername,
} from "./service-modules/sessions";

export {
  createSelfAssignment,
  reviewSelfAssignment,
  cancelAssignment,
  createAssignment,
  updateAssignment,
  publishPlanningWeek,
  confirmAssignment,
} from "./service-modules/assignments";

export {
  updateMemberProfile,
  moveMembership,
  setMembershipActive,
} from "./service-modules/memberships";

export {
  setAvailability,
  confirmWeeklyAvailability,
  getAvailabilityTemplate,
} from "./service-modules/availability";

export {
  getCalendar,
  markNotificationsRead,
  getAudit,
} from "./service-modules/calendar";

export {
  createPlanningWeek,
  generateSuggestions,
  reviewSuggestion,
} from "./service-modules/planning";

export {
  getLocationPreferences,
  listLocationRequests,
  setLocationFavorite,
  requestLocation,
  reviewLocationRequest,
  changeAssignmentLocation,
} from "./service-modules/locations";
