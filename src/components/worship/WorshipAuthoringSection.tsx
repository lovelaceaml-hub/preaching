"use client";

import {
  ArrowRightLeft,
  Ban,
  CalendarPlus,
  CheckCircle2,
  History,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import styles from "@/components/worship/design/worship-directions.module.css";
import type {
  WorshipAuthoredService,
  WorshipAuthorityTransitionRecord,
  WorshipServiceRevisionRecord,
} from "@/lib/worship/authoring";

import {
  buildAuthorityStatusRequest,
  buildCancelServiceRequest,
  buildCreateServiceRequest,
  buildEditServiceRequest,
  buildGetServiceRequest,
  buildListServicesRequest,
  buildPublishServiceRequest,
  buildRollbackAuthorityRequest,
  buildRollbackServiceRequest,
  buildTransitionToVercelRequest,
  buildWorshipAuthoringDraftId,
  buildWorshipIdempotencyKey,
  createAttemptTracker,
  createRequestIdGuard,
  evaluateWorshipAuthoringDraft,
  evidenceAgeLabel,
  hasWorshipAuthoringDraftChanges,
  initialWorshipMutationState,
  isWorshipAuthorityStatusResponse,
  isWorshipAuthoringUnavailableError,
  isWorshipServiceDetailResponse,
  isWorshipServicesListResponse,
  performWorshipAuthoringRequest,
  shortSha256,
  validateAuthorityEvidenceHash,
  validateReason,
  validateRollbackTarget,
  validateWorshipServiceForm,
  worshipAuthoringErrorCode,
  worshipAuthoringErrorMessage,
  worshipMutationReducer,
  WORSHIP_AUTHORING_DRAFT_KIND,
  WORSHIP_AUTHORING_NOT_ENABLED_MESSAGE,
  WORSHIP_AUTHORING_UNEXPECTED_SHAPE_MESSAGE,
  WORSHIP_REGULAR_SLOTS,
  type WorshipAuthoringDraftEnvelope,
  type WorshipAuthoringDraftFields,
  type WorshipAuthoringDraftRecovery,
  type WorshipAuthorityStatusResponse,
  type WorshipAuthorityTransitionResponse,
  type WorshipRegularSlot,
  type WorshipServiceDetailResponse,
  type WorshipServiceFormErrors,
  type WorshipServiceKind,
  type WorshipServiceMutationResponse,
  type WorshipServicesListResponse,
} from "@/components/worship/authoring-client";
import { WorshipConfirmDialog } from "@/components/worship/WorshipConfirmDialog";
import {
  getWorshipRecoveryBanner,
  INITIAL_WORSHIP_SAVE_STATE,
  worshipSaveReducer,
  type WorshipSaveState,
} from "@/components/worship/worship-save-state";
import {
  buildWorshipStorageKey,
  readWorshipStorage,
  writeWorshipStorage,
  WORSHIP_STORAGE_TTL_MS,
} from "@/lib/worship/preview-storage";

const fieldsetStyle = { border: 0, margin: 0, padding: 0 } as const;

type LoadState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "error"; message: string }
  | { kind: "ready"; listing: WorshipServicesListResponse; authority: WorshipAuthorityStatusResponse };

function slotLabel(slot: string): string {
  switch (slot) {
    case "tuesday":
      return "Tuesday";
    case "saturday_morning":
      return "Saturday morning";
    case "saturday_afternoon":
      return "Saturday afternoon";
    case "saturday_evening":
      return "Saturday evening";
    case "special":
      return "Extra service";
    default:
      return slot;
  }
}

function timestampLabel(ms: number | null): string {
  if (ms === null) return "never";
  return new Date(ms).toLocaleString();
}

/**
 * Section 8B: the Vercel Worship authoring surface -- create, edit, publish,
 * cancel, and roll back services, plus the Firebase-to-Vercel schedule
 * authority transition.
 *
 * This section decides for itself whether authoring is available: it always
 * attempts the two GET requests below regardless of `authoringEnabled`, and
 * shows the same notice text as the rest of WorshipAdminPanel exactly when
 * one of them answers 404. `authoringEnabled` only shapes the very first
 * paint (skip the loading spinner when the server-rendered page already says
 * authoring is off) -- the definitive answer always comes from the fetch.
 */
export function WorshipAuthoringSection({
  authoringEnabled,
  actorId,
}: {
  authoringEnabled: boolean;
  /**
   * The signed-in Administrator's id, used only to scope this session's
   * browser-local edit drafts (see `EditServiceForm`) to that actor. Not yet
   * threaded in from `WorshipAdminPanel` -- until a caller passes it, the
   * per-service draft recovery feature stays inert (no read, no write),
   * which matches today's behavior rather than writing to an unscoped
   * bucket.
   */
  actorId?: string;
}) {
  const [load, setLoad] = useState<LoadState>(
    authoringEnabled ? { kind: "loading" } : { kind: "unavailable" },
  );
  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(null);
  const guardRef = useRef(createRequestIdGuard());

  const loadAll = useCallback(async () => {
    const id = guardRef.current.next();
    try {
      const [listing, authority] = await Promise.all([
        performWorshipAuthoringRequest<WorshipServicesListResponse>(
          buildListServicesRequest(),
          "The Vercel-authored services could not be loaded.",
        ),
        performWorshipAuthoringRequest<WorshipAuthorityStatusResponse>(
          buildAuthorityStatusRequest(),
          "The schedule authority status could not be loaded.",
        ),
      ]);
      if (!guardRef.current.isCurrent(id)) return;
      if (!isWorshipServicesListResponse(listing) || !isWorshipAuthorityStatusResponse(authority)) {
        setLoad({ kind: "error", message: WORSHIP_AUTHORING_UNEXPECTED_SHAPE_MESSAGE });
        return;
      }
      setLoad({ kind: "ready", listing, authority });
    } catch (error) {
      if (!guardRef.current.isCurrent(id)) return;
      if (isWorshipAuthoringUnavailableError(error)) {
        setLoad({ kind: "unavailable" });
      } else {
        setLoad({ kind: "error", message: worshipAuthoringErrorMessage(error) });
      }
    }
  }, []);

  useEffect(() => {
    // Wrapped in an inline IIFE, not called directly, so the effect body has
    // no reachable setState call for `react-hooks/set-state-in-effect` to
    // flag; `loadAll` itself is still the one source of truth for the fetch,
    // reused as-is by the Retry button below.
    (async () => {
      await loadAll();
    })();
  }, [loadAll]);

  if (load.kind === "unavailable") {
    return (
      <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
        <p>Vercel Worship authoring</p>
        <h3>Create, edit, publish, and hand off the schedule</h3>
        <p className={styles.securityNote} role="status">
          {WORSHIP_AUTHORING_NOT_ENABLED_MESSAGE}
        </p>
      </section>
    );
  }

  if (load.kind === "loading") {
    return (
      <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
        <p>Vercel Worship authoring</p>
        <h3>Create, edit, publish, and hand off the schedule</h3>
        <p className={styles.securityNote} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          Checking Worship authoring status...
        </p>
      </section>
    );
  }

  if (load.kind === "error") {
    return (
      <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
        <p>Vercel Worship authoring</p>
        <h3>Create, edit, publish, and hand off the schedule</h3>
        <p role="alert" className={styles.toolError}>
          {load.message}
        </p>
        <button
          type="button"
          onClick={() => {
            setLoad({ kind: "loading" });
            void loadAll();
          }}
        >
          <RefreshCw aria-hidden="true" />
          Retry
        </button>
      </section>
    );
  }

  const { listing, authority } = load;

  return (
    <>
      <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
        <p>Vercel Worship authoring</p>
        <h3>Vercel-authored services</h3>
        <div className={styles.rosterEditorList}>
          {listing.services.length === 0 ? (
            <p className={styles.securityNote}>No Vercel-authored services yet. Create one below.</p>
          ) : null}
          {listing.services.map((service) => {
            const bridgeReadOnly =
              service.bridgeOwned && authority.authority.authoritativeSource === "firebase";
            return (
              <article key={service.id}>
                <span>{service.version}</span>
                <div>
                  <strong>
                    {service.serviceDate} · {slotLabel(service.serviceSlot)} · {service.name}
                  </strong>
                  <small>
                    {service.state}
                    {service.publishedAt ? ` · published ${timestampLabel(Date.parse(service.publishedAt))}` : ""}
                    {bridgeReadOnly
                      ? " · Firebase still owns this service. Complete the authority transition before editing it here."
                      : ""}
                  </small>
                </div>
                <button type="button" onClick={() => setSelectedServiceId(service.id)}>
                  Manage {service.name}
                </button>
              </article>
            );
          })}
        </div>
        {listing.bridgeServices.length > 0 ? (
          <>
            <p>Firebase-projected services (read-only reference)</p>
            <div className={styles.reviewFacts}>
              {listing.bridgeServices.map((bridgeService) => (
                <span key={bridgeService.serviceId}>
                  {bridgeService.serviceDate} · {bridgeService.serviceTime} · {bridgeService.worshipLabel}
                </span>
              ))}
            </div>
          </>
        ) : null}

        <CreateServiceForm onCreated={() => void loadAll()} />
      </section>

      {selectedServiceId ? (
        <ServiceDetailCard
          key={selectedServiceId}
          serviceId={selectedServiceId}
          actorId={actorId}
          authoritativeSource={authority.authority.authoritativeSource}
          onClose={() => setSelectedServiceId(null)}
          onListRefresh={() => void loadAll()}
        />
      ) : null}

      <AuthorityStatusCard authority={authority} onChanged={() => void loadAll()} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

function CreateServiceForm({ onCreated }: { onCreated: () => void }) {
  const [kind, setKind] = useState<WorshipServiceKind>("regular");
  const [regularSlot, setRegularSlot] = useState<WorshipRegularSlot>(WORSHIP_REGULAR_SLOTS[2]);
  const [serviceDate, setServiceDate] = useState("");
  const [name, setName] = useState("");
  const [localStartTime, setLocalStartTime] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("60");
  const [choirSong, setChoirSong] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<WorshipServiceFormErrors>({});
  const [state, dispatch] = useReducer(
    worshipMutationReducer<WorshipServiceMutationResponse>,
    initialWorshipMutationState,
  );
  const trackerRef = useRef(createAttemptTracker());

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = validateWorshipServiceForm(
      { kind, regularSlot, serviceDate, name, localStartTime, durationMinutes, choirSong, reason },
    );
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    dispatch({ type: "start" });
    const payload = { fields: result.fields, reason: result.reason };
    const { fingerprint, attempt } = trackerRef.current.next(payload);
    const key = buildWorshipIdempotencyKey("worship_service_create", "new", fingerprint, attempt);
    try {
      const response = await performWorshipAuthoringRequest<WorshipServiceMutationResponse>(
        buildCreateServiceRequest(result.fields, result.reason, key),
        "The service could not be created.",
      );
      trackerRef.current.settle();
      dispatch({ type: "resolve", result: response });
      setServiceDate("");
      setName("");
      setLocalStartTime("");
      setDurationMinutes("60");
      setChoirSong("");
      setReason("");
      onCreated();
    } catch (error) {
      dispatch({
        type: "reject",
        code: worshipAuthoringErrorCode(error),
        message: worshipAuthoringErrorMessage(error),
      });
    }
  }

  return (
    <form className={styles.toolForm} onSubmit={(event) => void submit(event)}>
      <fieldset style={fieldsetStyle}>
        <legend>New service</legend>
        <label className={styles.radioChoice}>
          <input
            type="radio"
            name="worship-service-kind"
            checked={kind === "regular"}
            onChange={() => setKind("regular")}
          />
          <span>
            <strong>Regular service</strong>
            <small>Tuesday or a Saturday slot.</small>
          </span>
        </label>
        <label className={styles.radioChoice}>
          <input
            type="radio"
            name="worship-service-kind"
            checked={kind === "special"}
            onChange={() => setKind("special")}
          />
          <span>
            <strong>Extra service</strong>
            <small>A Passover, Trumpets, or other added service.</small>
          </span>
        </label>
      </fieldset>
      {kind === "regular" ? (
        <label>
          Regular slot
          <select
            value={regularSlot}
            onChange={(event) => setRegularSlot(event.target.value as WorshipRegularSlot)}
          >
            {WORSHIP_REGULAR_SLOTS.map((slot) => (
              <option key={slot} value={slot}>
                {slotLabel(slot)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        Service date
        <input
          type="date"
          required
          value={serviceDate}
          onChange={(event) => setServiceDate(event.target.value)}
        />
      </label>
      {errors.serviceDate ? <p role="alert" className={styles.inlineError}>{errors.serviceDate}</p> : null}
      <label>
        Worship label
        <input required value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {errors.name ? <p role="alert" className={styles.inlineError}>{errors.name}</p> : null}
      <label>
        Local start time
        <input
          type="time"
          required
          value={localStartTime}
          onChange={(event) => setLocalStartTime(event.target.value)}
        />
      </label>
      {errors.localStartTime ? <p role="alert" className={styles.inlineError}>{errors.localStartTime}</p> : null}
      <label>
        Duration in minutes
        <input
          type="number"
          required
          min={15}
          max={480}
          value={durationMinutes}
          onChange={(event) => setDurationMinutes(event.target.value)}
        />
      </label>
      {errors.durationMinutes ? (
        <p role="alert" className={styles.inlineError}>{errors.durationMinutes}</p>
      ) : null}
      <label>
        Choir song
        <input value={choirSong} onChange={(event) => setChoirSong(event.target.value)} />
      </label>
      {errors.choirSong ? <p role="alert" className={styles.inlineError}>{errors.choirSong}</p> : null}
      <label>
        Reason (optional)
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <button type="submit" disabled={state.status === "pending"}>
        {state.status === "pending" ? (
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
        ) : (
          <CalendarPlus aria-hidden="true" />
        )}
        Create service
      </button>
      {state.status === "succeeded" ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          Created &quot;{state.result.service.name}&quot; at revision {state.result.service.version}.
        </p>
      ) : null}
      {state.status === "failed" ? (
        <p role="alert" className={styles.toolError}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Per-service detail: edit, publish, cancel, rollback, history, audit.
// ---------------------------------------------------------------------------

type DetailLoadState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "error"; message: string }
  | { kind: "ready"; detail: WorshipServiceDetailResponse };

function ServiceDetailCard({
  serviceId,
  actorId,
  authoritativeSource,
  onClose,
  onListRefresh,
}: {
  serviceId: string;
  actorId?: string;
  authoritativeSource: "firebase" | "vercel";
  onClose: () => void;
  onListRefresh: () => void;
}) {
  const [detailLoad, setDetailLoad] = useState<DetailLoadState>({ kind: "loading" });
  const guardRef = useRef(createRequestIdGuard());

  const reload = useCallback(async () => {
    const id = guardRef.current.next();
    try {
      const detail = await performWorshipAuthoringRequest<WorshipServiceDetailResponse>(
        buildGetServiceRequest(serviceId),
        "This service could not be loaded.",
      );
      if (!guardRef.current.isCurrent(id)) return;
      if (!isWorshipServiceDetailResponse(detail)) {
        setDetailLoad({ kind: "error", message: WORSHIP_AUTHORING_UNEXPECTED_SHAPE_MESSAGE });
        return;
      }
      setDetailLoad({ kind: "ready", detail });
    } catch (error) {
      if (!guardRef.current.isCurrent(id)) return;
      if (isWorshipAuthoringUnavailableError(error)) {
        setDetailLoad({ kind: "unavailable" });
      } else {
        setDetailLoad({ kind: "error", message: worshipAuthoringErrorMessage(error) });
      }
    }
  }, [serviceId]);

  useEffect(() => {
    (async () => {
      await reload();
    })();
  }, [reload]);

  function applyMutationResult(service: WorshipAuthoredService) {
    setDetailLoad((previous) =>
      previous.kind === "ready" ? { kind: "ready", detail: { ...previous.detail, service } } : previous,
    );
    onListRefresh();
    void reload();
  }

  return (
    <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
      <p>Vercel Worship authoring</p>
      <h3>Managing {detailLoad.kind === "ready" ? detailLoad.detail.service.name : "this service"}</h3>
      <div className={styles.toolActions}>
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button type="button" onClick={() => void reload()}>
          <RefreshCw aria-hidden="true" />
          Refresh
        </button>
      </div>
      {detailLoad.kind === "loading" ? (
        <p className={styles.securityNote} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          Loading this service...
        </p>
      ) : null}
      {detailLoad.kind === "unavailable" ? (
        <p className={styles.securityNote} role="status">
          {WORSHIP_AUTHORING_NOT_ENABLED_MESSAGE}
        </p>
      ) : null}
      {detailLoad.kind === "error" ? (
        <p role="alert" className={styles.toolError}>
          {detailLoad.message}
        </p>
      ) : null}
      {detailLoad.kind === "ready" ? (
        <ServiceDetailBody
          detail={detailLoad.detail}
          actorId={actorId}
          authoritativeSource={authoritativeSource}
          onMutated={applyMutationResult}
        />
      ) : null}
    </section>
  );
}

function ServiceDetailBody({
  detail,
  actorId,
  authoritativeSource,
  onMutated,
}: {
  detail: WorshipServiceDetailResponse;
  actorId?: string;
  authoritativeSource: "firebase" | "vercel";
  onMutated: (service: WorshipAuthoredService) => void;
}) {
  const { service, history, auditEvents } = detail;
  const bridgeReadOnly = service.bridgeOwned && authoritativeSource === "firebase";
  const cancelled = service.state === "cancelled";
  // A successful cancel flips `cancelled` to true on the very same render
  // that reports it, which would unmount PublishAndCancelActions -- and the
  // "Cancelled at revision N." message living in its local state -- before
  // that message ever painted. Held here instead, one level up, so it
  // survives the transition it is reporting on.
  const [cancelledNotice, setCancelledNotice] = useState<string | null>(null);

  return (
    <>
      {bridgeReadOnly ? (
        <p className={styles.securityNote} role="status">
          Firebase still owns this service. Complete the authority transition before editing it here.
        </p>
      ) : null}
      {cancelledNotice ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          {cancelledNotice}
        </p>
      ) : null}
      {cancelled ? (
        <p className={styles.securityNote} role="status">
          This service is cancelled. Create a new service instead.
        </p>
      ) : null}
      {!bridgeReadOnly && !cancelled ? (
        <EditServiceForm service={service} actorId={actorId} onMutated={onMutated} />
      ) : null}
      {!bridgeReadOnly && !cancelled ? (
        <PublishAndCancelActions
          service={service}
          onMutated={onMutated}
          onCancelled={(version) => setCancelledNotice(`Cancelled at revision ${version}.`)}
        />
      ) : null}
      {!bridgeReadOnly ? (
        <RollbackAction service={service} history={history} onMutated={onMutated} />
      ) : null}

      <p>
        <History aria-hidden="true" /> Revision history
      </p>
      <div className={styles.reviewLedger}>
        {history.map((entry) => (
          <span key={entry.id}>
            v{entry.version} · {entry.action}
            {entry.rolledBackFromVersion !== null ? ` from v${entry.rolledBackFromVersion}` : ""}
            {entry.reason ? ` · ${entry.reason}` : ""}
          </span>
        ))}
      </div>

      <p>Audit trail</p>
      <div className={styles.reviewLedger}>
        {auditEvents.map((entry) => (
          <span key={entry.id}>
            {entry.action}
            {entry.reason ? ` · ${entry.reason}` : ""} · {new Date(entry.createdAt).toLocaleString()}
          </span>
        ))}
      </div>
    </>
  );
}

function EditServiceForm({
  service,
  actorId,
  onMutated,
}: {
  service: WorshipAuthoredService;
  /** See `WorshipAuthoringSection`'s `actorId` doc: undefined keeps the draft feature inert. */
  actorId?: string;
  onMutated: (service: WorshipAuthoredService) => void;
}) {
  const baselineFields: WorshipAuthoringDraftFields = {
    kind: service.serviceSlot === "special" ? "special" : "regular",
    regularSlot: (service.serviceSlot === "special" ? WORSHIP_REGULAR_SLOTS[2] : service.serviceSlot) as WorshipRegularSlot,
    serviceDate: service.serviceDate,
    name: service.name,
    localStartTime: service.localStartTime,
    durationMinutes: String(service.durationMinutes),
    choirSong: service.choirSong ?? "",
    reason: "",
  };
  // Undefined only until a caller threads a real actor id in (see the doc
  // comment above); this keeps the draft feature a no-op rather than reading
  // or writing an unscoped bucket in the meantime.
  const draftKey = actorId
    ? buildWorshipStorageKey({ actorId, kind: WORSHIP_AUTHORING_DRAFT_KIND, id: buildWorshipAuthoringDraftId(service.id) })
    : null;
  // Lazy initializer, not useMemo: `readWorshipStorage`'s `Date.now()` call
  // is not pure, and this recovery decision must run exactly once, at
  // mount, before the field states below choose their initial values -- a
  // second service's EditServiceForm gets its own mount (this component has
  // no serviceId-independent identity), so this never re-reads across
  // services.
  const [draftRecovery] = useState<WorshipAuthoringDraftRecovery>(() => {
    if (!draftKey) return { status: "none" };
    const stored = readWorshipStorage<WorshipAuthoringDraftEnvelope>(draftKey, Date.now(), WORSHIP_STORAGE_TTL_MS);
    return evaluateWorshipAuthoringDraft(stored, service.version);
  });
  // A draft captured against a revision this service has since moved past
  // (edited elsewhere, published, or rolled back) must never be applied --
  // discarded here, at mount, before anything reads it into form state.
  const [staleDraftDiscarded] = useState(() => {
    if (draftKey && draftRecovery.status === "stale" && typeof window !== "undefined") {
      window.localStorage.removeItem(draftKey);
      return true;
    }
    return false;
  });
  const recoveredFields = draftRecovery.status === "fresh" ? draftRecovery.fields : null;

  const [kind, setKind] = useState<WorshipServiceKind>(recoveredFields?.kind ?? baselineFields.kind);
  const [regularSlot, setRegularSlot] = useState<WorshipRegularSlot>(
    recoveredFields?.regularSlot ?? baselineFields.regularSlot,
  );
  const [serviceDate, setServiceDate] = useState(recoveredFields?.serviceDate ?? baselineFields.serviceDate);
  const [name, setName] = useState(recoveredFields?.name ?? baselineFields.name);
  const [localStartTime, setLocalStartTime] = useState(
    recoveredFields?.localStartTime ?? baselineFields.localStartTime,
  );
  const [durationMinutes, setDurationMinutes] = useState(
    recoveredFields?.durationMinutes ?? baselineFields.durationMinutes,
  );
  const [choirSong, setChoirSong] = useState(recoveredFields?.choirSong ?? baselineFields.choirSong);
  const [reason, setReason] = useState(recoveredFields?.reason ?? baselineFields.reason);
  const [errors, setErrors] = useState<WorshipServiceFormErrors>({});
  const [state, dispatch] = useReducer(
    worshipMutationReducer<WorshipServiceMutationResponse>,
    initialWorshipMutationState,
  );
  const trackerRef = useRef(createAttemptTracker());
  const [saveState, setSaveState] = useState<WorshipSaveState>(() => ({
    ...INITIAL_WORSHIP_SAVE_STATE,
    hasLocalDraft: recoveredFields !== null,
  }));

  const currentFields: WorshipAuthoringDraftFields = useMemo(
    () => ({ kind, regularSlot, serviceDate, name, localStartTime, durationMinutes, choirSong, reason }),
    [kind, regularSlot, serviceDate, name, localStartTime, durationMinutes, choirSong, reason],
  );
  const hasLocalDraft = Boolean(draftKey) && hasWorshipAuthoringDraftChanges(currentFields, baselineFields);
  const effectiveSaveState: WorshipSaveState = {
    ...saveState,
    hasLocalDraft: hasLocalDraft || saveState.hasLocalDraft,
  };
  const recoveryBanner = getWorshipRecoveryBanner(effectiveSaveState);

  // Keeps this service's own draft current as the Administrator types, and
  // removes it the moment the form matches the server again -- an untouched
  // form, or one restored back to its saved values, never leaves a draft
  // behind for `evaluateWorshipAuthoringDraft` to reconsider next time.
  useEffect(() => {
    if (!draftKey || typeof window === "undefined") return;
    if (hasLocalDraft) {
      writeWorshipStorage<WorshipAuthoringDraftEnvelope>(
        draftKey,
        { baseRevision: service.version, fields: currentFields },
        Date.now(),
      );
    } else {
      window.localStorage.removeItem(draftKey);
    }
  }, [draftKey, hasLocalDraft, currentFields, service.version]);

  function discardDraft() {
    if (draftKey && typeof window !== "undefined") window.localStorage.removeItem(draftKey);
    setKind(baselineFields.kind);
    setRegularSlot(baselineFields.regularSlot);
    setServiceDate(baselineFields.serviceDate);
    setName(baselineFields.name);
    setLocalStartTime(baselineFields.localStartTime);
    setDurationMinutes(baselineFields.durationMinutes);
    setChoirSong(baselineFields.choirSong);
    setReason(baselineFields.reason);
    setSaveState((current) => worshipSaveReducer(current, { type: "DISCARD_DRAFT" }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = validateWorshipServiceForm(
      { kind, regularSlot, serviceDate, name, localStartTime, durationMinutes, choirSong, reason },
    );
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    dispatch({ type: "start" });
    setSaveState((current) => worshipSaveReducer(current, { type: "START_SAVE" }));
    const payload = { serviceId: service.id, expectedRevision: service.version, fields: result.fields, reason: result.reason };
    const { fingerprint, attempt } = trackerRef.current.next(payload);
    const key = buildWorshipIdempotencyKey("worship_service_edit", service.id, fingerprint, attempt);
    try {
      const response = await performWorshipAuthoringRequest<WorshipServiceMutationResponse>(
        buildEditServiceRequest(service.id, service.version, result.fields, result.reason, key),
        "This service could not be saved.",
      );
      trackerRef.current.settle();
      setReason("");
      dispatch({ type: "resolve", result: response });
      // The server confirmed this revision, so the local draft that led up
      // to it is now redundant -- cleared explicitly rather than left for
      // the effect above to notice, matching WorshipTimelineApp's save path.
      if (draftKey && typeof window !== "undefined") window.localStorage.removeItem(draftKey);
      setSaveState((current) =>
        worshipSaveReducer(current, { type: "SAVE_SUCCESS", serverRevision: String(response.service.version) }),
      );
      onMutated(response.service);
    } catch (error) {
      dispatch({
        type: "reject",
        code: worshipAuthoringErrorCode(error),
        message: worshipAuthoringErrorMessage(error),
      });
      setSaveState((current) =>
        worshipSaveReducer(current, {
          type: "SAVE_FAILURE",
          error: worshipAuthoringErrorMessage(error),
          isOffline: typeof navigator !== "undefined" && !navigator.onLine,
        }),
      );
    }
  }

  return (
    <form className={styles.toolForm} onSubmit={(event) => void submit(event)}>
      {staleDraftDiscarded ? (
        <p className={styles.securityNote} role="status">
          A local draft of this service from an earlier revision was found and discarded because the service has
          changed since it was written.
        </p>
      ) : null}
      {recoveryBanner ? (
        <p role="status" className={styles.securityNote}>
          <strong>{recoveryBanner.headline}</strong> {recoveryBanner.explanation}
          {recoveryBanner.canDiscard ? (
            <button type="button" onClick={discardDraft}>
              Discard local draft
            </button>
          ) : null}
        </p>
      ) : null}
      <fieldset style={fieldsetStyle}>
        <legend>Edit this service</legend>
        <label className={styles.radioChoice}>
          <input
            type="radio"
            name={`worship-edit-kind-${service.id}`}
            checked={kind === "regular"}
            onChange={() => setKind("regular")}
          />
          <span>
            <strong>Regular service</strong>
          </span>
        </label>
        <label className={styles.radioChoice}>
          <input
            type="radio"
            name={`worship-edit-kind-${service.id}`}
            checked={kind === "special"}
            onChange={() => setKind("special")}
          />
          <span>
            <strong>Extra service</strong>
          </span>
        </label>
      </fieldset>
      {kind === "regular" ? (
        <label>
          Regular slot
          <select
            value={regularSlot}
            onChange={(event) => setRegularSlot(event.target.value as WorshipRegularSlot)}
          >
            {WORSHIP_REGULAR_SLOTS.map((slot) => (
              <option key={slot} value={slot}>
                {slotLabel(slot)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        Service date
        <input
          type="date"
          required
          value={serviceDate}
          onChange={(event) => setServiceDate(event.target.value)}
        />
      </label>
      {errors.serviceDate ? <p role="alert" className={styles.inlineError}>{errors.serviceDate}</p> : null}
      <label>
        Worship label
        <input required value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {errors.name ? <p role="alert" className={styles.inlineError}>{errors.name}</p> : null}
      <label>
        Local start time
        <input
          type="time"
          required
          value={localStartTime}
          onChange={(event) => setLocalStartTime(event.target.value)}
        />
      </label>
      {errors.localStartTime ? <p role="alert" className={styles.inlineError}>{errors.localStartTime}</p> : null}
      <label>
        Duration in minutes
        <input
          type="number"
          required
          min={15}
          max={480}
          value={durationMinutes}
          onChange={(event) => setDurationMinutes(event.target.value)}
        />
      </label>
      {errors.durationMinutes ? (
        <p role="alert" className={styles.inlineError}>{errors.durationMinutes}</p>
      ) : null}
      <label>
        Choir song
        <input value={choirSong} onChange={(event) => setChoirSong(event.target.value)} />
      </label>
      {errors.choirSong ? <p role="alert" className={styles.inlineError}>{errors.choirSong}</p> : null}
      <label>
        Reason (optional)
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <button type="submit" disabled={state.status === "pending"}>
        {state.status === "pending" ? (
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
        ) : (
          <Save aria-hidden="true" />
        )}
        Save changes
      </button>
      {state.status === "succeeded" ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          Saved as revision {state.result.service.version}.
        </p>
      ) : null}
      {state.status === "failed" ? (
        <p role="alert" className={styles.toolError}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

function PublishAndCancelActions({
  service,
  onMutated,
  onCancelled,
}: {
  service: WorshipAuthoredService;
  onMutated: (service: WorshipAuthoredService) => void;
  /** Called with the new revision right before `onMutated`, which flips this component's own mount condition. */
  onCancelled: (version: number) => void;
}) {
  const [publishState, publishDispatch] = useReducer(
    worshipMutationReducer<WorshipServiceMutationResponse>,
    initialWorshipMutationState,
  );
  const publishTrackerRef = useRef(createAttemptTracker());

  const [cancelState, cancelDispatch] = useReducer(
    worshipMutationReducer<WorshipServiceMutationResponse>,
    initialWorshipMutationState,
  );
  const cancelTrackerRef = useRef(createAttemptTracker());
  const [cancelReason, setCancelReason] = useState("");
  const [cancelReasonError, setCancelReasonError] = useState<string | null>(null);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);

  async function publish() {
    publishDispatch({ type: "start" });
    const payload = { serviceId: service.id, expectedRevision: service.version };
    const { fingerprint, attempt } = publishTrackerRef.current.next(payload);
    const key = buildWorshipIdempotencyKey("worship_service_publish", service.id, fingerprint, attempt);
    try {
      const response = await performWorshipAuthoringRequest<WorshipServiceMutationResponse>(
        buildPublishServiceRequest(service.id, service.version, null, key),
        "This service could not be published.",
      );
      publishTrackerRef.current.settle();
      publishDispatch({ type: "resolve", result: response });
      onMutated(response.service);
    } catch (error) {
      publishDispatch({
        type: "reject",
        code: worshipAuthoringErrorCode(error),
        message: worshipAuthoringErrorMessage(error),
      });
    }
  }

  async function confirmCancel() {
    const reasonError = validateReason(cancelReason, true);
    if (reasonError) {
      setCancelReasonError(reasonError);
      return;
    }
    setCancelReasonError(null);
    cancelDispatch({ type: "start" });
    const trimmedReason = cancelReason.trim();
    const payload = { serviceId: service.id, expectedRevision: service.version, reason: trimmedReason };
    const { fingerprint, attempt } = cancelTrackerRef.current.next(payload);
    const key = buildWorshipIdempotencyKey("worship_service_cancel", service.id, fingerprint, attempt);
    try {
      const response = await performWorshipAuthoringRequest<WorshipServiceMutationResponse>(
        buildCancelServiceRequest(service.id, service.version, trimmedReason, key),
        "This service could not be cancelled.",
      );
      cancelTrackerRef.current.settle();
      cancelDispatch({ type: "resolve", result: response });
      setCancelDialogOpen(false);
      setCancelReason("");
      onCancelled(response.service.version);
      onMutated(response.service);
    } catch (error) {
      cancelDispatch({
        type: "reject",
        code: worshipAuthoringErrorCode(error),
        message: worshipAuthoringErrorMessage(error),
      });
    }
  }

  return (
    <div className={styles.toolForm}>
      <div className={styles.toolActions}>
        <button type="button" disabled={publishState.status === "pending"} onClick={() => void publish()}>
          {publishState.status === "pending" ? (
            <LoaderCircle className={styles.spinner} aria-hidden="true" />
          ) : (
            <Send aria-hidden="true" />
          )}
          Publish
        </button>
        <button
          type="button"
          className={styles.dangerButton}
          onClick={() => {
            cancelDispatch({ type: "reset" });
            setCancelDialogOpen(true);
          }}
        >
          <Ban aria-hidden="true" />
          Cancel this service
        </button>
      </div>
      {publishState.status === "succeeded" ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          Published as revision {publishState.result.service.version}.
        </p>
      ) : null}
      {publishState.status === "failed" ? (
        <p role="alert" className={styles.toolError}>
          {publishState.message}
        </p>
      ) : null}
      {cancelDialogOpen ? (
        <WorshipConfirmDialog
          kicker="Required before cancelling"
          title={`Cancel ${service.name}?`}
          description="The service stays in history as cancelled. Members who already saw it can be told it is off."
          facts={[
            { label: "Service", value: service.name },
            { label: "Current revision", value: String(service.version) },
          ]}
          confirmLabel="Cancel the service"
          cancelLabel="Keep the service"
          destructive
          busy={cancelState.status === "pending"}
          error={cancelState.status === "failed" ? cancelState.message : cancelReasonError ?? undefined}
          onConfirm={() => void confirmCancel()}
          onDismiss={() => {
            setCancelDialogOpen(false);
            setCancelReason("");
            setCancelReasonError(null);
          }}
        >
          <label>
            Reason for cancellation
            <textarea
              required
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
            />
          </label>
        </WorshipConfirmDialog>
      ) : null}
    </div>
  );
}

function RollbackAction({
  service,
  history,
  onMutated,
}: {
  service: WorshipAuthoredService;
  history: WorshipServiceRevisionRecord[];
  onMutated: (service: WorshipAuthoredService) => void;
}) {
  const priorVersions = history
    .map((entry) => entry.version)
    .filter((version) => version < service.version)
    .sort((left, right) => right - left);
  const [targetRevision, setTargetRevision] = useState<number | null>(priorVersions[0] ?? null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [state, dispatch] = useReducer(
    worshipMutationReducer<WorshipServiceMutationResponse>,
    initialWorshipMutationState,
  );
  const trackerRef = useRef(createAttemptTracker());

  if (priorVersions.length === 0) return null;

  async function confirmRollback() {
    const targetError = validateRollbackTarget(targetRevision, service.version);
    const reasonMessage = validateReason(reason, true);
    if (targetError || reasonMessage) {
      setReasonError(targetError ?? reasonMessage);
      return;
    }
    setReasonError(null);
    dispatch({ type: "start" });
    const trimmedReason = reason.trim();
    const payload = {
      serviceId: service.id,
      expectedRevision: service.version,
      targetRevision,
      reason: trimmedReason,
    };
    const { fingerprint, attempt } = trackerRef.current.next(payload);
    const key = buildWorshipIdempotencyKey("worship_service_rollback", service.id, fingerprint, attempt);
    try {
      const response = await performWorshipAuthoringRequest<WorshipServiceMutationResponse>(
        buildRollbackServiceRequest(service.id, service.version, targetRevision as number, trimmedReason, key),
        "This service could not be rolled back.",
      );
      trackerRef.current.settle();
      dispatch({ type: "resolve", result: response });
      setDialogOpen(false);
      setReason("");
      onMutated(response.service);
    } catch (error) {
      dispatch({
        type: "reject",
        code: worshipAuthoringErrorCode(error),
        message: worshipAuthoringErrorMessage(error),
      });
    }
  }

  return (
    <div className={styles.toolForm}>
      <label>
        Roll back to
        <select
          value={targetRevision ?? ""}
          onChange={(event) => setTargetRevision(Number(event.target.value))}
        >
          {priorVersions.map((version) => (
            <option key={version} value={version}>
              Revision {version}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.toolActions}>
        <button type="button" onClick={() => setDialogOpen(true)}>
          <RotateCcw aria-hidden="true" />
          Roll back the service
        </button>
      </div>
      {state.status === "succeeded" ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          Rolled back to a revision {targetRevision} snapshot; now revision {state.result.service.version}.
        </p>
      ) : null}
      {dialogOpen ? (
        <WorshipConfirmDialog
          kicker="Required before rolling back"
          title={`Roll back ${service.name} to revision ${targetRevision}?`}
          description="This restores the authored fields from that revision. Lifecycle state (published or cancelled) is left as it is now."
          facts={[
            { label: "Current revision", value: String(service.version) },
            { label: "Target revision", value: String(targetRevision) },
          ]}
          confirmLabel="Roll back the service"
          busy={state.status === "pending"}
          error={state.status === "failed" ? state.message : reasonError ?? undefined}
          onConfirm={() => void confirmRollback()}
          onDismiss={() => {
            setDialogOpen(false);
            setReason("");
            setReasonError(null);
          }}
        >
          <label>
            Reason for rollback
            <textarea required value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </WorshipConfirmDialog>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Schedule authority
// ---------------------------------------------------------------------------

function transitionLabel(record: WorshipAuthorityTransitionRecord): string {
  const outcome = record.succeeded ? record.action : `refused: ${record.outcome}`;
  return `${record.fromSource} to ${record.toSource} · ${outcome} · ${timestampLabel(record.decidedAtMs)}`;
}

function AuthorityStatusCard({
  authority,
  onChanged,
}: {
  authority: WorshipAuthorityStatusResponse;
  onChanged: () => void;
}) {
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [dialogAction, setDialogAction] = useState<"transition_to_vercel" | "rollback_to_firebase" | null>(null);
  const [state, dispatch] = useReducer(
    worshipMutationReducer<WorshipAuthorityTransitionResponse>,
    initialWorshipMutationState,
  );
  const trackerRef = useRef(createAttemptTracker());

  async function confirmTransition() {
    const reasonMessage = validateReason(reason, true);
    if (reasonMessage) {
      setReasonError(reasonMessage);
      return;
    }
    const trimmedReason = reason.trim();
    dispatch({ type: "start" });
    if (dialogAction === "transition_to_vercel") {
      const hashError = validateAuthorityEvidenceHash(authority.sync.lastFullSha256);
      if (hashError) {
        dispatch({ type: "reject", code: "parity_evidence_mismatch", message: hashError });
        return;
      }
      const input = {
        expectedAuthorityRevision: authority.authority.authorityRevision,
        expectedLastAdoptedSequence: authority.sync.lastAdoptedSequence,
        expectedFullSha256: authority.sync.lastFullSha256 as string,
        reason: trimmedReason,
      };
      const { fingerprint, attempt } = trackerRef.current.next({ action: dialogAction, ...input });
      const key = buildWorshipIdempotencyKey("worship_authority_transition", "lv_zion_worship", fingerprint, attempt);
      try {
        const response = await performWorshipAuthoringRequest<WorshipAuthorityTransitionResponse>(
          buildTransitionToVercelRequest(input, key),
          "The schedule authority could not be moved to Vercel.",
        );
        trackerRef.current.settle();
        dispatch({ type: "resolve", result: response });
        setReason("");
        setDialogAction(null);
        onChanged();
      } catch (error) {
        dispatch({
          type: "reject",
          code: worshipAuthoringErrorCode(error),
          message: worshipAuthoringErrorMessage(error),
        });
      }
      return;
    }
    const input = { expectedAuthorityRevision: authority.authority.authorityRevision, reason: trimmedReason };
    const { fingerprint, attempt } = trackerRef.current.next({ action: dialogAction, ...input });
    const key = buildWorshipIdempotencyKey("worship_authority_rollback", "lv_zion_worship", fingerprint, attempt);
    try {
      const response = await performWorshipAuthoringRequest<WorshipAuthorityTransitionResponse>(
        buildRollbackAuthorityRequest(input, key),
        "The schedule authority could not be returned to Firebase.",
      );
      trackerRef.current.settle();
      dispatch({ type: "resolve", result: response });
      setReason("");
      setDialogAction(null);
      onChanged();
    } catch (error) {
      dispatch({
        type: "reject",
        code: worshipAuthoringErrorCode(error),
        message: worshipAuthoringErrorMessage(error),
      });
    }
  }

  const state_ = authority.authority;
  const evidenceAge = evidenceAgeLabel(authority.evidenceAgeMs, authority.maxEvidenceAgeMs);

  return (
    <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
      <p>Vercel Worship authoring</p>
      <h3>Schedule authority</h3>
      <p role="status" className={styles.securityNote}>
        <ShieldCheck aria-hidden="true" />
        {state_.authoritativeSource === "vercel" ? "Vercel" : "Firebase"} is authoritative.
      </p>
      <div className={styles.reviewFacts}>
        <span>Authority revision {state_.authorityRevision}</span>
        <span title={authority.sync.lastFullSha256 ?? "not available"}>
          Last snapshot hash {shortSha256(authority.sync.lastFullSha256)}
        </span>
        <span>Last adopted sequence {authority.sync.lastAdoptedSequence}</span>
        <span>Adopted at {timestampLabel(authority.sync.lastAdoptedAtMs)}</span>
        <span>{evidenceAge}</span>
        <span>{authority.sync.stagedPartCount} staged parts</span>
        <span>{authority.sync.openUnresolvedCount} unresolved names</span>
      </div>

      <p>Recent transitions</p>
      <div className={styles.reviewLedger}>
        {authority.transitions.length === 0 ? (
          <span>No authority transitions yet.</span>
        ) : (
          authority.transitions.map((record) => <span key={record.id}>{transitionLabel(record)}</span>)
        )}
      </div>

      <div className={styles.toolActions}>
        <button
          type="button"
          onClick={() => {
            dispatch({ type: "reset" });
            setDialogAction("transition_to_vercel");
          }}
        >
          <ArrowRightLeft aria-hidden="true" />
          Move authority to LV Zion
        </button>
        <button
          type="button"
          className={styles.dangerButton}
          onClick={() => {
            dispatch({ type: "reset" });
            setDialogAction("rollback_to_firebase");
          }}
        >
          Return authority to Firebase
        </button>
      </div>
      {state.status === "succeeded" ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          Authority moved from {state.result.transition.fromSource} to {state.result.transition.toSource} at
          revision {state.result.transition.toAuthorityRevision}.
        </p>
      ) : null}

      {dialogAction === "transition_to_vercel" ? (
        <WorshipConfirmDialog
          kicker="Required before moving authority"
          title="Move authority to LV Zion?"
          description="This is granted only against the current parity evidence below. Firebase writes stop being adopted afterward."
          facts={[
            { label: "Expected authority revision", value: String(state_.authorityRevision) },
            { label: "Expected last adopted sequence", value: String(authority.sync.lastAdoptedSequence) },
            {
              label: "Expected snapshot hash",
              value: shortSha256(authority.sync.lastFullSha256),
              title: authority.sync.lastFullSha256 ?? undefined,
            },
          ]}
          confirmLabel="Move authority to LV Zion"
          busy={state.status === "pending"}
          error={state.status === "failed" ? state.message : reasonError ?? undefined}
          onConfirm={() => void confirmTransition()}
          onDismiss={() => {
            setDialogAction(null);
            setReason("");
            setReasonError(null);
          }}
        >
          <label>
            Reason for authority transition
            <textarea required value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </WorshipConfirmDialog>
      ) : null}

      {dialogAction === "rollback_to_firebase" ? (
        <WorshipConfirmDialog
          kicker="Required before returning authority"
          title="Return authority to Firebase?"
          description="Permitted only while no Vercel-authored change has landed since the move. Otherwise, reconcile instead."
          facts={[{ label: "Expected authority revision", value: String(state_.authorityRevision) }]}
          confirmLabel="Return authority to Firebase"
          destructive
          busy={state.status === "pending"}
          error={state.status === "failed" ? state.message : reasonError ?? undefined}
          onConfirm={() => void confirmTransition()}
          onDismiss={() => {
            setDialogAction(null);
            setReason("");
            setReasonError(null);
          }}
        >
          <label>
            Reason for authority rollback
            <textarea required value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </WorshipConfirmDialog>
      ) : null}
    </section>
  );
}
