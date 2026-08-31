import { newId } from "./crypto";
import type { PartnerSql } from "./db";
import {
  acquireCanonicalAuthorityLocks,
  asPassedTransactionContext,
  assertLastAdminQuorum,
  revalidateCurrentSession,
  transitionProfileAtomically,
  withPassedTransactionContext,
  type PassedTransactionContext,
} from "./account-authority";
import { discoverAllClaimedTransitionAuthority } from "./service";
import {
  type AccountLifecycleInput,
  type AccountLifecycleState,
  type DeletionReviewDecisionInput,
  type PartnerRevocationReasonCode,
} from "./account-contracts";
import { PartnerError } from "./types";

type Row = Record<string, unknown>;

export type AccountLifecycleResult = Readonly<{
  userId: string;
  state: AccountLifecycleState;
  active: boolean;
  lifecycleVersion: number;
  accountRevision: number;
  authGeneration: number;
  reviewId?: string;
}>;

function textInput(value: unknown, label: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new PartnerError("invalid_request", `${label} is required.`);
  return text;
}

function lifecycleReason(value: unknown): string {
  const reason = textInput(value, "A reason");
  if (reason.length < 2 || reason.length > 500) {
    throw new PartnerError("invalid_request", "The reason must be 2 to 500 characters.");
  }
  return reason;
}

function revision(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new PartnerError("stale_account", "The account revision is required.", 409);
  }
  return number;
}

function sessionId(input: AccountLifecycleInput): string {
  return textInput(input.sessionId ?? input.actorSessionId, "The current session");
}

function numberValue(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function lifecycleUnavailable(): PartnerError {
  return new PartnerError(
    "account_lifecycle_unavailable",
    "Account lifecycle management requires the PostgreSQL foundation.",
    503,
  );
}

function resultFromRow(row: Row, reviewId?: string): AccountLifecycleResult {
  return {
    userId: String(row.id),
    state: row.lifecycle_state as AccountLifecycleState,
    active: Number(row.active) === 1 || row.active === true,
    lifecycleVersion: numberValue(row.lifecycle_version),
    accountRevision: numberValue(row.account_revision),
    authGeneration: numberValue(row.auth_generation),
    ...(reviewId ? { reviewId } : {}),
  };
}

async function prepareLifecycleMutation(
  tx: PassedTransactionContext,
  input: AccountLifecycleInput,
): Promise<{
  reason: string;
  target: Row;
  authority: Awaited<ReturnType<typeof discoverAllClaimedTransitionAuthority>>;
}> {
  const context = asPassedTransactionContext(tx);
  if (context.dialect !== "postgres") throw lifecycleUnavailable();
  const actorUserId = textInput(input.actorUserId, "The actor");
  const targetUserId = textInput(input.targetUserId, "The target account");
  const expectedAccountRevision = revision(input.expectedAccountRevision);
  const reason = lifecycleReason(input.reason);
  const authority = await discoverAllClaimedTransitionAuthority(context, targetUserId);
  await acquireCanonicalAuthorityLocks(context, {
    userIds: [actorUserId, ...authority.userIds],
    leadershipScopeKeys: authority.leadershipScopeKeys,
    domainAdvisoryKeys: authority.domainAdvisoryKeys,
    partnerInvitationIds: authority.partnerInvitationIds,
    worshipInvitationIds: authority.worshipInvitationIds,
    needsAppAdminQuorum: true,
    includeLifecycleEvent: true,
    transitionWitness: {
      targetUserId,
      actorUserId,
      userIds: [actorUserId, ...authority.userIds],
      domainAdvisoryKeys: authority.domainAdvisoryKeys,
      leadershipScopeKeys: authority.leadershipScopeKeys,
      partnerInvitationIds: authority.partnerInvitationIds,
      worshipInvitationIds: authority.worshipInvitationIds,
    },
  });
  await revalidateCurrentSession(context, {
    sessionId: sessionId(input),
    actorUserId,
    requireAppAdmin: true,
  });
  await assertLastAdminQuorum(context, { removingUserId: targetUserId });
  const target = await context.get<Row>(
    `SELECT id, active, lifecycle_state, lifecycle_version, account_revision,
            auth_generation, transfer_in_progress, deleted_at, auth_locked_at
       FROM partner_profiles
      WHERE id = ?
      FOR UPDATE`,
    [targetUserId],
  );
  if (!target) throw new PartnerError("not_found", "The account was not found.", 404);
  if (numberValue(target.account_revision) !== expectedAccountRevision) {
    throw new PartnerError("stale_account", "The account changed. Refresh before trying again.", 409);
  }
  if (
    target.deleted_at !== null && target.deleted_at !== undefined
    || target.auth_locked_at !== null && target.auth_locked_at !== undefined
    || target.transfer_in_progress === true
  ) {
    throw new PartnerError("account_unavailable", "The account is not available for lifecycle management.", 409);
  }
  return { reason, target, authority };
}

async function transitionProfile(
  tx: PassedTransactionContext,
  target: Row,
  state: AccountLifecycleState,
  active: boolean,
  actorUserId: string,
  sessionIdValue: string,
  eventType: AtomicLifecycleEventType,
  reason: string,
  authority: Awaited<ReturnType<typeof discoverAllClaimedTransitionAuthority>>,
): Promise<Row> {
  const context = asPassedTransactionContext(tx);
  return transitionProfileAtomically(context, {
    userId: String(target.id),
    fromState: String(target.lifecycle_state),
    toState: state,
    expectedLifecycleVersion: numberValue(target.lifecycle_version),
    expectedAccountRevision: numberValue(target.account_revision),
    expectedAuthGeneration: numberValue(target.auth_generation),
    active,
    actorUserId,
    sessionId: sessionIdValue,
    eventType,
    reasonCode: reasonCodeForState(state),
    reason,
    canonicalAuthority: {
      userIds: [actorUserId, ...authority.userIds],
      leadershipScopeKeys: authority.leadershipScopeKeys,
      domainAdvisoryKeys: authority.domainAdvisoryKeys,
      partnerInvitationIds: authority.partnerInvitationIds,
      worshipInvitationIds: authority.worshipInvitationIds,
      needsAppAdminQuorum: true,
      includeLifecycleEvent: true,
      transitionWitness: {
        targetUserId: String(target.id),
        actorUserId,
        userIds: [actorUserId, ...authority.userIds],
        domainAdvisoryKeys: authority.domainAdvisoryKeys,
        leadershipScopeKeys: authority.leadershipScopeKeys,
        partnerInvitationIds: authority.partnerInvitationIds,
        worshipInvitationIds: authority.worshipInvitationIds,
      },
    },
  });
}

type AtomicLifecycleEventType =
  | "suspended"
  | "deletion_review_started"
  | "deletion_review_approved"
  | "deletion_review_cancelled"
  | "reactivated";

function reasonCodeForState(state: AccountLifecycleState): PartnerRevocationReasonCode {
  if (state === "suspended") return "account_suspended";
  if (state === "deletion_review") return "deletion_review";
  if (state === "deactivated") return "account_deactivated";
  return "lifecycle_transition";
}

export async function suspendAccount(
  tx: PassedTransactionContext,
  input: AccountLifecycleInput,
): Promise<AccountLifecycleResult> {
  const context = asPassedTransactionContext(tx);
  const prepared = await prepareLifecycleMutation(context, input);
  if (prepared.target.lifecycle_state !== "operational" || Number(prepared.target.active) !== 1) {
    throw new PartnerError("invalid_lifecycle_transition", "Only an operational account can be suspended.", 409);
  }
  const row = await transitionProfile(
    context,
    prepared.target,
    "suspended",
    false,
    textInput(input.actorUserId, "The actor"),
    sessionId(input),
    "suspended",
    prepared.reason,
    prepared.authority,
  );
  return resultFromRow(row);
}

export const suspendPartnerAccount = suspendAccount;

export async function startDeletionReview(
  tx: PassedTransactionContext,
  input: AccountLifecycleInput,
): Promise<AccountLifecycleResult> {
  const context = asPassedTransactionContext(tx);
  const prepared = await prepareLifecycleMutation(context, input);
  if (prepared.target.lifecycle_state !== "operational" || Number(prepared.target.active) !== 1) {
    throw new PartnerError("invalid_lifecycle_transition", "Only an operational account can enter deletion review.", 409);
  }
  const reviewId = newId("alr");
  const actorUserId = textInput(input.actorUserId, "The actor");
  await context.run(
    `INSERT INTO partner_account_lifecycle_reviews
       (id, user_id, requested_by_user_id, state, reason, expected_account_revision)
     VALUES (?, ?, ?, 'pending', ?, ?)`,
    [reviewId, prepared.target.id, actorUserId, prepared.reason, prepared.target.account_revision],
  );
  const row = await transitionProfile(
    context,
    prepared.target,
    "deletion_review",
    false,
    actorUserId,
    sessionId(input),
    "deletion_review_started",
    prepared.reason,
    prepared.authority,
  );
  return resultFromRow(row, reviewId);
}

export const beginDeletionReview = startDeletionReview;

export async function decideDeletionReview(
  tx: PassedTransactionContext,
  input: DeletionReviewDecisionInput,
): Promise<AccountLifecycleResult> {
  const context = asPassedTransactionContext(tx);
  const prepared = await prepareLifecycleMutation(context, input);
  if (prepared.target.lifecycle_state !== "deletion_review" || Number(prepared.target.active) !== 0) {
    throw new PartnerError("invalid_lifecycle_transition", "The account is not in deletion review.", 409);
  }
  const reviewId = textInput(input.reviewId, "The lifecycle review");
  const review = await context.get<Row>(
    `SELECT id, user_id, state, expected_account_revision
       FROM partner_account_lifecycle_reviews
      WHERE id = ? AND user_id = ?
      FOR UPDATE`,
    [reviewId, prepared.target.id],
  );
  if (!review || review.state !== "pending") {
    throw new PartnerError("stale_review", "This lifecycle review was already decided.", 409);
  }
  if (numberValue(review.expected_account_revision) + 1 !== numberValue(prepared.target.account_revision)) {
    throw new PartnerError("stale_review", "The lifecycle review is stale.", 409);
  }
  const actorUserId = textInput(input.actorUserId, "The actor");
  const approved = input.decision === "approved";
  if (input.decision !== "approved" && input.decision !== "cancelled") {
    throw new PartnerError("invalid_review", "Choose approve or cancel.");
  }
  const nextState: AccountLifecycleState = approved ? "deactivated" : "operational";
  await context.run(
    `UPDATE partner_account_lifecycle_reviews
        SET state = ?, decided_at = CURRENT_TIMESTAMP, decided_by_user_id = ?, decision_reason = ?
      WHERE id = ? AND state = 'pending'`,
    [input.decision, actorUserId, prepared.reason, reviewId],
  );
  const row = await transitionProfile(
    context,
    prepared.target,
    nextState,
    !approved,
    actorUserId,
    sessionId(input),
    approved ? "deletion_review_approved" : "deletion_review_cancelled",
    prepared.reason,
    prepared.authority,
  );
  return resultFromRow(row, reviewId);
}

export const decideLifecycleReview = decideDeletionReview;

export async function reactivateSuspendedAccount(
  tx: PassedTransactionContext,
  input: AccountLifecycleInput,
): Promise<AccountLifecycleResult> {
  const context = asPassedTransactionContext(tx);
  const prepared = await prepareLifecycleMutation(context, input);
  if (prepared.target.lifecycle_state !== "suspended" || Number(prepared.target.active) !== 0) {
    throw new PartnerError("invalid_lifecycle_transition", "Only a suspended account can be reactivated.", 409);
  }
  const row = await transitionProfile(
    context,
    prepared.target,
    "operational",
    true,
    textInput(input.actorUserId, "The actor"),
    sessionId(input),
    "reactivated",
    prepared.reason,
    prepared.authority,
  );
  return resultFromRow(row);
}

export const reactivatePartnerAccount = reactivateSuspendedAccount;

/**
 * The lifecycle API intentionally accepts only the branded callback client.
 * This helper is a convenience for callers that own the outer transaction.
 */
export async function withAccountLifecycleTransaction<T>(
  db: PartnerSql,
  work: (tx: PassedTransactionContext) => Promise<T>,
): Promise<T> {
  if (db.dialect !== "postgres") throw lifecycleUnavailable();
  return withPassedTransactionContext(db, work);
}
