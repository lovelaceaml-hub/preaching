import "server-only";

import type { ModuleAccessDecision } from "@/lib/module-access";

export const ADMIN_ACCOUNT_VERIFICATION_STATES = [
  "verified",
  "pending",
  "not_configured",
] as const;
export type AdminAccountVerificationState = (typeof ADMIN_ACCOUNT_VERIFICATION_STATES)[number];

export const ADMIN_ACCOUNT_EFFECTIVE_STATES = [
  "pending_verification",
  "operational",
  "suspended",
  "deletion_review",
  "deactivated",
] as const;
export type AdminAccountEffectiveState = (typeof ADMIN_ACCOUNT_EFFECTIVE_STATES)[number];

export const ADMIN_ACCOUNT_LIFECYCLE_ACTIONS = [
  "suspend",
  "begin_deletion_review",
  "approve_deletion_review",
  "cancel_deletion_review",
  "reactivate",
] as const;
export type AdminAccountLifecycleAction = (typeof ADMIN_ACCOUNT_LIFECYCLE_ACTIONS)[number];

export type AdminAccountPlacementSummary = Readonly<{
  id: string;
  ageGroupId: string;
  groupId: string;
  unitId: string | null;
  ageGroupName?: string;
  groupName?: string;
  unitName?: string | null;
  startedAt: string;
}>;

export type AdminAccountRoleSummary = Readonly<{
  id: string;
  role: string;
  scope: Readonly<{ ageGroupId: string | null; groupId: string | null; unitId: string | null }>;
  startedAt: string;
}>;

export type AdminAccountWorshipSummary = Readonly<{
  id: string;
  departmentId: string;
  departmentName?: string;
  role: "coordinator" | "member";
  startedAt: string;
}>;

export type AdminAccountPendingReviewSummary = Readonly<{
  id: string;
  state: "pending" | "approved" | "cancelled";
  createdAt: string;
  expectedAccountRevision: number;
}>;

export type AdminAccountAllowedActions = Readonly<{
  suspend: boolean;
  beginDeletionReview: boolean;
  approveDeletionReview: boolean;
  cancelDeletionReview: boolean;
  reactivate: boolean;
  editProfile: boolean;
  manageModules: boolean;
  issueRecovery: boolean;
}>;

export type AdminAccountModuleDecision = ModuleAccessDecision & Readonly<{
  denial: string | null;
  catalog: string;
  effective: boolean;
}>;

export type AdminAccountDto = Readonly<{
  id: string;
  displayName: string;
  memberTitle: string | null;
  verificationState: AdminAccountVerificationState;
  effectiveState: AdminAccountEffectiveState;
  lifecycleState: "operational" | "suspended" | "deletion_review" | "deactivated";
  emailMasked: string | null;
  accountRevision: number;
  lifecycleVersion: number;
  authGeneration: number;
  placement: AdminAccountPlacementSummary | null;
  roles: readonly AdminAccountRoleSummary[];
  worship: readonly AdminAccountWorshipSummary[];
  activeSessionCount: number;
  pendingReview: AdminAccountPendingReviewSummary | null;
  allowedActions: AdminAccountAllowedActions;
  modules: Readonly<Record<string, AdminAccountModuleDecision>>;
}>;

export type AdminAccountDirectoryResult = Readonly<{
  accounts: readonly AdminAccountDto[];
  nextCursor: string | null;
  limit: number;
}>;

export type AdminAccountMutationResult = Readonly<{
  body: unknown;
  status: number;
  replay: boolean;
}>;

export type AdminAccountRecoveryQueueResult = Readonly<{
  queued: true;
  requestId: string;
  accountId: string;
  expiresAt: string;
  provider: "pending_auth_integration";
}>;

export const ADMIN_ACCOUNT_ID_PATTERN = /^[a-z]+_[a-f0-9]{32}$/;

export function assertAdminAccountId(value: unknown): string {
  if (typeof value !== "string" || !ADMIN_ACCOUNT_ID_PATTERN.test(value)) {
    throw new Error("invalid_account_id");
  }
  return value;
}

export function encodeAdminAccountCursor(displayName: string, id: string): string {
  return Buffer.from(JSON.stringify({ displayName, id }), "utf8").toString("base64url");
}

export function decodeAdminAccountCursor(value: unknown): { displayName: string; id: string } | null {
  if (typeof value !== "string" || value.length < 2 || value.length > 512) return null;
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof decoded.displayName !== "string" || typeof decoded.id !== "string") return null;
    if (!ADMIN_ACCOUNT_ID_PATTERN.test(decoded.id) || decoded.displayName.length > 120) return null;
    return { displayName: decoded.displayName, id: decoded.id };
  } catch {
    return null;
  }
}

export function parseDirectoryLimit(value: unknown): number {
  if (value === undefined || value === null || value === "") return 25;
  const limit = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new Error("invalid_limit");
  }
  return limit;
}

export function normalizeReason(value: unknown): string {
  if (typeof value !== "string") throw new Error("reason_required");
  const reason = value.trim();
  if (reason.length < 2 || reason.length > 500) throw new Error("invalid_reason");
  return reason;
}

export function parseExpectedRevision(value: unknown): number {
  const revision = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("invalid_revision");
  return revision;
}

export function isSafeAdminAccountDto(value: unknown): value is AdminAccountDto {
  return Boolean(value && typeof value === "object" && "id" in value && "displayName" in value);
}

export const ADMIN_INVITATION_STATUSES = [
  "pending",
  "setting_up",
  "accepted",
  "revoked",
  "expired",
] as const;
export type AdminInvitationStatus = (typeof ADMIN_INVITATION_STATUSES)[number];

export const ADMIN_INVITATION_DELIVERY_STATES = [
  "not_requested",
  "pending",
  "sent",
  "partially_sent",
  "unavailable",
  "failed",
  "purged",
] as const;
export type AdminInvitationDeliveryState = (typeof ADMIN_INVITATION_DELIVERY_STATES)[number];

export const ADMIN_INVITATION_ROLES = ["group_leader", "unit_leader", "member"] as const;
export type AdminInvitationRole = (typeof ADMIN_INVITATION_ROLES)[number];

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

/**
 * Administrator-safe invitation projection. The row's token hash, intended
 * recipient hash, and encrypted contact material never leave this boundary:
 * the recipient is exposed only through the masked values the delivery ledger
 * already stores.
 */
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

export type AdminInvitationDirectoryResult = Readonly<{
  invitations: readonly AdminInvitationDto[];
  nextCursor: string | null;
  limit: number;
}>;

export type AdminInvitationMutationResult = AdminAccountMutationResult;

export const ADMIN_INVITATION_ID_PATTERN = /^inv_[a-f0-9]{32}$/;

export function assertAdminInvitationId(value: unknown): string {
  if (typeof value !== "string" || !ADMIN_INVITATION_ID_PATTERN.test(value)) {
    throw new Error("invalid_invitation_id");
  }
  return value;
}

export function parseAdminInvitationStatusFilter(value: unknown): AdminInvitationStatus | "all" {
  if (value === undefined || value === null || value === "" || value === "all") return "all";
  if (typeof value !== "string") throw new Error("invalid_status");
  const status = ADMIN_INVITATION_STATUSES.find((entry) => entry === value);
  if (!status) throw new Error("invalid_status");
  return status;
}

export function encodeAdminInvitationCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), "utf8").toString("base64url");
}

export function decodeAdminInvitationCursor(value: unknown): { createdAt: string; id: string } | null {
  if (typeof value !== "string" || value.length < 2 || value.length > 512) return null;
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof decoded.createdAt !== "string" || typeof decoded.id !== "string") return null;
    if (!ADMIN_INVITATION_ID_PATTERN.test(decoded.id)) return null;
    if (decoded.createdAt.length < 4 || decoded.createdAt.length > 64) return null;
    return { createdAt: decoded.createdAt, id: decoded.id };
  } catch {
    return null;
  }
}

const ADMIN_INVITATION_SAFE_KEYS = new Set([
  "id",
  "status",
  "role",
  "placement",
  "grants",
  "recipientLabel",
  "recipientTitle",
  "recipientVerificationRequired",
  "maskedEmail",
  "maskedPhone",
  "delivery",
  "inviterAccountId",
  "claimedByAccountId",
  "createdAt",
  "expiresAt",
  "acceptedAt",
  "revokedAt",
  "allowedActions",
]);

/**
 * Guards the projection boundary itself: a future column added to the mapper
 * fails this check instead of silently reaching an administrator response.
 */
export function isSafeAdminInvitationDto(value: unknown): value is AdminInvitationDto {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  return keys.every((key) => typeof key === "string" && ADMIN_INVITATION_SAFE_KEYS.has(key))
    && ADMIN_INVITATION_SAFE_KEYS.size === keys.length;
}
