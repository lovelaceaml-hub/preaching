export type MemberStatus = "active" | "pending" | "inactive";
export type InviteStatus = "pending" | "setting_up" | "accepted" | "expired" | "revoked";
export type OrganizationRole = "member" | "unit_leader" | "group_leader";
export type MemberTitle = "pastor" | "elder" | "missionary" | "deacon" | "brother" | "sister";

export interface UnitRecord {
  id: string;
  name: string;
  memberCount: number;
  leaderName?: string;
  leaderTitle?: MemberTitle;
  leaderAppointmentId?: string;
  archived?: boolean;
}

export interface GroupRecord {
  id: string;
  name: string;
  memberCount: number;
  leaderName?: string;
  leaderTitle?: MemberTitle;
  leaderAppointmentId?: string;
  units: UnitRecord[];
  archived?: boolean;
}

export interface AgeGroupRecord {
  id: string;
  name: string;
  memberCount: number;
  groups: GroupRecord[];
  archived?: boolean;
}

export interface MemberRecord {
  id: string;
  membershipId?: string;
  name: string;
  title?: MemberTitle;
  initials: string;
  ageGroupId: string;
  ageGroupName: string;
  groupId: string;
  groupName: string;
  unitId?: string;
  unitName?: string;
  role: OrganizationRole;
  globalRoles?: string[];
  scopedRoles?: Array<{ role: string; ageGroupId: string; groupId: string; unitId?: string | null }>;
  status: MemberStatus;
  email?: string;
}

export interface InviteRecord {
  id: string;
  recipient: string;
  title?: MemberTitle;
  role: OrganizationRole;
  ageGroupId: string;
  ageGroupName: string;
  groupId: string;
  groupName: string;
  unitId?: string;
  unitName?: string;
  status: InviteStatus;
  sentAt: string;
  expiresAt: string;
  acceptPath?: string;
}

export interface ManagementSnapshot {
  viewer: {
    name: string;
    role: "app_admin" | "group_leader" | "unit_leader";
    scopeLabel: string;
    ageGroupId?: string;
    companionEnabled: boolean;
    companionAgeGroupId?: string;
    groupId?: string;
    unitId?: string;
  };
  ageGroups: AgeGroupRecord[];
  members: MemberRecord[];
  invitations: InviteRecord[];
  legacyDataUnavailable?: boolean;
}

export type ManagementCoreSnapshot = Pick<ManagementSnapshot, "viewer" | "ageGroups">;
export type ManagementLegacySnapshot = Pick<ManagementSnapshot, "members" | "invitations"> & {
  ageGroups?: AgeGroupRecord[];
  legacyDataUnavailable?: boolean;
};

export type AdminAccountModuleSource =
  | "administrator"
  | "direct_grant"
  | "worship_department_membership"
  | "explicit_denial"
  | "module_unavailable"
  | "none";

export type AdminAccountModuleStatus = "active" | "coming_soon" | "archived" | "unavailable";

export type AdminAccountLifecycleAction =
  | "suspend"
  | "begin_deletion_review"
  | "approve_deletion_review"
  | "cancel_deletion_review"
  | "reactivate";

export interface AdminAccountPendingReviewSummary {
  id: string;
  state: "pending" | "approved" | "cancelled";
  createdAt: string;
  expectedAccountRevision: number;
}

export interface AdminAccountAllowedActions {
  suspend: boolean;
  beginDeletionReview: boolean;
  approveDeletionReview: boolean;
  cancelDeletionReview: boolean;
  reactivate: boolean;
  editProfile: boolean;
  manageModules: boolean;
  issueRecovery: boolean;
}

export interface AdminAccountModuleDecision {
  key: string;
  moduleKey?: string;
  granted: boolean;
  effectiveAccess: boolean;
  effective: boolean;
  canActivate: boolean;
  status: AdminAccountModuleStatus;
  catalogState?: AdminAccountModuleStatus;
  route: string | null;
  source: AdminAccountModuleSource;
  sources: readonly AdminAccountModuleSource[];
  suppressedSources: readonly AdminAccountModuleSource[];
  denial?: string | null;
  denialExplanation?: string | null;
  catalog: string;
}

export interface AdminAccountRecord {
  id: string;
  displayName: string;
  memberTitle: string | null;
  verificationState: "verified" | "pending" | "not_configured";
  effectiveState: "pending_verification" | "operational" | "suspended" | "deletion_review" | "deactivated";
  lifecycleState: "operational" | "suspended" | "deletion_review" | "deactivated";
  emailMasked: string | null;
  accountRevision: number;
  lifecycleVersion: number;
  authGeneration: number;
  placement: {
    id: string;
    ageGroupId: string;
    groupId: string;
    unitId: string | null;
    ageGroupName?: string;
    groupName?: string;
    unitName?: string | null;
    startedAt: string;
  } | null;
  roles: ReadonlyArray<{
    id: string;
    role: string;
    scope: { ageGroupId: string | null; groupId: string | null; unitId: string | null };
    startedAt: string;
  }>;
  worship: ReadonlyArray<{
    id: string;
    departmentId: string;
    departmentName?: string;
    role: "coordinator" | "member";
    startedAt: string;
  }>;
  activeSessionCount: number;
  pendingReview: AdminAccountPendingReviewSummary | null;
  allowedActions: AdminAccountAllowedActions;
  modules: Readonly<Record<string, AdminAccountModuleDecision>>;
}

export interface AdminAccountDirectoryResponse {
  accounts: readonly AdminAccountRecord[];
  nextCursor: string | null;
  limit: number;
}

export interface AdminAuditEntry {
  id: string;
  actorUserId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  before: Readonly<Record<string, unknown>>;
  after: Readonly<Record<string, unknown>>;
  createdAt: string;
}

export interface AdminAuditResponse {
  events: readonly AdminAuditEntry[];
  nextCursor: string | null;
}

export interface AdminRecoveryQueueResult {
  queued: true;
  requestId: string;
  accountId: string;
  expiresAt: string;
  provider: "pending_auth_integration";
}

export interface NewInvitation {
  recipient: string;
  title: MemberTitle;
  role: OrganizationRole;
  ageGroupId: string;
  groupId: string;
  unitId?: string;
  replacementForAppointmentId?: string;
  groupReplacementForAppointmentId?: string;
  unitReplacementForAppointmentId?: string;
  grantAppAdmin?: boolean;
  grantGroupLeader?: boolean;
  grantUnitLeader?: boolean;
  email?: string;
  phone?: string;
}

export interface PartnerManagementClient {
  load(): Promise<ManagementSnapshot>;
  loadCore?: () => Promise<ManagementCoreSnapshot>;
  loadLegacy?: (core: ManagementCoreSnapshot) => Promise<ManagementLegacySnapshot>;
  previewArchive(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<ArchivePreview>;
  archiveNode(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<void>;
  restoreNode(input: { kind: "age-group" | "group" | "unit"; id: string }): Promise<void>;
  createNode(input: {
    kind: "age-group" | "group" | "unit";
    name: string;
    ageGroupId?: string;
    groupId?: string;
  }): Promise<{ id: string; name: string }>;
  createNodes(input:
    | { kind: "group"; ageGroupId: string; groups: Array<{ name: string; units: string[] }> }
    | { kind: "unit"; groupId: string; names: string[] }
  ): Promise<
    | { type: "group"; groups: Array<{ id: string; name: string; units: Array<{ id: string; name: string }> }> }
    | { type: "unit"; units: Array<{ id: string; name: string }> }
  >;
  updateNode(input: {
    kind: "age-group" | "group" | "unit";
    id: string;
    name: string;
  }): Promise<void>;
  updateMember(input: {
    membershipId?: string;
    displayName: string;
    title: MemberTitle;
  }): Promise<void>;
  moveMember(input: {
    membershipId?: string;
    ageGroupId: string;
    groupId: string;
    unitId?: string;
  }): Promise<void>;
  appointLeader(input: {
    role: "group_leader" | "unit_leader";
    groupId?: string;
    unitId?: string;
    memberId: string;
    replaceCurrent: boolean;
  }): Promise<{ leaderName: string }>;
  endLeader(appointmentId: string): Promise<void>;
}

export interface ArchivePreview {
  canArchive: boolean;
  emptyDescendants: Array<{ type: "group" | "unit"; id: string; name: string }>;
  blockers: Array<{
    kind: "people" | "leaders" | "invitations";
    count: number;
    message: string;
    action: "review_people" | "edit_leader" | "review_invitations";
  }>;
}

export type AdminInvitationStatus = "pending" | "setting_up" | "accepted" | "revoked" | "expired";
export type AdminInvitationRole = "group_leader" | "unit_leader" | "member";
export type AdminInvitationDeliveryState =
  | "not_requested"
  | "pending"
  | "sent"
  | "partially_sent"
  | "unavailable"
  | "failed"
  | "purged";

export type AdminInvitationScopeSummary = Readonly<{
  id: string;
  name: string | null;
}>;

export type AdminInvitationPlacementSummary = Readonly<{
  ageGroup: AdminInvitationScopeSummary;
  group: AdminInvitationScopeSummary;
  unit: AdminInvitationScopeSummary | null;
}>;

export type AdminInvitationDeliverySummary = Readonly<{
  status: AdminInvitationDeliveryState;
  errorCode: string | null;
  attemptedAt: string | null;
  deliveredAt: string | null;
}>;

export type AdminInvitationAllowedActions = Readonly<{
  replace: boolean;
  cancel: boolean;
}>;

export type AdminInvitationDto = Readonly<{
  id: string;
  status: AdminInvitationStatus;
  role: AdminInvitationRole;
  placement: AdminInvitationPlacementSummary;
  grants: Readonly<{ appAdmin: boolean; groupLeader: boolean; unitLeader: boolean }>;
  recipientLabel: string | null;
  recipientTitle: string | null;
  recipientVerificationRequired: boolean;
  maskedEmail: string | null;
  maskedPhone: string | null;
  delivery: AdminInvitationDeliverySummary;
  inviterAccountId: string;
  claimedByAccountId: string | null;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  allowedActions: AdminInvitationAllowedActions;
}>;

export type AdminInvitationDirectoryResponse = Readonly<{
  invitations: readonly AdminInvitationDto[];
  nextCursor: string | null;
  limit: number;
}>;

export type AccountTransferItemAction = "move" | "merge" | "end" | "reissue" | "manual_review";

export type AccountTransferItemDto = Readonly<{
  ordinal: number;
  itemKey: string;
  resourceKind: string;
  resourceId: string;
  action: string;
  collisionPolicy: string;
  historyPolicy: string;
  lockPolicy: string;
  freezePolicy: string;
  reversalPolicy: string;
  beforeDigest: string | null;
  afterDigest: string | null;
}>;

export type AccountTransferPreviewDto = Readonly<{
  transferId: string;
  transferRevision: number;
  state: "previewed" | "blocked";
  canApply: boolean;
  blockers: readonly string[];
  itemCount: number;
  items: readonly AccountTransferItemDto[];
  inventoryDigest: string;
}>;

export type AccountTransferApplyResultDto = Readonly<{
  transferId: string;
  state: "applied";
  postDigest: string;
  sourceFrozen: boolean;
  credentialRecoveryRequired: boolean;
}>;

export type AccountTransferReversalPreviewDto = Readonly<{
  transferId: string;
  reversalRevision: number;
  canReverse: boolean;
  blockers: readonly string[];
  appliedPostDigest: string | null;
}>;

export type AccountTransferReversalApplyResultDto = Readonly<{
  transferId: string;
  state: "reversed";
}>;

export type SupportReasonCategory =
  | "account_access"
  | "module_access"
  | "member_journey"
  | "other";

export interface SupportSubjectSummary {
  readonly userId: string;
  readonly displayName: string;
  readonly memberTitle: string | null;
  readonly accountStatusLabel: string;
  readonly coordinatorCapabilityStripped?: boolean;
}

export interface SupportSessionDto {
  readonly id: string;
  readonly actorUserId: string;
  readonly subjectUserId: string;
  readonly reason: string;
  readonly reasonCategory: SupportReasonCategory;
  readonly scopeKey: string;
  readonly scope: readonly string[];
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly lastUsedAt?: string | null;
  readonly terminatedAt?: string | null;
  readonly terminationReason?: string | null;
}

export interface SupportSessionContextDto {
  readonly session: SupportSessionDto;
  readonly subject: SupportSubjectSummary;
  readonly scope?: readonly string[];
  readonly allowlist?: readonly unknown[];
}

export interface SupportModuleAccessItem {
  readonly moduleKey: string;
  readonly displayName: string;
  readonly status: string;
  readonly available: boolean;
  readonly explanation: string;
}

export interface SupportMemberActivityItem {
  readonly id: string;
  readonly actorDisplayName: string;
  readonly reasonCategory: string;
  readonly reason: string;
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly endedAt: string | null;
  readonly endedReason: string | null;
}

export type AppId = "account-access" | "worship-duty" | "study-rooms" | "preaching";
export type AppStatus = "current" | "stale" | "unknown" | "unavailable" | "not-configured" | "coming-soon";

export interface FirebaseInventoryRow {
  readonly resource: string;
  readonly status: "CURRENT PRODUCTION" | "BRANCH ONLY" | "DEFAULT OFF" | "PLANNED" | "CLOSED";
  readonly classification: string;
  readonly count: "not measured";
  readonly liveMetadata: "not queried";
  readonly targetAppId: AppId;
}

export interface AppStatusRecord {
  id: AppId;
  name?: string;
  description?: string;
  status?: AppStatus;
  source?: string | null;
  lastUpdated?: string | null;
  registryCode?: string | null;
  inventoryRows?: readonly FirebaseInventoryRow[];
  onOpen?: () => void;
  onActivate?: () => void;
}

export type ScheduleAuthority = "firebase" | "vercel" | "unknown";
export type SystemStatusFreshness = "current" | "stale" | "unknown" | "unavailable" | "not-configured";
export type SystemStatusPhase = "pre-sync" | "runtime";
export type SafeCount = number | "not measured";
export type FlagStatus = "on" | "off" | "not configured";

export interface ActionableSystemError {
  message: string;
  nextStep?: string;
}

export interface SystemStatusData {
  source?: string | null;
  lastUpdated?: string | null;
  freshness?: SystemStatusFreshness;
  syncFreshness?: SystemStatusFreshness;
  mappingFreshness?: SystemStatusFreshness;
  correctionFreshness?: SystemStatusFreshness;
  unresolvedMappings?: SafeCount | null;
  fieldCorrections?: SafeCount | null;
  scheduleAuthority?: ScheduleAuthority;
  inventoryDigest?: string;
  schemaVersion?: number | null;
  migrationCount?: number | null;
  featureFlags?: Record<string, FlagStatus>;
  error?: string | null;
  actionableErrors?: readonly ActionableSystemError[] | null;
}

export interface RoomsCoordinatorAppointment {
  id: string;
  userId: string;
  displayName: string;
  unit?: string | null;
  startedAt: string;
  endedAt?: string | null;
  appointmentReason?: string | null;
  endingReason?: string | null;
}

export interface RoomsManagementReservation {
  id: string;
  date: string;
  start: string;
  end: string;
  status: string;
  purpose: string;
  unitId?: string;
  unitName?: string;
  resourceLabel?: string;
  displayName?: string;
  memberTitle?: string | null;
  privateNote?: string;
  allocations?: Array<{ id: string; label: string; resourceType?: string }>;
}

export interface RoomsManagementSnapshot {
  date: string;
  units: Array<{ id: string; name: string; resourceType: string; location?: string }>;
  reservations: RoomsManagementReservation[];
  members?: Array<{ id: string; displayName: string }>;
}
