import "server-only";

import { createHash, createHmac } from "node:crypto";

/**
 * Shared account lifecycle contracts. The database is the authority for
 * transitions; these values keep every caller on the same vocabulary.
 */

export const ACCOUNT_LIFECYCLE_STATES = Object.freeze([
  "operational",
  "suspended",
  "deletion_review",
  "deactivated",
] as const);
export type AccountLifecycleState = (typeof ACCOUNT_LIFECYCLE_STATES)[number];
export type LifecycleState = AccountLifecycleState;
export const LIFECYCLE_STATES = ACCOUNT_LIFECYCLE_STATES;

export const ACCOUNT_LIFECYCLE_REVIEW_STATES = Object.freeze([
  "pending",
  "approved",
  "cancelled",
] as const);
export type AccountLifecycleReviewState = (typeof ACCOUNT_LIFECYCLE_REVIEW_STATES)[number];
export type LifecycleReviewState = AccountLifecycleReviewState;
export const LIFECYCLE_REVIEW_STATES = ACCOUNT_LIFECYCLE_REVIEW_STATES;

export const EMAIL_CHANGE_STATES = Object.freeze([
  "pending_old_approval",
  "pending_new_verification",
  "completed",
  "cancelled",
  "expired",
] as const);
export type EmailChangeState = (typeof EMAIL_CHANGE_STATES)[number];
export const PARTNER_EMAIL_CHANGE_STATES = EMAIL_CHANGE_STATES;

export const PARTNER_OUTBOX_STATES = Object.freeze([
  "queued",
  "claimed",
  "sending",
  "accepted",
  "retry_wait",
  "failed",
  "unknown",
  "cancelled",
] as const);
export type PartnerOutboxState = (typeof PARTNER_OUTBOX_STATES)[number];
export type OutboxState = PartnerOutboxState;
export const OUTBOX_STATES = PARTNER_OUTBOX_STATES;

/** Events are domain events, not arbitrary email subjects. */
export const PARTNER_OUTBOX_EVENTS = Object.freeze([
  "email_verification_initial",
  "email_verification_resend",
  "password_reset_request",
  "password_reset_completed",
  "email_change_old_approval",
  "email_change_new_verification",
  "email_change_completed_old_notice",
  "email_change_completed_new_notice",
  "email_address_claim_notice",
  "account_recovery",
  "account_lifecycle_notice",
] as const);
export type PartnerOutboxEvent = (typeof PARTNER_OUTBOX_EVENTS)[number];
export type OutboxEvent = PartnerOutboxEvent;
export const OUTBOX_EVENTS = PARTNER_OUTBOX_EVENTS;

export const PARTNER_OUTBOX_TEMPLATES = Object.freeze([
  "email_verification",
  "password_reset_request",
  "password_reset_completed",
  "email_change_old_approval",
  "email_change_new_verification",
  "email_change_completed_old_notice",
  "email_change_completed_new_notice",
  "email_address_claim_notice",
  "account_recovery",
  "lifecycle_notice",
] as const);
export type PartnerOutboxTemplate = (typeof PARTNER_OUTBOX_TEMPLATES)[number];
export type OutboxTemplate = PartnerOutboxTemplate;
export const OUTBOX_TEMPLATES = PARTNER_OUTBOX_TEMPLATES;

export const PARTNER_TOKEN_PURPOSES = Object.freeze([
  "sign_in",
  "password_reset",
  "email_verification",
  "account_recovery",
  "email_change_old_approval",
  "email_change_new_verification",
  "email_address_claim",
] as const);
export type PartnerTokenPurpose = (typeof PARTNER_TOKEN_PURPOSES)[number];
export type TokenPurpose = PartnerTokenPurpose;
export const TOKEN_PURPOSES = PARTNER_TOKEN_PURPOSES;

export const EMAIL_VERIFICATION_RESEND_OPERATION = "email_verification_resend" as const;
export type EmailVerificationResendOperation = typeof EMAIL_VERIFICATION_RESEND_OPERATION;

export const PARTNER_TOKEN_DERIVATION_ALGORITHM = "lv-zion-email-token:v1" as const;

/**
 * Reconstruct a delivery token after commit without persisting the plaintext.
 * The key identifier selects the active derivation key version. The stable row
 * reference must not contain a secret.
 */
export function deriveVersionedPartnerToken(
  derivationKey: Uint8Array,
  purpose: PartnerTokenPurpose,
  stableTokenRowId: string,
): string {
  if (derivationKey.byteLength < 32) {
    throw new TypeError("Partner token derivation keys must be at least 32 bytes.");
  }
  const stableId = stableTokenRowId.trim();
  if (!stableId) throw new TypeError("A stable token row reference is required.");
  return createHmac("sha256", derivationKey)
    .update(`${PARTNER_TOKEN_DERIVATION_ALGORITHM}:${purpose}:${stableId}`, "utf8")
    .digest("base64url");
}

export function hashPartnerToken(token: string): Uint8Array {
  return createHash("sha256").update(token, "utf8").digest();
}

export const PARTNER_REVOCATION_REASON_CODES = Object.freeze([
  "lifecycle_transition",
  "account_suspended",
  "deletion_review",
  "account_deactivated",
  "admin_revoked",
  "credential_changed",
  "session_expired",
  "security_response",
] as const);
export type PartnerRevocationReasonCode = (typeof PARTNER_REVOCATION_REASON_CODES)[number];
export type RevocationReasonCode = PartnerRevocationReasonCode;
export const REVOCATION_REASON_CODES = PARTNER_REVOCATION_REASON_CODES;

export type AuthoritySnapshot = Readonly<{
  sessionId: string;
  actorUserId: string;
  authGeneration: number;
  lifecycleVersion: number;
  isAppAdmin: boolean;
  expiresAt: string;
}>;

export type CurrentSessionAuthorityInput = Readonly<{
  sessionId: string;
  actorUserId: string;
  expectedAuthGeneration?: number;
  expectedLifecycleVersion?: number;
  requireAppAdmin?: boolean;
}>;

export type AccountLifecycleInput = Readonly<{
  actorUserId: string;
  targetUserId: string;
  sessionId?: string;
  actorSessionId?: string;
  expectedAccountRevision: number;
  reason: string;
}>;

export type DeletionReviewDecisionInput = AccountLifecycleInput & Readonly<{
  reviewId: string;
  decision: "approved" | "cancelled";
}>;

export type EmailChangeRecord = Readonly<{
  id: string;
  userId: string;
  state: EmailChangeState;
  oldEmailLookupHash: Uint8Array | null;
  newEmailLookupHash: Uint8Array | null;
  startingAuthGeneration: number;
  startingAccountRevision: number;
  supersedesRequestId: string | null;
  oldEmailReference: string | null;
  newEmailReference: string | null;
  oldCompletionNoticeReference: string | null;
  newCompletionNoticeReference: string | null;
  oldEmailCiphertext?: Uint8Array | null;
  oldEmailIv?: Uint8Array | null;
  oldEmailTag?: Uint8Array | null;
  oldEmailKeyId?: string | null;
  newEmailCiphertext?: Uint8Array | null;
  newEmailIv?: Uint8Array | null;
  newEmailTag?: Uint8Array | null;
  newEmailKeyId?: string | null;
  oldTokenHash: Uint8Array | null;
  oldTokenKeyId: string | null;
  oldTokenPurpose: "email_change_old_approval" | null;
  oldTokenReference: string | null;
  newTokenHash: Uint8Array | null;
  newTokenKeyId: string | null;
  newTokenPurpose: "email_change_new_verification" | null;
  newTokenReference: string | null;
  oldConsumedAt: string | null;
  newConsumedAt: string | null;
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
  oldApprovedAt: string | null;
  newVerifiedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  expiredAt: string | null;
  cancellationReason: string | null;
  expiryReason: string | null;
}>;

function rowTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function requiredRowTimestamp(value: unknown, field: string): string {
  const timestamp = rowTimestamp(value);
  if (timestamp === null) throw new TypeError(`Email change row is missing ${field}.`);
  return timestamp;
}

function rowText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function rowBytes(value: unknown): Uint8Array | null {
  if (value === null || value === undefined) return null;
  if (!(value instanceof Uint8Array)) throw new TypeError("Email change row contains an invalid byte field.");
  return new Uint8Array(value);
}

function rowNumber(value: unknown, field: string): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new TypeError(`Email change row contains an invalid ${field}.`);
  }
  return number;
}

function rowEmailChangeState(value: unknown): EmailChangeState {
  if (EMAIL_CHANGE_STATES.includes(value as EmailChangeState)) return value as EmailChangeState;
  throw new TypeError("Email change row contains an invalid state.");
}

function rowTokenPurpose<T extends "email_change_old_approval" | "email_change_new_verification">(
  value: unknown,
  expected: T,
): T | null {
  if (value === null || value === undefined) return null;
  if (value !== expected) throw new TypeError("Email change row contains an invalid token purpose.");
  return expected;
}

/** Map the server row shape without exposing any plaintext address or token. */
export function mapEmailChangeRecord(row: Readonly<Record<string, unknown>>): EmailChangeRecord {
  return {
    id: String(row.id ?? ""),
    userId: String(row.user_id ?? ""),
    state: rowEmailChangeState(row.state),
    oldEmailLookupHash: rowBytes(row.old_email_lookup_hash),
    newEmailLookupHash: rowBytes(row.new_email_lookup_hash),
    startingAuthGeneration: rowNumber(row.starting_auth_generation, "starting_auth_generation"),
    startingAccountRevision: rowNumber(row.starting_account_revision, "starting_account_revision"),
    supersedesRequestId: rowText(row.supersedes_request_id),
    oldEmailReference: rowText(row.old_email_reference),
    newEmailReference: rowText(row.new_email_reference),
    oldCompletionNoticeReference: rowText(row.old_completion_notice_reference),
    newCompletionNoticeReference: rowText(row.new_completion_notice_reference),
    oldEmailCiphertext: rowBytes(row.old_email_ciphertext),
    oldEmailIv: rowBytes(row.old_email_iv),
    oldEmailTag: rowBytes(row.old_email_tag),
    oldEmailKeyId: rowText(row.old_email_key_id),
    newEmailCiphertext: rowBytes(row.new_email_ciphertext),
    newEmailIv: rowBytes(row.new_email_iv),
    newEmailTag: rowBytes(row.new_email_tag),
    newEmailKeyId: rowText(row.new_email_key_id),
    oldTokenHash: rowBytes(row.old_token_hash),
    oldTokenKeyId: rowText(row.old_token_key_id),
    oldTokenPurpose: rowTokenPurpose(row.old_token_purpose, "email_change_old_approval"),
    oldTokenReference: rowText(row.old_token_reference),
    newTokenHash: rowBytes(row.new_token_hash),
    newTokenKeyId: rowText(row.new_token_key_id),
    newTokenPurpose: rowTokenPurpose(row.new_token_purpose, "email_change_new_verification"),
    newTokenReference: rowText(row.new_token_reference),
    oldConsumedAt: rowTimestamp(row.old_consumed_at),
    newConsumedAt: rowTimestamp(row.new_consumed_at),
    createdAt: requiredRowTimestamp(row.created_at, "created_at"),
    expiresAt: requiredRowTimestamp(row.expires_at, "expires_at"),
    updatedAt: requiredRowTimestamp(row.updated_at, "updated_at"),
    oldApprovedAt: rowTimestamp(row.old_approved_at),
    newVerifiedAt: rowTimestamp(row.new_verified_at),
    completedAt: rowTimestamp(row.completed_at),
    cancelledAt: rowTimestamp(row.cancelled_at),
    expiredAt: rowTimestamp(row.expired_at),
    cancellationReason: rowText(row.cancellation_reason),
    expiryReason: rowText(row.expiry_reason),
  };
}

type LocalizedPayload = Readonly<{
  locale?: "en" | "es";
  workflowReference?: string;
}>;

export type OutboxPayloadByEvent = {
  email_verification_initial: LocalizedPayload & Readonly<{ expiresAt?: string }>;
  email_verification_resend: LocalizedPayload & Readonly<{ expiresAt?: string }>;
  password_reset_request: LocalizedPayload & Readonly<{ expiresAt?: string }>;
  password_reset_completed: LocalizedPayload & Readonly<{ completedAt?: string }>;
  email_change_old_approval: LocalizedPayload & Readonly<{ expiresAt?: string }>;
  email_change_new_verification: LocalizedPayload & Readonly<{ expiresAt?: string }>;
  email_change_completed_old_notice: LocalizedPayload & Readonly<{ completedAt?: string }>;
  email_change_completed_new_notice: LocalizedPayload & Readonly<{ completedAt?: string }>;
  email_address_claim_notice: LocalizedPayload;
  account_recovery: LocalizedPayload & Readonly<{ expiresAt?: string }>;
  account_lifecycle_notice: LocalizedPayload & Readonly<{
    lifecycleState?: AccountLifecycleState;
    accountRevision?: number;
  }>;
};

export type OutboxPayloadForEvent<E extends PartnerOutboxEvent = PartnerOutboxEvent> =
  OutboxPayloadByEvent[E];
export type PartnerOutboxPayload = OutboxPayloadForEvent;

const FORBIDDEN_OUTBOX_KEYS = new Set([
  "recipient", "email", "phone", "token", "message", "body", "html",
  "raw_address", "plaintext_recipient", "plaintext_token", "ip", "session_id",
]);

const PAYLOAD_KEYS_BY_EVENT: Readonly<Record<PartnerOutboxEvent, readonly string[]>> = Object.freeze({
  email_verification_initial: ["locale", "workflowReference", "expiresAt"],
  email_verification_resend: ["locale", "workflowReference", "expiresAt"],
  password_reset_request: ["locale", "workflowReference", "expiresAt"],
  password_reset_completed: ["locale", "workflowReference", "completedAt"],
  email_change_old_approval: ["locale", "workflowReference", "expiresAt"],
  email_change_new_verification: ["locale", "workflowReference", "expiresAt"],
  email_change_completed_old_notice: ["locale", "workflowReference", "completedAt"],
  email_change_completed_new_notice: ["locale", "workflowReference", "completedAt"],
  email_address_claim_notice: ["locale", "workflowReference"],
  account_recovery: ["locale", "workflowReference", "expiresAt"],
  account_lifecycle_notice: ["locale", "workflowReference", "lifecycleState", "accountRevision"],
});

function validIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Runtime companion to the event-specific scalar payload types. */
export function assertPartnerOutboxPayload<E extends PartnerOutboxEvent>(
  event: E,
  payload: unknown,
): OutboxPayloadForEvent<E> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError(`Outbox payload for ${event} must be an object.`);
  }
  const allowed = new Set(PAYLOAD_KEYS_BY_EVENT[event]);
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (FORBIDDEN_OUTBOX_KEYS.has(key.toLowerCase()) || !allowed.has(key)) {
      throw new TypeError("Outbox payload contains a forbidden or unknown field.");
    }
    if (value !== null && typeof value === "object") {
      throw new TypeError("Outbox payload values must be scalar.");
    }
    if (key === "locale" && value !== "en" && value !== "es") {
      throw new TypeError("Outbox locale is invalid.");
    }
    if (key === "workflowReference" &&
      (typeof value !== "string" || value.trim().length < 1 || value.trim().length > 200)) {
      throw new TypeError("Outbox workflow reference is invalid.");
    }
    if ((key === "expiresAt" || key === "completedAt") && !validIsoTimestamp(value)) {
      throw new TypeError("Outbox timestamp is invalid.");
    }
    if (key === "lifecycleState" && !ACCOUNT_LIFECYCLE_STATES.includes(value as AccountLifecycleState)) {
      throw new TypeError("Outbox lifecycle state is invalid.");
    }
    if (key === "accountRevision" &&
      (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)) {
      throw new TypeError("Outbox account revision is invalid.");
    }
  }
  return payload as OutboxPayloadForEvent<E>;
}

export const OUTBOX_EVENT_TEMPLATE: Readonly<Record<PartnerOutboxEvent, PartnerOutboxTemplate>> = Object.freeze({
  email_verification_initial: "email_verification",
  email_verification_resend: "email_verification",
  password_reset_request: "password_reset_request",
  password_reset_completed: "password_reset_completed",
  email_change_old_approval: "email_change_old_approval",
  email_change_new_verification: "email_change_new_verification",
  email_change_completed_old_notice: "email_change_completed_old_notice",
  email_change_completed_new_notice: "email_change_completed_new_notice",
  email_address_claim_notice: "email_address_claim_notice",
  account_recovery: "account_recovery",
  account_lifecycle_notice: "lifecycle_notice",
});

type OutboxCommon = Readonly<{
  id?: string;
  userId: string;
  recipientCiphertext: Uint8Array;
  recipientIv: Uint8Array;
  recipientTag: Uint8Array;
  recipientKeyId: string;
  workflowReference: string;
  dedupeHash: Uint8Array;
  attempts?: number;
}>;

type TokenPurposeByEvent = {
  email_verification_initial: "email_verification";
  email_verification_resend: "email_verification";
  password_reset_request: "password_reset";
  email_change_old_approval: "email_change_old_approval";
  email_change_new_verification: "email_change_new_verification";
  account_recovery: "account_recovery";
};

type TokenBearingOutboxCommon<E extends keyof TokenPurposeByEvent> = OutboxCommon & Readonly<{
  tokenReference: string;
  tokenHash: Uint8Array;
  tokenKeyId: string;
  tokenPurpose: TokenPurposeByEvent[E];
}>;

type TokenlessOutboxCommon = OutboxCommon & Readonly<{
  tokenReference?: never;
  tokenHash?: never;
  tokenKeyId?: never;
  tokenPurpose?: never;
}>;

export type PartnerOutboxEnqueueInput = {
  [E in PartnerOutboxEvent]: (E extends keyof TokenPurposeByEvent
    ? TokenBearingOutboxCommon<E>
    : TokenlessOutboxCommon) & {
    event: E;
    template: (typeof OUTBOX_EVENT_TEMPLATE)[E];
    payload?: OutboxPayloadForEvent<E>;
  };
}[PartnerOutboxEvent];

export type OutboxEnqueueInput = PartnerOutboxEnqueueInput;

function byteLength(value: unknown): number {
  return value instanceof Uint8Array ? value.byteLength : -1;
}

/** Validate the non-plaintext envelope and semantic dedupe contract. */
export function assertPartnerOutboxEnqueueInput(
  input: PartnerOutboxEnqueueInput,
): PartnerOutboxEnqueueInput {
  if (!PARTNER_OUTBOX_EVENTS.includes(input.event) ||
      OUTBOX_EVENT_TEMPLATE[input.event] !== input.template) {
    throw new TypeError("Outbox event and template correspondence is invalid.");
  }
  if (!input.userId.trim() || input.userId.trim().length > 200 ||
      !input.workflowReference.trim() || input.workflowReference.trim().length > 200) {
    throw new TypeError("Outbox user and workflow references are required.");
  }
  if (byteLength(input.dedupeHash) !== 32) {
    throw new TypeError("Outbox dedupe hashes must be 32 bytes.");
  }
  if (byteLength(input.recipientCiphertext) < 1 ||
      byteLength(input.recipientIv) !== 12 ||
      byteLength(input.recipientTag) !== 16 ||
      !input.recipientKeyId.trim() || input.recipientKeyId.trim().length > 200) {
    throw new TypeError("Outbox recipient envelopes must be complete.");
  }
  const tokenFieldsPresent = ["tokenHash", "tokenReference", "tokenKeyId", "tokenPurpose"]
    .some((key) => Object.prototype.hasOwnProperty.call(input, key));
  const expectedTokenPurpose: Partial<Record<PartnerOutboxEvent, PartnerTokenPurpose>> = {
    email_verification_initial: "email_verification",
    email_verification_resend: "email_verification",
    password_reset_request: "password_reset",
    email_change_old_approval: "email_change_old_approval",
    email_change_new_verification: "email_change_new_verification",
    account_recovery: "account_recovery",
  };
  if (tokenFieldsPresent) {
    if (byteLength(input.tokenHash) !== 32 || !input.tokenReference?.trim() ||
        input.tokenReference.trim().length > 200 || !input.tokenKeyId?.trim() ||
        input.tokenKeyId.trim().length > 200 || !input.tokenPurpose ||
        expectedTokenPurpose[input.event] !== input.tokenPurpose) {
      throw new TypeError("Outbox token metadata is incomplete.");
    }
  } else if (expectedTokenPurpose[input.event]) {
    throw new TypeError("Token-bearing outbox events require token metadata.");
  }
  if (input.payload !== undefined) {
    assertPartnerOutboxPayload(input.event, input.payload);
  }
  return input;
}

export const OUTBOX_RETRY_DELAY_MINUTES = Object.freeze([1, 2, 5, 10] as const);
