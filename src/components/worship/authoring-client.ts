/**
 * Section 8B: pure, tested helpers behind the Worship authoring UI.
 *
 * Nothing in this file touches the DOM or React. It builds requests, derives
 * per-attempt Idempotency-Key values, validates form input the same way the
 * server does, and maps every server error code to a plain-language message.
 * `WorshipAuthoringSection.tsx` is the only caller.
 *
 * The Idempotency-Key shape follows AccountTransferPanel's pattern
 * (`src/components/partner/manage/AccountTransferPanel.tsx`): a stable,
 * non-cryptographic hash of the intended change folded into the key so a
 * retry of the SAME attempt reuses the SAME key. This file adds an explicit
 * attempt counter on top of that pattern (`createAttemptTracker`) because,
 * unlike an account transfer, a Worship service create always carries
 * `expectedRevision: 0` and otherwise has no natural discriminator: without a
 * counter, two genuinely different services created with identical fields
 * would collide on the same key and the second create would silently replay
 * the first one's response instead of creating a second service. The tracker
 * keeps the same (fingerprint, attempt) pair for every retry of a still-open
 * attempt, and only advances the counter once that attempt has settled
 * (succeeded) and the same payload is submitted again on purpose.
 */
import { PartnerHttpError, partnerFetch } from "@/lib/partner/client-http";
import type {
  WorshipAuthoredFields,
  WorshipAuthoredServiceDetail,
  WorshipAuthoredServiceListing,
  WorshipAuthoredServiceResponse,
  WorshipAuthorityStatus,
  WorshipAuthorityTransitionResult,
  WorshipServiceSlotValue,
} from "@/lib/worship/authoring";
import type { WorshipStorageKind } from "@/lib/worship/preview-storage";

// ---------------------------------------------------------------------------
// Small mirrors of server-side constants.
//
// These are intentionally re-declared rather than imported: `authoring.ts`
// pulls in the PostgreSQL-backed partner database module, and importing any
// runtime value from it (even a constant) would bundle server-only code into
// this client component tree. Only `import type` reaches into that module.
// ---------------------------------------------------------------------------

export const WORSHIP_REGULAR_SLOTS = [
  "tuesday",
  "saturday_morning",
  "saturday_afternoon",
  "saturday_evening",
] as const;
export type WorshipRegularSlot = (typeof WORSHIP_REGULAR_SLOTS)[number];
export const WORSHIP_EXTRA_SERVICE_SLOT = "special" as const;
export type WorshipServiceKind = "regular" | "special";

/** Mirrors `WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS` in `authoring.ts`. */
export const WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS = 3_600_000;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

// ---------------------------------------------------------------------------
// Field validation. Every returned string is safe to show an Administrator.
// A `null` return means the value is valid.
// ---------------------------------------------------------------------------

export function validateServiceDate(value: string): string | null {
  const trimmed = value.trim();
  if (!DATE_PATTERN.test(trimmed)) return "Enter a date that looks like 2026-09-05.";
  if (Number.isNaN(Date.parse(`${trimmed}T00:00:00.000Z`))) {
    return "Enter a real calendar date.";
  }
  return null;
}

export function validateWorshipLabel(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    return "The worship label must be between 2 and 120 characters.";
  }
  return null;
}

export function validateLocalStartTime(value: string): string | null {
  if (!TIME_PATTERN.test(value.trim())) return "Enter a start time that looks like 09:00.";
  return null;
}

export function validateDurationMinutes(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return "Duration must be a whole number of minutes.";
  const minutes = Number(trimmed);
  if (minutes < 15 || minutes > 480) {
    return "Duration must be between 15 and 480 minutes.";
  }
  return null;
}

export function validateChoirSong(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 128) return "The choir song must be 128 characters or fewer.";
  return null;
}

export function validateReason(value: string, required: boolean): string | null {
  const trimmed = value.trim();
  if (!required && !trimmed) return null;
  if (trimmed.length < 1 || trimmed.length > 500) {
    return required
      ? "A reason is required and must be 500 characters or fewer."
      : "A reason must be 500 characters or fewer.";
  }
  return null;
}

export interface WorshipServiceFormInput {
  kind: WorshipServiceKind;
  regularSlot: WorshipRegularSlot;
  serviceDate: string;
  name: string;
  localStartTime: string;
  durationMinutes: string;
  choirSong: string;
  reason: string;
}

export type WorshipServiceFormField =
  | "serviceDate"
  | "serviceSlot"
  | "name"
  | "localStartTime"
  | "durationMinutes"
  | "choirSong"
  | "reason";

export type WorshipServiceFormErrors = Partial<Record<WorshipServiceFormField, string>>;

export type WorshipServiceFormResult =
  | { ok: true; fields: WorshipAuthoredFields; reason: string | null }
  | { ok: false; errors: WorshipServiceFormErrors };

/**
 * Validates a create or edit form the same way `authoredFieldsInput` in
 * `authoring.ts` does, so an Administrator sees a field-level problem before
 * the round trip rather than a generic server rejection.
 */
export function validateWorshipServiceForm(
  input: WorshipServiceFormInput,
  options: { requireReason?: boolean } = {},
): WorshipServiceFormResult {
  const errors: WorshipServiceFormErrors = {};

  const dateError = validateServiceDate(input.serviceDate);
  if (dateError) errors.serviceDate = dateError;

  if (input.kind === "regular" && !WORSHIP_REGULAR_SLOTS.includes(input.regularSlot)) {
    errors.serviceSlot = "Choose a regular service slot.";
  }

  const nameError = validateWorshipLabel(input.name);
  if (nameError) errors.name = nameError;

  const timeError = validateLocalStartTime(input.localStartTime);
  if (timeError) errors.localStartTime = timeError;

  const durationError = validateDurationMinutes(input.durationMinutes);
  if (durationError) errors.durationMinutes = durationError;

  const choirError = validateChoirSong(input.choirSong);
  if (choirError) errors.choirSong = choirError;

  const reasonError = validateReason(input.reason, options.requireReason ?? false);
  if (reasonError) errors.reason = reasonError;

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const slot: WorshipServiceSlotValue =
    input.kind === "special" ? WORSHIP_EXTRA_SERVICE_SLOT : input.regularSlot;
  const trimmedChoirSong = input.choirSong.trim();
  const trimmedReason = input.reason.trim();

  return {
    ok: true,
    fields: {
      serviceDate: input.serviceDate.trim(),
      serviceSlot: slot,
      name: input.name.trim(),
      localStartTime: input.localStartTime.trim(),
      durationMinutes: Number(input.durationMinutes.trim()),
      timezone: "America/Los_Angeles",
      choirSong: trimmedChoirSong ? trimmedChoirSong : null,
    },
    reason: trimmedReason ? trimmedReason : null,
  };
}

export function validateRollbackTarget(
  targetRevision: number | null,
  currentRevision: number,
): string | null {
  if (targetRevision === null || !Number.isInteger(targetRevision)) {
    return "Choose a revision to roll back to.";
  }
  if (targetRevision >= currentRevision) {
    return "Choose a revision earlier than the current one.";
  }
  return null;
}

export function validateAuthorityEvidenceHash(value: string | null): string | null {
  if (!value || !SHA256_PATTERN.test(value)) {
    return "The current snapshot hash is not available yet. Reload the status and try again.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Offline edit drafts, scoped to one service.
//
// Section 8B's recorded open residual: an Administrator's in-progress edit
// to one service must survive a reload or a dropped connection without
// leaking into, or being overwritten by, a different service's draft, and
// must never be silently replayed onto a service that has moved on (edited
// elsewhere, published, cancelled, or rolled back) since the draft was
// written.
//
// The storage itself is `buildWorshipStorageKey` / `writeWorshipStorage` /
// `readWorshipStorage` from `@/lib/worship/preview-storage` (actor-scoped,
// TTL-bound, cleared on logout and account switch) -- this file adds no new
// storage mechanism. `WORSHIP_AUTHORING_DRAFT_KIND` reuses the existing
// "assignment-draft" kind rather than a new one (`WorshipStorageKind` is a
// closed union owned by that module); every authoring draft's `id` is built
// through `buildWorshipAuthoringDraftId`, which prefixes the service id with
// "authoring:" so it can never equal the bare "-" that a kind-only key (no
// `id` passed) resolves to -- the shape every non-authoring "assignment-draft"
// caller in this codebase uses today. That prefix, plus the real service id,
// is what keeps two services' drafts from colliding with each other or with
// the schedule-assignment draft this same kind already carries.
// ---------------------------------------------------------------------------

export const WORSHIP_AUTHORING_DRAFT_KIND: WorshipStorageKind = "assignment-draft";

/** Builds the per-service `id` segment of an authoring draft's storage key. See above for why the prefix matters. */
export function buildWorshipAuthoringDraftId(serviceId: string): string {
  return `authoring:${serviceId}`;
}

/**
 * The form fields an authoring draft remembers. Deliberately the same shape
 * `validateWorshipServiceForm` already validates, so a recovered draft is
 * replayed through the exact same validation path as a fresh edit.
 */
export type WorshipAuthoringDraftFields = WorshipServiceFormInput;

export interface WorshipAuthoringDraftEnvelope {
  /** The service revision this draft's fields were captured against. */
  baseRevision: number;
  fields: WorshipAuthoringDraftFields;
}

export type WorshipAuthoringDraftRecovery =
  | { status: "none" }
  | { status: "fresh"; fields: WorshipAuthoringDraftFields }
  | { status: "stale" };

/**
 * Decides whether a recovered draft is safe to apply. A draft is "fresh"
 * only when it was captured at the exact revision the server holds right
 * now; any other revision means the service changed elsewhere since the
 * draft was written, so it is "stale" and the caller must not apply its
 * fields -- discard it, or surface it without applying it.
 */
export function evaluateWorshipAuthoringDraft(
  stored: WorshipAuthoringDraftEnvelope | null,
  currentRevision: number,
): WorshipAuthoringDraftRecovery {
  if (!stored) return { status: "none" };
  if (stored.baseRevision !== currentRevision) return { status: "stale" };
  return { status: "fresh", fields: stored.fields };
}

/** True once the fields differ from the service's own saved values, so an untouched form never writes a draft. */
export function hasWorshipAuthoringDraftChanges(
  fields: WorshipAuthoringDraftFields,
  baseline: WorshipAuthoringDraftFields,
): boolean {
  return (
    fields.kind !== baseline.kind ||
    fields.regularSlot !== baseline.regularSlot ||
    fields.serviceDate !== baseline.serviceDate ||
    fields.name !== baseline.name ||
    fields.localStartTime !== baseline.localStartTime ||
    fields.durationMinutes !== baseline.durationMinutes ||
    fields.choirSong !== baseline.choirSong ||
    fields.reason !== baseline.reason
  );
}

// ---------------------------------------------------------------------------
// Per-attempt idempotency keys.
// ---------------------------------------------------------------------------

/**
 * A small, stable (non-cryptographic) hash of a string. Deterministic: the
 * same input always produces the same hash, in this process or any other.
 * Matches the DJB2 shape used by `stableStringHash` in AccountTransferPanel.
 */
export function stableStringHash(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(16);
}

export function buildWorshipIdempotencyKey(
  operation: string,
  targetId: string,
  fingerprint: string,
  attempt: number,
): string {
  return `wship-${operation}-${targetId}-${fingerprint}-${attempt}`;
}

export interface WorshipAttempt {
  fingerprint: string;
  attempt: number;
}

export interface AttemptTracker {
  /**
   * Call before every submission of the same logical change. Returns the
   * same (fingerprint, attempt) pair for a retry of a still-open attempt, and
   * a new attempt number only when the payload changed or the previous
   * attempt with this exact payload already settled.
   */
  next(payload: unknown): WorshipAttempt;
  /** Call once the request behind the last `next()` call has succeeded. */
  settle(): void;
}

export function createAttemptTracker(): AttemptTracker {
  let fingerprint: string | null = null;
  let attempt = 0;
  let settled = true;
  return {
    next(payload: unknown): WorshipAttempt {
      const nextFingerprint = stableStringHash(JSON.stringify(payload));
      if (fingerprint === nextFingerprint) {
        if (settled) {
          attempt += 1;
          settled = false;
        }
      } else {
        fingerprint = nextFingerprint;
        attempt = 0;
        settled = false;
      }
      return { fingerprint, attempt };
    },
    settle(): void {
      settled = true;
    },
  };
}

// ---------------------------------------------------------------------------
// Request builders. Every mutation carries Idempotency-Key and the caller's
// latest server-known revision. None of these perform the fetch themselves.
// ---------------------------------------------------------------------------

export interface WorshipAuthoringRequestInit {
  path: string;
  method: "GET" | "POST" | "PATCH";
  headers: Record<string, string>;
  body?: string;
}

export function buildListServicesRequest(): WorshipAuthoringRequestInit {
  return { path: "/api/worship/services/manage", method: "GET", headers: {} };
}

export function buildGetServiceRequest(serviceId: string): WorshipAuthoringRequestInit {
  return {
    path: `/api/worship/services/${encodeURIComponent(serviceId)}/manage`,
    method: "GET",
    headers: {},
  };
}

export function buildAuthorityStatusRequest(): WorshipAuthoringRequestInit {
  return { path: "/api/worship/services/manage/authority", method: "GET", headers: {} };
}

export function buildCreateServiceRequest(
  fields: WorshipAuthoredFields,
  reason: string | null,
  idempotencyKey: string,
): WorshipAuthoringRequestInit {
  const body = { expectedRevision: 0, ...fields, reason };
  return {
    path: "/api/worship/services/manage",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

export function buildEditServiceRequest(
  serviceId: string,
  expectedRevision: number,
  fields: WorshipAuthoredFields,
  reason: string | null,
  idempotencyKey: string,
): WorshipAuthoringRequestInit {
  const body = { expectedRevision, ...fields, reason };
  return {
    path: `/api/worship/services/${encodeURIComponent(serviceId)}/manage`,
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

export function buildPublishServiceRequest(
  serviceId: string,
  expectedRevision: number,
  reason: string | null,
  idempotencyKey: string,
): WorshipAuthoringRequestInit {
  const body = { action: "publish", expectedRevision, reason };
  return {
    path: `/api/worship/services/${encodeURIComponent(serviceId)}/manage`,
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

export function buildRollbackServiceRequest(
  serviceId: string,
  expectedRevision: number,
  targetRevision: number,
  reason: string,
  idempotencyKey: string,
): WorshipAuthoringRequestInit {
  const body = { action: "rollback", expectedRevision, targetRevision, reason };
  return {
    path: `/api/worship/services/${encodeURIComponent(serviceId)}/manage`,
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

export function buildCancelServiceRequest(
  serviceId: string,
  expectedRevision: number,
  reason: string,
  idempotencyKey: string,
): WorshipAuthoringRequestInit {
  const body = { expectedRevision, reason };
  return {
    path: `/api/worship/services/${encodeURIComponent(serviceId)}/cancel`,
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

export interface WorshipTransitionEvidenceInput {
  expectedAuthorityRevision: number;
  expectedLastAdoptedSequence: number;
  expectedFullSha256: string;
  reason: string;
}

export function buildTransitionToVercelRequest(
  input: WorshipTransitionEvidenceInput,
  idempotencyKey: string,
): WorshipAuthoringRequestInit {
  const body = { action: "transition_to_vercel", ...input };
  return {
    path: "/api/worship/services/manage/authority",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

export interface WorshipRollbackAuthorityInput {
  expectedAuthorityRevision: number;
  reason: string;
}

export function buildRollbackAuthorityRequest(
  input: WorshipRollbackAuthorityInput,
  idempotencyKey: string,
): WorshipAuthoringRequestInit {
  const body = { action: "rollback_to_firebase", ...input };
  return {
    path: "/api/worship/services/manage/authority",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  };
}

// ---------------------------------------------------------------------------
// Executing a built request through the shared partner fetch wrapper.
// ---------------------------------------------------------------------------

export async function performWorshipAuthoringRequest<T>(
  request: WorshipAuthoringRequestInit,
  fallbackMessage: string,
): Promise<T> {
  return partnerFetch<T>(
    request.path,
    { method: request.method, headers: request.headers, body: request.body },
    { fallbackMessage },
  );
}

export type WorshipServicesListResponse = WorshipAuthoredServiceListing;
export type WorshipServiceDetailResponse = WorshipAuthoredServiceDetail;
export type WorshipServiceMutationResponse = WorshipAuthoredServiceResponse;
export type WorshipAuthorityStatusResponse = WorshipAuthorityStatus;
export type WorshipAuthorityTransitionResponse = WorshipAuthorityTransitionResult;

/**
 * A 200 response is not proof of a well-formed body: a route this UI does not
 * yet know about (or a test's catch-all mock) can answer `{}` with success.
 * Every read the UI trusts enough to render forms from is shape-checked
 * first, so an unexpected body becomes a plain error state instead of a
 * crash reading `.map` off `undefined`.
 */
export function isWorshipServicesListResponse(value: unknown): value is WorshipServicesListResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.authority === "object" &&
    candidate.authority !== null &&
    Array.isArray(candidate.services) &&
    Array.isArray(candidate.bridgeServices)
  );
}

export function isWorshipAuthorityStatusResponse(value: unknown): value is WorshipAuthorityStatusResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.authority === "object" &&
    candidate.authority !== null &&
    typeof candidate.sync === "object" &&
    candidate.sync !== null &&
    Array.isArray(candidate.transitions)
  );
}

export function isWorshipServiceDetailResponse(value: unknown): value is WorshipServiceDetailResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.service === "object" &&
    candidate.service !== null &&
    Array.isArray(candidate.history) &&
    Array.isArray(candidate.auditEvents)
  );
}

export const WORSHIP_AUTHORING_UNEXPECTED_SHAPE_MESSAGE =
  "That response was not in the expected shape. Reload and try again.";

// ---------------------------------------------------------------------------
// Plain-language error mapping. The server already returns a human message
// for most codes (see `authoring.ts`); this table is the fallback for a
// missing or unhelpfully generic one, and is what every failure path in the
// UI is guaranteed to show something readable from.
// ---------------------------------------------------------------------------

export const WORSHIP_AUTHORING_NOT_ENABLED_MESSAGE =
  "Worship authoring is not enabled yet. Firebase remains the schedule authority.";

export const WORSHIP_AUTHORING_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  not_found: WORSHIP_AUTHORING_NOT_ENABLED_MESSAGE,
  idempotency_key_required: "This change needs a fresh retry key. Try again.",
  invalid_request: "Check the form for a missing or invalid field, then try again.",
  revision_mismatch: "This changed while you were editing it. Reload and try again.",
  idempotency_conflict: "That retry attempt does not match this change anymore. Reload and try again.",
  bridge_owned: "Firebase still owns this service. Complete the authority transition before editing it here.",
  service_cancelled: "This service is cancelled. Create a new service instead.",
  service_slot_taken:
    "That date already has a service in this slot. Edit the existing one, or add an extra service instead.",
  invalid_rollback_target: "Choose a revision earlier than the current one.",
  revision_not_found: "That revision is not in this service's history.",
  authority_revision_mismatch:
    "The authority record moved while you were reviewing it. Reload the status and try again.",
  authority_already_vercel: "Vercel is already the schedule authority.",
  authority_already_firebase: "Firebase is already the schedule authority.",
  staged_parts_open: "A multipart snapshot is still staged. Let it finish or expire before transitioning.",
  unresolved_names_open: "Unresolved member names are still queued. Resolve them before transitioning.",
  parity_evidence_mismatch:
    "The parity evidence you presented does not match the last adopted snapshot. Reload the status and try again.",
  parity_evidence_stale:
    "The last adopted Firebase snapshot is older than the freshness window. Run a final sync, then transition.",
  authority_frozen_reconcile_required:
    "A Vercel-authored change has already landed, so an automatic rollback is no longer safe. Reconcile the two sides instead.",
};

/** The server's own generic 404 body text; not worth showing verbatim. */
const GENERIC_NOT_FOUND_TEXT = "Resource not found.";

export function describeWorshipAuthoringError(code: string, serverMessage?: string | null): string {
  const trimmed = serverMessage?.trim();
  if (trimmed && trimmed !== GENERIC_NOT_FOUND_TEXT) return trimmed;
  return WORSHIP_AUTHORING_ERROR_MESSAGES[code] ?? "The request could not be completed. Try again.";
}

export function isWorshipAuthoringUnavailableError(error: unknown): boolean {
  return error instanceof PartnerHttpError && error.status === 404 && error.code === "not_found";
}

export function worshipAuthoringErrorCode(error: unknown): string {
  return error instanceof PartnerHttpError ? error.code : "request_failed";
}

export function worshipAuthoringErrorMessage(error: unknown): string {
  if (error instanceof PartnerHttpError) {
    return describeWorshipAuthoringError(error.code, error.message);
  }
  return "The request could not be completed. Try again.";
}

// ---------------------------------------------------------------------------
// A stale-response guard for concurrent fetches: a component keeps one guard
// per independent load and only applies a response whose id is still current.
// ---------------------------------------------------------------------------

export interface RequestIdGuard {
  next(): number;
  isCurrent(id: number): boolean;
}

export function createRequestIdGuard(): RequestIdGuard {
  let current = 0;
  return {
    next(): number {
      current += 1;
      return current;
    },
    isCurrent(id: number): boolean {
      return id === current;
    },
  };
}

// ---------------------------------------------------------------------------
// Mutation state. `succeeded` is reachable only through `resolve`, which the
// caller must feed from an awaited server response body -- never from local
// form state -- so "saved" can never be shown before the durable result.
// ---------------------------------------------------------------------------

export type WorshipMutationState<T> =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "succeeded"; result: T }
  | { status: "failed"; code: string; message: string };

export type WorshipMutationAction<T> =
  | { type: "start" }
  | { type: "resolve"; result: T }
  | { type: "reject"; code: string; message: string }
  | { type: "reset" };

export function worshipMutationReducer<T>(
  state: WorshipMutationState<T>,
  action: WorshipMutationAction<T>,
): WorshipMutationState<T> {
  switch (action.type) {
    case "start":
      return { status: "pending" };
    case "resolve":
      return { status: "succeeded", result: action.result };
    case "reject":
      return { status: "failed", code: action.code, message: action.message };
    case "reset":
      return { status: "idle" };
    default:
      return state;
  }
}

export const initialWorshipMutationState: WorshipMutationState<never> = { status: "idle" };

// ---------------------------------------------------------------------------
// Display helpers.
// ---------------------------------------------------------------------------

export function shortSha256(value: string | null): string {
  if (!value) return "not available";
  return value.slice(0, 12);
}

export function evidenceAgeLabel(ageMs: number | null, maxAgeMs: number): string {
  if (ageMs === null) return "No adopted snapshot yet.";
  const minutes = Math.floor(ageMs / 60_000);
  const maxMinutes = Math.floor(maxAgeMs / 60_000);
  if (ageMs > maxAgeMs) {
    return `${minutes} minutes old, past the ${maxMinutes}-minute freshness window.`;
  }
  return `${minutes} minutes old, within the ${maxMinutes}-minute freshness window.`;
}
