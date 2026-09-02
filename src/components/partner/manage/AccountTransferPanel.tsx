"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  History,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { partnerFetch } from "@/lib/partner/client-http";
import { buttonPrimary, buttonSecondary, Feedback, fieldClass, Modal, StatusBadge } from "./ui";
import {
  adminAccountDetailPath,
  adminAccountSearchPayload,
} from "./AccountDirectoryPanel";
import {
  OPAQUE_ACCOUNT_ID,
  OPAQUE_TRANSFER_ID,
  transferTabHref,
} from "@/lib/partner/navigation";
import type {
  AccountTransferApplyResultDto,
  AccountTransferItemDto,
  AccountTransferPreviewDto,
  AccountTransferReversalApplyResultDto,
  AccountTransferReversalPreviewDto,
  AdminAccountDirectoryResponse,
  AdminAccountRecord,
} from "./types";

export type TransferRequest = <T>(
  path: string,
  init?: RequestInit,
  options?: { fallbackMessage?: string },
) => Promise<T>;

export interface TransferParsedSearchParams {
  source: string | null;
  destination: string | null;
  transfer: string | null;
}

export function parseTransferSearchParams(
  searchParams: URLSearchParams | Readonly<Record<string, string | string[] | undefined>>,
): TransferParsedSearchParams {
  const getParam = (key: string): string | null => {
    if (searchParams instanceof URLSearchParams) return searchParams.get(key);
    const val = searchParams[key];
    return Array.isArray(val) ? val[0] ?? null : val ?? null;
  };

  const rawSource = getParam("source");
  const rawDestination = getParam("destination");
  const rawTransfer = getParam("transfer");

  const source = rawSource && OPAQUE_ACCOUNT_ID.test(rawSource) ? rawSource : null;
  const destination = rawDestination && OPAQUE_ACCOUNT_ID.test(rawDestination) ? rawDestination : null;
  const transfer = rawTransfer && OPAQUE_TRANSFER_ID.test(rawTransfer) ? rawTransfer : null;

  return { source, destination, transfer };
}

const BLOCKER_EXPLANATIONS: Record<string, string> = {
  last_app_admin: "Transferring this administrator would leave fewer than two authenticating app administrators.",
  rooms_reservation: "An account holds an active or pending Study Rooms reservation. Rooms reservations cannot be transferred automatically.",
  actor_source_forbidden: "You cannot transfer your own account. Another administrator must perform this transfer.",
  actor_destination_forbidden: "You cannot receive a transfer into your own account. Another administrator must perform this transfer.",
  source_not_operational: "The source account is not operational, is suspended, deleted, locked, or already in transfer.",
  destination_not_operational: "The destination account is not operational, is suspended, deleted, locked, or already in transfer.",
  destination_credential_required: "The destination account does not have a usable password, PIN, or passkey credential.",
  nonequivalent_membership_collision: "The destination already has an active membership in a different group or unit.",
  nonequivalent_placement_collision: "The destination already has an active roster placement in a different group or unit.",
  nonequivalent_phone_identity_collision: "The destination already has an active phone identity with a different phone number.",
  unsupported_role_scope: "The destination cannot carry the leader appointment scope of the source account.",
  unsupported_accommodation_anchor: "The worship accommodation is anchored to a roster entry that cannot be transferred automatically.",
  unsupported_supervised_role: "The assistant overseer role requires a supervising overseer appointment at the destination.",
  accommodation_anchor_drift: "The worship accommodation roster anchor changed after the transfer was applied.",
  reversal_role_prerequisite_missing: "The supervising overseer appointment required to restore this role is no longer active.",
  transfer_blocked: "The transfer is blocked by current account state or manual review requirements.",
  stale_transfer: "The transfer preview is stale or account records changed. Please generate a new preview.",
  stale_reversal: "The reversal preview is stale or account records changed. Please generate a new preview.",
  transfer_schema_unavailable: "Account transfer requires a newer database schema version.",
  account_transfer_unavailable: "Account transfer requires the PostgreSQL database foundation.",
  lifecycle_review: "A pending lifecycle review exists for one of the accounts.",
  email_change_review: "A pending email change request exists for one of the accounts.",
  pending_invitation: "A pending invitation exists for one of the accounts.",
  pending_enrollment: "A pending enrollment session exists for one of the accounts.",
  pending_worship_enrollment: "A pending worship enrollment session exists for one of the accounts.",
  open_recovery: "An active recovery token exists for one of the accounts.",
  live_outbox: "Unsent messages exist in the outbox for one of the accounts.",
  open_rooms_workflow: "An open Study Rooms access request exists.",
  open_location_request: "An open location request exists.",
  open_join_link: "An active group join link created by this account exists.",
  open_join_application: "An open group join application exists.",
  rooms_offer: "An active Study Rooms replacement offer exists.",
  rooms_appeal: "A pending Study Rooms override appeal exists.",
  rooms_hold: "An active Study Rooms restoration hold exists.",
  rooms_override: "A pending or approved Study Rooms override request exists.",
  rooms_suspension: "An active Study Rooms suspension exists.",
  undelivered_reminder: "An undelivered reservation reminder exists.",
  live_reminder_job: "An active reminder processing job exists.",
  unread_partner_notification: "Unread notifications exist for one of the accounts.",
  pending_worship_notification: "Pending worship push notifications exist.",
  open_support_request: "An open support request exists.",
  sheet_workflow: "An open worship schedule change request exists.",
  active_module_denial: "An active module denial exists on one of the accounts.",
  grant_denial_conflict: "A module has both an active grant and an active denial across the accounts.",
  preaching_ministry_ownership: "An account owns preaching ministry contact records.",
  active_source_partner_calendar_feed: "The source account has an active partner calendar feed.",
  active_source_worship_calendar_feed: "The source account has an active worship calendar feed.",
  inventory_unverified: "The account transfer inventory could not be verified.",
  post_apply_drift: "The accounts or moved records changed after the transfer was applied.",
  row_drift: "A moved record was modified or deleted after the transfer was applied.",
  row_digest_drift: "A moved record digest no longer matches the transfer journal.",
  redirect_missing: "The transfer redirect reference is missing.",
  redirect_drift: "The transfer redirect reference changed after apply.",
  journal_incomplete: "The transfer journal records are incomplete.",
  secret_action_not_reversible: "Secret actions cannot be reversed.",
  unknown_carrier: "An unrecognized data carrier was found in the transfer journal.",
};

export function blockerExplanation(code: string): string {
  if (BLOCKER_EXPLANATIONS[code]) return BLOCKER_EXPLANATIONS[code];
  return `Transfer condition blocked: ${code.replaceAll("_", " ")}.`;
}

export function mapTransferItemActionLabel(action: string): string {
  switch (action) {
    case "move":
      return "Move";
    case "merge":
      return "Merge";
    case "end":
      return "End and recreate";
    case "reissue":
      return "Reissue secret";
    case "manual_review":
      return "Manual review";
    default:
      return action.replaceAll("_", " ");
  }
}

export function mapTransferPolicyLabel(policyValue: string): string {
  switch (policyValue) {
    case "destination_wins":
      return "Destination wins";
    case "fill_destination":
      return "Fill empty destination";
    case "end_and_recreate":
      return "End and recreate";
    case "manual_review_required":
      return "Manual review required";
    case "preserve_source_history":
      return "Preserve source history";
    case "canonical_parent_before_child":
      return "Parent before child";
    case "source_frozen":
      return "Source frozen";
    case "exact_digest_only":
      return "Exact digest only";
    default:
      return policyValue.replaceAll("_", " ");
  }
}

export interface TransferPreviewViewModel {
  transferId: string;
  transferRevision: number;
  state: "previewed" | "blocked";
  canApply: boolean;
  blockersWithExplanation: Array<{ code: string; explanation: string }>;
  items: readonly AccountTransferItemDto[];
  itemCount: number;
  inventoryDigest: string;
  collisionCount: number;
}

export function mapTransferPreviewViewModel(dto: AccountTransferPreviewDto): TransferPreviewViewModel {
  return {
    transferId: dto.transferId,
    transferRevision: dto.transferRevision,
    state: dto.state,
    canApply: dto.canApply,
    blockersWithExplanation: dto.blockers.map((code) => ({
      code,
      explanation: blockerExplanation(code),
    })),
    items: dto.items,
    itemCount: dto.itemCount,
    inventoryDigest: dto.inventoryDigest,
    collisionCount: dto.items.filter(
      (item) => item.action === "merge" || item.collisionPolicy === "destination_wins",
    ).length,
  };
}

export interface TransferReversalPreviewViewModel {
  transferId: string;
  reversalRevision: number;
  canReverse: boolean;
  blockersWithExplanation: Array<{ code: string; explanation: string }>;
  appliedPostDigest: string | null;
}

export function mapTransferReversalPreviewViewModel(
  dto: AccountTransferReversalPreviewDto,
): TransferReversalPreviewViewModel {
  return {
    transferId: dto.transferId,
    reversalRevision: dto.reversalRevision,
    canReverse: dto.canReverse,
    blockersWithExplanation: dto.blockers.map((code) => ({
      code,
      explanation: blockerExplanation(code),
    })),
    appliedPostDigest: dto.appliedPostDigest,
  };
}

export function transferPreviewPayload(
  sourceUserId: string,
  destinationUserId: string,
  reason: string,
): { sourceUserId: string; destinationUserId: string; reason: string } {
  const normSource = sourceUserId.trim();
  const normDest = destinationUserId.trim();
  const normReason = reason.trim();

  if (!normSource || !OPAQUE_ACCOUNT_ID.test(normSource)) {
    throw new Error("A valid source account identifier is required.");
  }
  if (!normDest || !OPAQUE_ACCOUNT_ID.test(normDest)) {
    throw new Error("A valid destination account identifier is required.");
  }
  if (normSource === normDest) {
    throw new Error("Source and destination accounts must be different.");
  }
  if (normReason.length < 2 || normReason.length > 500) {
    throw new Error("A printable reason between 2 and 500 characters is required.");
  }

  return {
    sourceUserId: normSource,
    destinationUserId: normDest,
    reason: normReason,
  };
}

export function transferApplyPayload(
  transferId: string,
  transferRevision: number,
): { transferId: string; transferRevision: number } {
  const normId = transferId.trim();
  if (!normId || !OPAQUE_TRANSFER_ID.test(normId)) {
    throw new Error("A valid transfer identifier is required.");
  }
  if (!Number.isSafeInteger(transferRevision) || transferRevision < 1) {
    throw new Error("A positive expected revision is required.");
  }
  return { transferId: normId, transferRevision };
}

export function transferReversalPreviewPayload(
  transferId: string,
  reason: string,
): { transferId: string; reason: string } {
  const normId = transferId.trim();
  const normReason = reason.trim();
  if (!normId || !OPAQUE_TRANSFER_ID.test(normId)) {
    throw new Error("A valid transfer identifier is required.");
  }
  if (normReason.length < 2 || normReason.length > 500) {
    throw new Error("A printable reason between 2 and 500 characters is required.");
  }
  return { transferId: normId, reason: normReason };
}

export function transferReversalApplyPayload(
  transferId: string,
  transferRevision: number,
  reversalRevision: number,
  reason: string,
): { transferId: string; transferRevision: number; reversalRevision: number; reason: string } {
  const normId = transferId.trim();
  const normReason = reason.trim();
  if (!normId || !OPAQUE_TRANSFER_ID.test(normId)) {
    throw new Error("A valid transfer identifier is required.");
  }
  if (!Number.isSafeInteger(transferRevision) || transferRevision < 1) {
    throw new Error("A positive transfer revision is required.");
  }
  if (!Number.isSafeInteger(reversalRevision) || reversalRevision < 1) {
    throw new Error("A positive reversal revision is required.");
  }
  if (normReason.length < 2 || normReason.length > 500) {
    throw new Error("A printable reason between 2 and 500 characters is required.");
  }
  return {
    transferId: normId,
    transferRevision,
    reversalRevision,
    reason: normReason,
  };
}

/**
 * A small, stable (non-cryptographic) hash of a string, used only to fold a
 * free-text value such as the operational reason into an idempotency key
 * without embedding the text itself. Deterministic: the same input always
 * produces the same hash, in this process or any other.
 */
export function stableStringHash(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(16);
}

/**
 * Stable per logical attempt: the same operation, target, and discriminator
 * (a revision number for apply and reversal-apply, or a hash of the trimmed
 * reason for preview and reversal-preview, whose server fingerprint includes
 * the reason) always produce the same key, so a retry after a lost response
 * replays instead of creating a second request. A new preview revision, or an
 * edited reason, yields a new key so it is treated as a new attempt.
 * `discriminator` is omitted only when the operation has none at all.
 */
export function generateIdempotencyKey(operation: string, targetId: string, discriminator?: number | string): string {
  return discriminator === undefined ? `${operation}-${targetId}` : `${operation}-${targetId}-${discriminator}`;
}

/** Shared with InvitationsPanel's identical helper: a lower request id lost the race. */
export function isStaleTransferResponse(responseRequestId: number, latestRequestId: number): boolean {
  return responseRequestId < latestRequestId;
}

export async function mutateTransferAndRefresh<T>({
  action,
  refresh,
}: {
  action: () => Promise<T>;
  refresh: () => Promise<unknown>;
}): Promise<
  | { kind: "refreshed"; result: T }
  | { kind: "saved_refresh_failed"; result: T; message: string }
> {
  const result = await action();
  try {
    await refresh();
    return { kind: "refreshed", result };
  } catch (refreshError) {
    const message = refreshError instanceof Error ? refreshError.message : "The updated account state could not be refreshed.";
    return { kind: "saved_refresh_failed", result, message };
  }
}

export function AccountTransferPanel({
  basePath = "/manage",
  preview = false,
}: {
  basePath?: string;
  preview?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const parsedParams = useMemo(() => parseTransferSearchParams(searchParams), [searchParams]);
  // The "previous prop" snapshot for the render-time URL sync below: state,
  // not a ref, per React's own "adjusting state when a prop changes" guidance
  // (refs may not be read or written during render).
  const [lastSyncedSource, setLastSyncedSource] = useState<string | null>(parsedParams.source);
  const [lastSyncedDestination, setLastSyncedDestination] = useState<string | null>(parsedParams.destination);

  // Monotonic request identities: an in-flight fetch whose id falls behind the
  // latest one for its own category lost the race and its result is discarded
  // (see isStaleTransferResponse), the same request-identity guard InvitationsPanel uses.
  const previewRequestIdRef = useRef(0);
  const reversalPreviewRequestIdRef = useRef(0);
  const sourceDetailRequestIdRef = useRef(0);
  const destinationDetailRequestIdRef = useRef(0);

  const [isUnavailable, setIsUnavailable] = useState(false);
  const [sourceId, setSourceId] = useState<string>(parsedParams.source ?? "");
  const [destinationId, setDestinationId] = useState<string>(parsedParams.destination ?? "");
  const [sourceAccount, setSourceAccount] = useState<AdminAccountRecord | null>(null);
  const [destinationAccount, setDestinationAccount] = useState<AdminAccountRecord | null>(null);

  const [transferReason, setTransferReason] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewDto, setPreviewDto] = useState<AccountTransferPreviewDto | null>(null);

  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [applyLoading, setApplyLoading] = useState(false);
  const [appliedResult, setAppliedResult] = useState<AccountTransferApplyResultDto | null>(null);
  // Generated once when the apply dialog opens and reused for every retry of
  // that same attempt; a new preview (new revision) produces a new key.
  const [applyIdempotencyKey, setApplyIdempotencyKey] = useState<string | null>(null);

  const [reversalReason, setReversalReason] = useState("");
  const [reversalPreviewLoading, setReversalPreviewLoading] = useState(false);
  const [reversalPreviewDto, setReversalPreviewDto] = useState<AccountTransferReversalPreviewDto | null>(null);
  const [reversalModalOpen, setReversalModalOpen] = useState(false);
  const [reversalApplyLoading, setReversalApplyLoading] = useState(false);
  const [reversedResult, setReversedResult] = useState<AccountTransferReversalApplyResultDto | null>(null);
  const [reversalIdempotencyKey, setReversalIdempotencyKey] = useState<string | null>(null);

  const [sourceSearchQuery, setSourceSearchQuery] = useState("");
  const [destinationSearchQuery, setDestinationSearchQuery] = useState("");
  const [sourceSearchResults, setSourceSearchResults] = useState<readonly AdminAccountRecord[]>([]);
  const [destinationSearchResults, setDestinationSearchResults] = useState<readonly AdminAccountRecord[]>([]);
  const [sourceSearching, setSourceSearching] = useState(false);
  const [destinationSearching, setDestinationSearching] = useState(false);

  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  // True only while errorNotice reflects a retryable failure (a stale preview,
  // or a preview idempotency conflict from an edited reason): drives the
  // "Preview again" affordance without relying on matching message text.
  const [previewErrorRetryable, setPreviewErrorRetryable] = useState(false);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [refreshFailureNotice, setRefreshFailureNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Derived during render rather than in an effect: when the URL param
  // genuinely changed since the last render (back/forward navigation, a
  // bookmark load), adopt it. lastSyncedSource/Destination record what this
  // component has already reacted to, so a change made by this component's
  // own event handlers (which also update that snapshot) is never re-applied
  // to itself, and the comparison never fires twice for the same URL value.
  // This tracks only source and destination, not the transfer id, because
  // today's history entries are all router.replace (no distinct back-stack
  // entry per pair): if a future change makes distinct pairs separate history
  // entries via router.push, previewDto must also be cleared here whenever
  // either id changes underneath it, the same way handleClearSource and
  // handleClearDestination already clear it for an in-app pair change.
  if (parsedParams.source !== lastSyncedSource) {
    setLastSyncedSource(parsedParams.source);
    if (parsedParams.source && parsedParams.source !== sourceId) {
      setSourceId(parsedParams.source);
    }
  }
  if (parsedParams.destination !== lastSyncedDestination) {
    setLastSyncedDestination(parsedParams.destination);
    if (parsedParams.destination && parsedParams.destination !== destinationId) {
      setDestinationId(parsedParams.destination);
    }
  }

  const updateUrl = useCallback(
    (nextSource?: string | null, nextDestination?: string | null, nextTransfer?: string | null) => {
      const url = transferTabHref(basePath, {
        source: nextSource !== undefined ? nextSource : sourceId,
        destination: nextDestination !== undefined ? nextDestination : destinationId,
        transfer: nextTransfer !== undefined ? nextTransfer : (previewDto?.transferId ?? appliedResult?.transferId ?? null),
      });
      router.replace(url);
    },
    [basePath, router, sourceId, destinationId, previewDto?.transferId, appliedResult?.transferId],
  );

  const handleFetchError = useCallback((error: unknown): boolean => {
    const errorObj = error as { status?: number; code?: string; message?: string } | undefined;
    if (
      errorObj?.status === 404 ||
      errorObj?.code === "not_found" ||
      (typeof errorObj?.message === "string" && errorObj.message.includes("Not found"))
    ) {
      setIsUnavailable(true);
      return true;
    }
    return false;
  }, []);

  const probeAvailability = useCallback(async () => {
    if (preview) return;
    // Sends a deliberately invalid body: this only learns the flag from a 404,
    // so it relies on the server checking the feature flag before validating the body.
    try {
      await partnerFetch<unknown>(
        "/api/partner/admin/accounts/transfer/preview",
        {
          method: "POST",
          body: JSON.stringify({ sourceUserId: "probe", destinationUserId: "probe", reason: "probe" }),
        },
        { fallbackMessage: "Transfer service unavailable." },
      );
    } catch (err: unknown) {
      if (handleFetchError(err)) return;
    }
  }, [handleFetchError, preview]);

  // The setTimeout wrapper is required, not decorative: a direct
  // `void probeAvailability()` here is rejected by react-hooks/set-state-in-effect
  // (probeAvailability can call setIsUnavailable via handleFetchError), confirmed
  // by trying it directly against this project's lint config.
  useEffect(() => {
    const timer = window.setTimeout(() => void probeAvailability(), 0);
    return () => window.clearTimeout(timer);
  }, [probeAvailability]);

  const loadAccountDetail = useCallback(async (accountId: string): Promise<AdminAccountRecord | null> => {
    try {
      return await partnerFetch<AdminAccountRecord>(
        adminAccountDetailPath(accountId),
        {},
        { fallbackMessage: "Account could not be loaded." },
      );
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (sourceId && !sourceAccount) {
      const requestId = ++sourceDetailRequestIdRef.current;
      void loadAccountDetail(sourceId).then((acc) => {
        if (isStaleTransferResponse(requestId, sourceDetailRequestIdRef.current)) return;
        if (acc) setSourceAccount(acc);
      });
    }
  }, [sourceId, sourceAccount, loadAccountDetail]);

  useEffect(() => {
    if (destinationId && !destinationAccount) {
      const requestId = ++destinationDetailRequestIdRef.current;
      void loadAccountDetail(destinationId).then((acc) => {
        if (isStaleTransferResponse(requestId, destinationDetailRequestIdRef.current)) return;
        if (acc) setDestinationAccount(acc);
      });
    }
  }, [destinationId, destinationAccount, loadAccountDetail]);

  const handleSearchSource = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!sourceSearchQuery.trim()) return;
    setSourceSearching(true);
    try {
      const payload = adminAccountSearchPayload(sourceSearchQuery);
      const res = await partnerFetch<AdminAccountDirectoryResponse>(
        "/api/partner/admin/accounts/search",
        { method: "POST", body: JSON.stringify(payload) },
        { fallbackMessage: "Search failed." },
      );
      setSourceSearchResults(res.accounts);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : "Source account search failed.");
    } finally {
      setSourceSearching(false);
    }
  };

  const handleSearchDestination = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!destinationSearchQuery.trim()) return;
    setDestinationSearching(true);
    try {
      const payload = adminAccountSearchPayload(destinationSearchQuery);
      const res = await partnerFetch<AdminAccountDirectoryResponse>(
        "/api/partner/admin/accounts/search",
        { method: "POST", body: JSON.stringify(payload) },
        { fallbackMessage: "Search failed." },
      );
      setDestinationSearchResults(res.accounts);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : "Destination account search failed.");
    } finally {
      setDestinationSearching(false);
    }
  };

  const handleSelectSource = (account: AdminAccountRecord) => {
    previewRequestIdRef.current += 1;
    reversalPreviewRequestIdRef.current += 1;
    sourceDetailRequestIdRef.current += 1;
    setSourceId(account.id);
    setSourceAccount(account);
    setSourceSearchResults([]);
    setPreviewDto(null);
    setAppliedResult(null);
    setErrorNotice(null);
    setPreviewErrorRetryable(false);
    updateUrl(account.id, destinationId, null);
  };

  const handleSelectDestination = (account: AdminAccountRecord) => {
    previewRequestIdRef.current += 1;
    reversalPreviewRequestIdRef.current += 1;
    destinationDetailRequestIdRef.current += 1;
    setDestinationId(account.id);
    setDestinationAccount(account);
    setDestinationSearchResults([]);
    setPreviewDto(null);
    setAppliedResult(null);
    setErrorNotice(null);
    setPreviewErrorRetryable(false);
    updateUrl(sourceId, account.id, null);
  };

  const handleClearSource = () => {
    previewRequestIdRef.current += 1;
    reversalPreviewRequestIdRef.current += 1;
    sourceDetailRequestIdRef.current += 1;
    setSourceId("");
    setSourceAccount(null);
    setPreviewDto(null);
    setAppliedResult(null);
    updateUrl("", destinationId, null);
  };

  const handleClearDestination = () => {
    previewRequestIdRef.current += 1;
    reversalPreviewRequestIdRef.current += 1;
    destinationDetailRequestIdRef.current += 1;
    setDestinationId("");
    setDestinationAccount(null);
    setPreviewDto(null);
    setAppliedResult(null);
    updateUrl(sourceId, "", null);
  };

  const handleRequestPreview = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    setErrorNotice(null);
    setPreviewErrorRetryable(false);
    setSuccessNotice(null);
    setRefreshFailureNotice(null);

    let payload: { sourceUserId: string; destinationUserId: string; reason: string };
    try {
      payload = transferPreviewPayload(sourceId, destinationId, transferReason);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : "Invalid transfer inputs.");
      return;
    }

    setPreviewLoading(true);
    const requestId = ++previewRequestIdRef.current;
    try {
      const idKey = generateIdempotencyKey("preview", `${sourceId}:${destinationId}`, stableStringHash(payload.reason));
      const res = await partnerFetch<AccountTransferPreviewDto>(
        "/api/partner/admin/accounts/transfer/preview",
        {
          method: "POST",
          headers: { "Idempotency-Key": idKey },
          body: JSON.stringify(payload),
        },
        { fallbackMessage: "Account transfer preview could not be created." },
      );
      if (isStaleTransferResponse(requestId, previewRequestIdRef.current)) return;
      setPreviewDto(res);
      updateUrl(sourceId, destinationId, res.transferId);
    } catch (err: unknown) {
      if (isStaleTransferResponse(requestId, previewRequestIdRef.current)) return;
      if (handleFetchError(err)) return;
      const errorObj = err as { status?: number; code?: string; message?: string } | undefined;
      if (errorObj?.code === "idempotency_conflict") {
        setErrorNotice("The reason changed since the last preview attempt for this pair. Please try the preview again.");
        setPreviewErrorRetryable(true);
      } else {
        setErrorNotice(err instanceof Error ? err.message : "The transfer preview failed.");
      }
    } finally {
      // Always clears, even for a stale response: only one preview request
      // can be in flight at a time (the button disables while loading), so
      // this is the sole request that will ever resolve to flip it back.
      setPreviewLoading(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!previewDto) return;
    setErrorNotice(null);
    setPreviewErrorRetryable(false);
    setSuccessNotice(null);
    setRefreshFailureNotice(null);

    let payload: { transferId: string; transferRevision: number };
    try {
      payload = transferApplyPayload(previewDto.transferId, previewDto.transferRevision);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : "Invalid apply parameters.");
      return;
    }

    setApplyLoading(true);
    // Reuse the key generated when this dialog opened, so a retry of this
    // same attempt replays instead of the server seeing a second request.
    const idKey = applyIdempotencyKey ?? generateIdempotencyKey("apply", previewDto.transferId, previewDto.transferRevision);

    try {
      const result = await mutateTransferAndRefresh({
        action: async () => {
          return await partnerFetch<AccountTransferApplyResultDto>(
            "/api/partner/admin/accounts/transfer/apply",
            {
              method: "POST",
              headers: { "Idempotency-Key": idKey },
              body: JSON.stringify(payload),
            },
            { fallbackMessage: "The account transfer could not be applied." },
          );
        },
        refresh: async () => {
          if (destinationId) {
            const updated = await loadAccountDetail(destinationId);
            if (updated) setDestinationAccount(updated);
          }
        },
      });

      setApplyModalOpen(false);
      setAppliedResult(result.result);
      setSuccessNotice("Transfer applied successfully. Source account is frozen and historical references are preserved.");

      if (result.kind === "saved_refresh_failed") {
        setRefreshFailureNotice("Transfer was applied on the server, but refreshing the latest account records failed. You can retry refresh.");
      }
    } catch (err: unknown) {
      setApplyModalOpen(false);
      if (handleFetchError(err)) return;

      const errorObj = err as { status?: number; code?: string; message?: string } | undefined;
      const code = errorObj?.code;
      if (code === "stale_transfer" || code === "idempotency_conflict") {
        setErrorNotice(code === "idempotency_conflict"
          ? "The reason changed since the last preview attempt for this pair. Please try the preview again."
          : "The transfer preview is stale because account records changed. Please generate a new preview.");
        setPreviewErrorRetryable(true);
      } else if (code === "transfer_blocked") {
        setErrorNotice("The transfer cannot proceed because an account is in an ineligible or locked state. Please generate a new preview.");
      } else if (code === "actor_source_forbidden") {
        setErrorNotice("You cannot transfer your own account. Another administrator must perform this transfer.");
      } else if (code === "actor_destination_forbidden") {
        setErrorNotice("You cannot receive a transfer into your own account. Another administrator must perform this transfer.");
      } else {
        setErrorNotice(err instanceof Error ? err.message : "The account transfer failed to apply.");
      }
    } finally {
      setApplyLoading(false);
    }
  };

  const handleRequestReversalPreview = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!appliedResult) return;
    setErrorNotice(null);
    setPreviewErrorRetryable(false);
    setSuccessNotice(null);
    setRefreshFailureNotice(null);

    let payload: { transferId: string; reason: string };
    try {
      payload = transferReversalPreviewPayload(appliedResult.transferId, reversalReason);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : "Invalid reversal inputs.");
      return;
    }

    setReversalPreviewLoading(true);
    const requestId = ++reversalPreviewRequestIdRef.current;
    try {
      // Reversal preview is read-only and non-idempotent by server contract:
      // previewAccountTransferReversal and its route never read Idempotency-Key
      // and can never return idempotency_conflict, so no key is sent here.
      const res = await partnerFetch<AccountTransferReversalPreviewDto>(
        "/api/partner/admin/accounts/transfer/reversal/preview",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
        { fallbackMessage: "Reversal preview could not be created." },
      );
      if (isStaleTransferResponse(requestId, reversalPreviewRequestIdRef.current)) return;
      setReversalPreviewDto(res);
    } catch (err: unknown) {
      if (isStaleTransferResponse(requestId, reversalPreviewRequestIdRef.current)) return;
      if (handleFetchError(err)) return;
      setErrorNotice(err instanceof Error ? err.message : "Reversal preview failed.");
    } finally {
      // Always clears, even for a stale response: only one reversal preview
      // request can be in flight at a time (the button disables while
      // loading), so this is the sole request that will ever resolve to flip it back.
      setReversalPreviewLoading(false);
    }
  };

  const handleConfirmReversalApply = async () => {
    if (!appliedResult || !previewDto || !reversalPreviewDto) return;
    setErrorNotice(null);
    setPreviewErrorRetryable(false);
    setSuccessNotice(null);
    setRefreshFailureNotice(null);

    let payload: { transferId: string; transferRevision: number; reversalRevision: number; reason: string };
    try {
      payload = transferReversalApplyPayload(
        appliedResult.transferId,
        previewDto.transferRevision,
        reversalPreviewDto.reversalRevision,
        reversalReason,
      );
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : "Invalid reversal apply inputs.");
      return;
    }

    setReversalApplyLoading(true);
    // Reuse the key generated when this dialog opened, so a retry of this
    // same attempt replays instead of the server seeing a second request.
    const idKey = reversalIdempotencyKey ?? generateIdempotencyKey("reverse", appliedResult.transferId, reversalPreviewDto.reversalRevision);

    try {
      const result = await mutateTransferAndRefresh({
        action: async () => {
          return await partnerFetch<AccountTransferReversalApplyResultDto>(
            "/api/partner/admin/accounts/transfer/reversal/apply",
            {
              method: "POST",
              headers: { "Idempotency-Key": idKey },
              body: JSON.stringify(payload),
            },
            { fallbackMessage: "The transfer reversal could not be applied." },
          );
        },
        refresh: async () => {
          if (destinationId) {
            const updated = await loadAccountDetail(destinationId);
            if (updated) setDestinationAccount(updated);
          }
        },
      });

      setReversalModalOpen(false);
      setReversedResult(result.result);
      setSuccessNotice("Transfer reversed successfully. Moved records have been restored to the source account.");

      if (result.kind === "saved_refresh_failed") {
        setRefreshFailureNotice("Reversal was applied on the server, but refreshing account records failed. You can retry refresh.");
      }
    } catch (err: unknown) {
      setReversalModalOpen(false);
      if (handleFetchError(err)) return;

      const errorObj = err as { status?: number; code?: string; message?: string } | undefined;
      const code = errorObj?.code;
      if (code === "stale_reversal") {
        setErrorNotice("The reversal preview is stale. Account records changed since preview. Please generate a new reversal preview.");
      } else if (code === "reversal_role_prerequisite_missing") {
        setErrorNotice("The supervising overseer appointment required to restore this role is no longer active.");
      } else {
        setErrorNotice(err instanceof Error ? err.message : "The transfer reversal failed to apply.");
      }
    } finally {
      setReversalApplyLoading(false);
    }
  };

  const handleRetryRefresh = async () => {
    if (refreshing || !destinationId) return;
    setRefreshing(true);
    try {
      const updated = await loadAccountDetail(destinationId);
      if (updated) setDestinationAccount(updated);
      setRefreshFailureNotice(null);
      setSuccessNotice("Account records refreshed successfully.");
    } catch {
      setRefreshFailureNotice("Refreshing account records failed again. Please try again.");
    } finally {
      setRefreshing(false);
    }
  };

  if (isUnavailable) {
    return (
      <section className="admin-card mx-auto max-w-3xl" aria-labelledby="transfer-unavailable-title">
        <div className="flex items-start gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#eeece5] text-[#606861]">
            <ShieldAlert className="size-5" aria-hidden="true" />
          </span>
          <div>
            <p className="admin-eyebrow">Account transfer</p>
            <h2 id="transfer-unavailable-title" className="mt-2 text-2xl font-bold tracking-[-0.03em] text-[#293240]">
              Account transfer unavailable
            </h2>
            <p className="mt-3 text-base leading-7 text-[#586574]">
              Account transfer is currently disabled. Server transfer operations are not enabled in this environment.
            </p>
            <p className="mt-4 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-4 text-sm leading-6 text-[#606861]">
              The server feature flag for duplicate account transfer is turned off. All transfer and reversal routes return 404 while this flag is disabled.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const previewVm = previewDto ? mapTransferPreviewViewModel(previewDto) : null;
  const reversalVm = reversalPreviewDto ? mapTransferReversalPreviewViewModel(reversalPreviewDto) : null;

  return (
    <div className="space-y-6">
      <header>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold tracking-[-0.03em] text-[#293240]">Account transfer</h2>
            <p className="mt-1 text-sm text-[#5d6671]">
              Safely move or merge records from a duplicate source account into a destination account.
            </p>
          </div>
        </div>
      </header>

      {errorNotice && (
        <Feedback kind="error" onDismiss={() => setErrorNotice(null)}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{errorNotice}</span>
            {previewErrorRetryable && (
              <button
                type="button"
                onClick={() => void handleRequestPreview()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-current px-3 text-xs font-bold"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>Preview again</span>
              </button>
            )}
          </div>
        </Feedback>
      )}

      {successNotice && (
        <Feedback kind="success" onDismiss={() => setSuccessNotice(null)}>
          <span>{successNotice}</span>
        </Feedback>
      )}

      {refreshFailureNotice && (
        <Feedback kind="error" onDismiss={() => setRefreshFailureNotice(null)}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{refreshFailureNotice}</span>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRetryRefresh()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-current px-3 text-xs font-bold disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{refreshing ? "Refreshing..." : "Retry refresh"}</span>
            </button>
          </div>
        </Feedback>
      )}

      {/* Account Selection Area */}
      <section aria-labelledby="account-selection-heading" className="rounded-2xl border border-[#dedfdc] bg-white p-5">
        <h3 id="account-selection-heading" className="text-base font-bold text-[#2c3440]">
          Select accounts
        </h3>
        <p className="mt-1 text-sm text-[#5d6671]">
          Choose the source account to transfer from and the destination account to receive the records.
        </p>

        <div className="mt-5 grid gap-5 md:grid-cols-2">
          {/* Source Account Column */}
          <div className="min-w-0 rounded-xl border border-[#e4e5e2] bg-[#fafaf8] p-4">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 flex-1 text-xs font-bold uppercase tracking-wider text-[#a84f35]">Source account (frozen on apply)</span>
              {sourceAccount && (
                <button
                  type="button"
                  onClick={handleClearSource}
                  className="rounded-lg p-1 text-xs font-semibold text-[#5d6671] hover:text-rose-700"
                  aria-label="Clear source account"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>

            {sourceAccount ? (
              <div className="mt-3 min-w-0 space-y-1">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h4 className="min-w-0 break-words text-base font-bold text-[#2c3440]">{sourceAccount.displayName}</h4>
                  <StatusBadge status={sourceAccount.effectiveState} />
                </div>
                {sourceAccount.memberTitle && (
                  <p className="text-xs font-medium text-[#5d6671] capitalize">{sourceAccount.memberTitle}</p>
                )}
                <p className="break-words text-xs text-[#5d6671]">{sourceAccount.emailMasked ?? "No email on record"}</p>
                <p className="break-all font-mono text-[11px] text-[#5d6671]">ID: {sourceAccount.id}</p>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <form onSubmit={handleSearchSource} className="flex gap-2">
                  <label htmlFor="source-search-input" className="sr-only">
                    Search source account
                  </label>
                  <input
                    id="source-search-input"
                    type="search"
                    value={sourceSearchQuery}
                    onChange={(e) => setSourceSearchQuery(e.target.value)}
                    placeholder="Search by name or email"
                    className={fieldClass}
                  />
                  <button
                    type="submit"
                    disabled={sourceSearching || !sourceSearchQuery.trim()}
                    className={buttonSecondary}
                  >
                    {sourceSearching ? <LoaderCircle className="size-4 animate-spin" /> : <Search className="size-4" />}
                    <span>Search</span>
                  </button>
                </form>

                {sourceSearchResults.length > 0 && (
                  <ul className="max-h-48 space-y-2 overflow-y-auto rounded-xl border border-[#dedfdc] bg-white p-2" aria-label="Source account search results">
                    {sourceSearchResults.map((acc) => (
                      <li key={acc.id} className="flex items-center justify-between gap-2 rounded-lg p-2 hover:bg-[#f8f6f2]">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[#2c3440]">{acc.displayName}</p>
                          <p className="truncate text-xs text-[#5d6671]">{acc.emailMasked ?? acc.id}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectSource(acc)}
                          className={`${buttonSecondary} min-h-8 px-2.5 py-1 text-xs`}
                        >
                          Select source
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Destination Account Column */}
          <div className="min-w-0 rounded-xl border border-[#e4e5e2] bg-[#fafaf8] p-4">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 flex-1 text-xs font-bold uppercase tracking-wider text-[#27665d]">Destination account (wins on collision)</span>
              {destinationAccount && (
                <button
                  type="button"
                  onClick={handleClearDestination}
                  className="rounded-lg p-1 text-xs font-semibold text-[#5d6671] hover:text-rose-700"
                  aria-label="Clear destination account"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>

            {destinationAccount ? (
              <div className="mt-3 min-w-0 space-y-1">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h4 className="min-w-0 break-words text-base font-bold text-[#2c3440]">{destinationAccount.displayName}</h4>
                  <StatusBadge status={destinationAccount.effectiveState} />
                </div>
                {destinationAccount.memberTitle && (
                  <p className="text-xs font-medium text-[#5d6671] capitalize">{destinationAccount.memberTitle}</p>
                )}
                <p className="break-words text-xs text-[#5d6671]">{destinationAccount.emailMasked ?? "No email on record"}</p>
                <p className="break-all font-mono text-[11px] text-[#5d6671]">ID: {destinationAccount.id}</p>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <form onSubmit={handleSearchDestination} className="flex gap-2">
                  <label htmlFor="destination-search-input" className="sr-only">
                    Search destination account
                  </label>
                  <input
                    id="destination-search-input"
                    type="search"
                    value={destinationSearchQuery}
                    onChange={(e) => setDestinationSearchQuery(e.target.value)}
                    placeholder="Search by name or email"
                    className={fieldClass}
                  />
                  <button
                    type="submit"
                    disabled={destinationSearching || !destinationSearchQuery.trim()}
                    className={buttonSecondary}
                  >
                    {destinationSearching ? <LoaderCircle className="size-4 animate-spin" /> : <Search className="size-4" />}
                    <span>Search</span>
                  </button>
                </form>

                {destinationSearchResults.length > 0 && (
                  <ul className="max-h-48 space-y-2 overflow-y-auto rounded-xl border border-[#dedfdc] bg-white p-2" aria-label="Destination account search results">
                    {destinationSearchResults.map((acc) => (
                      <li key={acc.id} className="flex items-center justify-between gap-2 rounded-lg p-2 hover:bg-[#f8f6f2]">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[#2c3440]">{acc.displayName}</p>
                          <p className="truncate text-xs text-[#5d6671]">{acc.emailMasked ?? acc.id}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectDestination(acc)}
                          className={`${buttonSecondary} min-h-8 px-2.5 py-1 text-xs`}
                        >
                          Select destination
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>

        {sourceId && destinationId && sourceId === destinationId && (
          <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-900">
            Source and destination accounts must be different. Please select distinct accounts.
          </p>
        )}

        {/* Reason Field */}
        <div className="mt-5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="transfer-reason-field" className="text-sm font-bold text-[#2c3440]">
              Operational reason (required)
            </label>
            <span className="text-xs text-[#5d6671]">{transferReason.trim().length} / 500</span>
          </div>
          <textarea
            id="transfer-reason-field"
            value={transferReason}
            onChange={(e) => setTransferReason(e.target.value)}
            rows={3}
            minLength={2}
            maxLength={500}
            placeholder="Explain why these duplicate accounts are being merged (2 to 500 characters)..."
            className={`${fieldClass} mt-1.5 resize-y`}
            required
          />
          <p className="mt-1 text-xs text-[#5d6671]">
            Recorded in immutable audit events and the transfer journal.
          </p>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            disabled={
              previewLoading ||
              !sourceId ||
              !destinationId ||
              sourceId === destinationId ||
              transferReason.trim().length < 2
            }
            onClick={() => void handleRequestPreview()}
            className={buttonPrimary}
          >
            {previewLoading ? (
              <>
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                <span>Computing preview...</span>
              </>
            ) : (
              <>
                <ArrowLeftRight className="size-4" aria-hidden="true" />
                <span>Request transfer preview</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Preview Section */}
      {previewVm && (
        <section aria-labelledby="preview-heading" className="rounded-2xl border border-[#dedfdc] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dedfdc] pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h3 id="preview-heading" className="text-lg font-bold text-[#2c3440]">
                  Transfer contract preview
                </h3>
                <span
                  className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-bold capitalize ${
                    previewVm.state === "previewed"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-rose-200 bg-rose-50 text-rose-800"
                  }`}
                >
                  {previewVm.state}
                </span>
              </div>
              <p className="mt-1 font-mono text-xs text-[#5d6671]">
                ID: {previewVm.transferId} | Revision: {previewVm.transferRevision}
              </p>
            </div>

            {previewVm.canApply && !appliedResult && (
              <button
                type="button"
                onClick={() => {
                  if (previewDto) {
                    setApplyIdempotencyKey(generateIdempotencyKey("apply", previewDto.transferId, previewDto.transferRevision));
                  }
                  setApplyModalOpen(true);
                }}
                className={buttonPrimary}
              >
                <Check className="size-4" aria-hidden="true" />
                <span>Apply transfer</span>
              </button>
            )}
          </div>

          {/* Blockers Display */}
          {previewVm.blockersWithExplanation.length > 0 && (
            <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-950" role="alert">
              <div className="flex items-center gap-2">
                <AlertTriangle className="size-5 text-rose-700" aria-hidden="true" />
                <h4 className="text-sm font-bold">
                  Transfer is blocked ({previewVm.blockersWithExplanation.length} blocker
                  {previewVm.blockersWithExplanation.length === 1 ? "" : "s"})
                </h4>
              </div>
              <p className="mt-1 text-xs text-rose-800">
                This transfer cannot be applied because the following conditions prevent safe automatic execution. Apply control is disabled.
              </p>
              <ul className="mt-3 space-y-2 text-xs">
                {previewVm.blockersWithExplanation.map(({ code, explanation }) => (
                  <li key={code} className="flex flex-col gap-0.5 rounded-lg bg-white/70 p-2.5">
                    <span className="font-mono font-bold text-rose-900">{code}</span>
                    <span className="text-[#3c424a]">{explanation}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Transfer Summary Metrics */}
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#e4e5e2] bg-[#fafaf8] p-3">
              <p className="text-xs font-semibold text-[#5d6671]">Total items</p>
              <p className="mt-1 text-lg font-bold text-[#2c3440]">{previewVm.itemCount} items</p>
            </div>
            <div className="rounded-xl border border-[#e4e5e2] bg-[#fafaf8] p-3">
              <p className="text-xs font-semibold text-[#5d6671]">Collisions</p>
              <p className="mt-1 text-lg font-bold text-[#2c3440]">{previewVm.collisionCount}</p>
            </div>
            <div className="rounded-xl border border-[#e4e5e2] bg-[#fafaf8] p-3">
              <p className="text-xs font-semibold text-[#5d6671]">Apply status</p>
              <p className="mt-1 text-sm font-bold text-[#2c3440]">
                {previewVm.canApply ? "Ready to apply" : "Blocked"}
              </p>
            </div>
            <div className="rounded-xl border border-[#e4e5e2] bg-[#fafaf8] p-3">
              <p className="text-xs font-semibold text-[#5d6671]">Inventory digest</p>
              <p className="mt-1 truncate font-mono text-xs text-[#2c3440]" title={previewVm.inventoryDigest}>
                {previewVm.inventoryDigest.slice(0, 12)}...
              </p>
            </div>
          </div>

          {/* Preserved References and Cleanup Notice */}
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[#dedfdc] bg-[#fafaf8] p-3.5 text-xs leading-5 text-[#5d6671]">
              <p className="font-bold text-[#2c3440]">Preserved historical references</p>
              <p className="mt-1">
                Historical records including created_by, updated_by, reviewed_by, audit events, and prior reservation decisions remain linked to the source account and are never rewritten.
              </p>
            </div>
            <div className="rounded-xl border border-[#dedfdc] bg-[#fafaf8] p-3.5 text-xs leading-5 text-[#5d6671]">
              <p className="font-bold text-[#2c3440]">Source account cleanup upon apply</p>
              <p className="mt-1">
                All source sessions, authentication tokens, passkeys, and invitations are revoked immediately. The source profile is deactivated and tombstoned with an informational redirect.
              </p>
            </div>
          </div>

          {/* Items Table */}
          <div className="mt-5">
            <h4 className="text-sm font-bold text-[#2c3440]">
              Contract items ({previewVm.items.length})
            </h4>
            <div
              className="mt-2 max-h-96 overflow-x-auto overflow-y-auto rounded-xl border border-[#dedfdc]"
              tabIndex={0}
              role="region"
              aria-label="Contract items, scrollable"
            >
              <table className="w-full text-left text-xs text-[#2c3440]">
                <thead className="sticky top-0 border-b border-[#dedfdc] bg-[#f4f1eb] text-[11px] font-bold uppercase tracking-wider text-[#606861]">
                  <tr>
                    <th scope="col" className="px-3 py-2.5">#</th>
                    <th scope="col" className="px-3 py-2.5">Kind</th>
                    <th scope="col" className="px-3 py-2.5">Resource ID</th>
                    <th scope="col" className="px-3 py-2.5">Action</th>
                    <th scope="col" className="px-3 py-2.5">Collision policy</th>
                    <th scope="col" className="px-3 py-2.5">History policy</th>
                    <th scope="col" className="px-3 py-2.5">Digests (before / after)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#dedfdc] bg-white">
                  {previewVm.items.map((item) => (
                    <tr key={item.itemKey} className="hover:bg-[#fbfbfa]">
                      <td className="px-3 py-2 font-mono text-[11px] text-[#5d6671]">{item.ordinal}</td>
                      <td className="px-3 py-2 font-medium capitalize">{item.resourceKind.replaceAll("_", " ")}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-[#5d6671]" title={item.resourceId}>
                        {item.resourceId.slice(0, 10)}...
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-bold ${
                            item.action === "move"
                              ? "bg-emerald-50 text-emerald-800"
                              : item.action === "merge"
                                ? "bg-purple-50 text-purple-800"
                                : item.action === "end"
                                  ? "bg-amber-50 text-amber-800"
                                  : item.action === "manual_review"
                                    ? "bg-rose-50 text-rose-800"
                                    : "bg-sky-50 text-sky-800"
                          }`}
                        >
                          {mapTransferItemActionLabel(item.action)}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[#5d6671]">{mapTransferPolicyLabel(item.collisionPolicy)}</td>
                      <td className="px-3 py-2 text-[#5d6671]">{mapTransferPolicyLabel(item.historyPolicy)}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-[#5d6671]">
                        {item.beforeDigest ? item.beforeDigest.slice(0, 8) : "none"} &rarr; {item.afterDigest ? item.afterDigest.slice(0, 8) : "none"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Applied Transfer Summary */}
      {appliedResult && (
        <section aria-labelledby="applied-heading" className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-xl bg-emerald-100 text-emerald-800">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </span>
              <div>
                <h3 id="applied-heading" className="text-lg font-bold text-emerald-950">
                  Transfer applied successfully
                </h3>
                <p className="font-mono text-xs text-emerald-800">Transfer ID: {appliedResult.transferId}</p>
              </div>
            </div>
            <span className="inline-flex rounded-full border border-emerald-300 bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-900">
              Applied
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-white p-3 shadow-xs">
              <p className="text-xs font-semibold text-[#5d6671]">Post-apply digest</p>
              <p className="mt-1 truncate font-mono text-xs font-bold text-[#2c3440]" title={appliedResult.postDigest}>
                {appliedResult.postDigest.slice(0, 12)}...
              </p>
            </div>
            <div className="rounded-xl bg-white p-3 shadow-xs">
              <p className="text-xs font-semibold text-[#5d6671]">Source frozen</p>
              <p className="mt-1 text-sm font-bold text-emerald-900">
                {appliedResult.sourceFrozen ? "Yes (deactivated and frozen)" : "No"}
              </p>
            </div>
            <div className="rounded-xl bg-white p-3 shadow-xs">
              <p className="text-xs font-semibold text-[#5d6671]">Credential recovery</p>
              <p className="mt-1 text-sm font-bold text-[#2c3440]">
                {appliedResult.credentialRecoveryRequired ? "Required if unconfigured" : "Complete"}
              </p>
            </div>
          </div>

          {/* Reversal Section */}
          <div className="mt-6 rounded-xl border border-[#dedfdc] bg-white p-4">
            <div className="flex items-center gap-2">
              <History className="size-4 text-[#a84f35]" aria-hidden="true" />
              <h4 className="text-sm font-bold text-[#2c3440]">Transfer reversal</h4>
            </div>
            <p className="mt-1 text-xs text-[#5d6671]">
              Reversal restores journalled items to the source account only if neither account nor records have changed since apply.
            </p>

            <div className="mt-3">
              <label htmlFor="reversal-reason-field" className="text-xs font-bold text-[#2c3440]">
                Reversal reason (required)
              </label>
              <textarea
                id="reversal-reason-field"
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                rows={2}
                minLength={2}
                maxLength={500}
                placeholder="Explain the reason for reversing this transfer..."
                className={`${fieldClass} mt-1 text-xs`}
              />
            </div>

            <div className="mt-3 flex justify-end">
              <button
                type="button"
                disabled={reversalPreviewLoading || reversalReason.trim().length < 2}
                onClick={() => void handleRequestReversalPreview()}
                className={buttonSecondary}
              >
                {reversalPreviewLoading ? (
                  <>
                    <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                    <span>Checking reversal...</span>
                  </>
                ) : (
                  <>
                    <History className="size-3.5" aria-hidden="true" />
                    <span>Preview reversal</span>
                  </>
                )}
              </button>
            </div>

            {/* Reversal Preview Results */}
            {reversalVm && (
              <div className="mt-4 border-t border-[#dedfdc] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#2c3440]">
                    Reversal revision: {reversalVm.reversalRevision}
                  </span>
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                      reversalVm.canReverse
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-rose-200 bg-rose-50 text-rose-800"
                    }`}
                  >
                    {reversalVm.canReverse ? "Ready to reverse" : "Blocked"}
                  </span>
                </div>

                {reversalVm.blockersWithExplanation.length > 0 && (
                  <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-950">
                    <p className="text-xs font-bold">Reversal blocked by drift or quorum prerequisites</p>
                    <ul className="mt-2 space-y-1.5 text-xs">
                      {reversalVm.blockersWithExplanation.map(({ code, explanation }) => (
                        <li key={code} className="flex flex-col rounded bg-white/70 p-2">
                          <span className="font-mono font-bold text-rose-900">{code}</span>
                          <span className="text-[#3c424a]">{explanation}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {reversalVm.canReverse && !reversedResult && (
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        if (appliedResult && reversalPreviewDto) {
                          setReversalIdempotencyKey(generateIdempotencyKey("reverse", appliedResult.transferId, reversalPreviewDto.reversalRevision));
                        }
                        setReversalModalOpen(true);
                      }}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#803e2d] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#683022]"
                    >
                      <History className="size-4" aria-hidden="true" />
                      <span>Apply reversal</span>
                    </button>
                  </div>
                )}

                {reversedResult && (
                  <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-900">
                    Transfer reversal was applied successfully. Source account is active and records are restored.
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Apply Confirmation Dialog */}
      <Modal
        open={applyModalOpen}
        onClose={() => {
          if (!applyLoading) setApplyModalOpen(false);
        }}
        title="Confirm account transfer"
        description="Verify the transfer details before applying. The source account will be deactivated and frozen."
        busy={applyLoading}
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-[#dedfdc] bg-[#fafaf8] p-3 text-xs text-[#5d6671] space-y-1.5">
            <p>
              <strong className="text-[#2c3440]">Source account:</strong> {sourceAccount?.displayName} ({sourceId})
            </p>
            <p>
              <strong className="text-[#2c3440]">Destination account:</strong> {destinationAccount?.displayName} ({destinationId})
            </p>
            <p>
              <strong className="text-[#2c3440]">Transfer ID:</strong> {previewDto?.transferId}
            </p>
            <p>
              <strong className="text-[#2c3440]">Preview revision:</strong> {previewDto?.transferRevision}
            </p>
            <p>
              <strong className="text-[#2c3440]">Item count:</strong> {previewDto?.itemCount} items
            </p>
            <p>
              <strong className="text-[#2c3440]">Reason:</strong> {transferReason}
            </p>
          </div>

          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
            Applying this transfer will deactivate the source account, end conflicting appointments, and move or merge all classified records.
          </p>

          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={applyLoading}
              onClick={() => setApplyModalOpen(false)}
              className={buttonSecondary}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={applyLoading}
              onClick={() => void handleConfirmApply()}
              className={buttonPrimary}
            >
              {applyLoading ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  <span>Applying transfer...</span>
                </>
              ) : (
                <span>Confirm and apply transfer</span>
              )}
            </button>
          </div>
        </div>
      </Modal>

      {/* Reversal Confirmation Dialog */}
      <Modal
        open={reversalModalOpen}
        onClose={() => {
          if (!reversalApplyLoading) setReversalModalOpen(false);
        }}
        title="Confirm transfer reversal"
        description="Verify the reversal details before applying. Journalled records will be restored to the source account."
        busy={reversalApplyLoading}
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-[#dedfdc] bg-[#fafaf8] p-3 text-xs text-[#5d6671] space-y-1.5">
            <p>
              <strong className="text-[#2c3440]">Transfer ID:</strong> {appliedResult?.transferId}
            </p>
            <p>
              <strong className="text-[#2c3440]">Reversal revision:</strong> {reversalPreviewDto?.reversalRevision}
            </p>
            <p>
              <strong className="text-[#2c3440]">Reason:</strong> {reversalReason}
            </p>
          </div>

          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
            Applying this reversal restores moved and merged items back to the source account using the before-values from the transfer journal.
          </p>

          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={reversalApplyLoading}
              onClick={() => setReversalModalOpen(false)}
              className={buttonSecondary}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={reversalApplyLoading}
              onClick={() => void handleConfirmReversalApply()}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#803e2d] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#683022]"
            >
              {reversalApplyLoading ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  <span>Reversing transfer...</span>
                </>
              ) : (
                <span>Confirm and reverse</span>
              )}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
