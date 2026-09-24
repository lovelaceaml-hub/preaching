"use client";

import { ArrowRight, CheckCircle2, LoaderCircle, RefreshCw, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getWorshipRecoveryBanner,
  INITIAL_WORSHIP_SAVE_STATE,
  worshipSaveReducer,
  type WorshipSaveState,
} from "@/components/worship/worship-save-state";
import {
  buildWorshipStorageKey,
  readWorshipStorage,
  WORSHIP_STORAGE_TTL_MS,
  writeWorshipStorage,
} from "@/lib/worship/preview-storage";
import { groupServicesByMonth, initialScheduleMonthKey, scheduleMonthKey } from "@/lib/worship/schedule-months";
import styles from "@/components/worship/design/worship-directions.module.css";
import {
  type WorshipTimelineScreen,
  type WorkspaceRosterEntry,
  type WorkspaceAssignment,
  type WorshipDepartmentWorkspace,
  type PublishPreview,
  displayTime,
  serviceMonth,
  serviceDateParts,
} from "@/components/worship/worship-timeline-shared";
import { TimelineMonthNavigation, TimelineState } from "@/components/worship/WorshipTimelineChrome";

export function CoordinatorTimeline({
  workspace,
  screen,
  preview,
  busy,
  error,
  actorId,
  publishPreview,
  onSelectScreen,
  onRequireRoster,
  onSaveAssignments,
  onRequestException,
  onAutoAssign,
  onLoadReview,
  onPublish,
  onInviteUnlinked,
}: {
  workspace: WorshipDepartmentWorkspace;
  screen: WorshipTimelineScreen;
  preview: boolean;
  busy: boolean;
  error: string;
  /** The signed-in actor's id. Scopes the browser-local assignment draft key. */
  actorId: string;
  publishPreview: PublishPreview | null;
  onSelectScreen: (screen: WorshipTimelineScreen) => void;
  onRequireRoster: () => void;
  onSaveAssignments: (input: Array<{
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
    doubleDutyOverrideReason?: string;
  }>) => Promise<boolean>;
  onRequestException: (input: {
    serviceId: string;
    dutyRoleId: string;
    rosterEntryId: string;
    position: number;
  }) => void;
  onAutoAssign: (
    mode: "auto_balanced" | "auto_fixed" | "auto_cast_lots",
    serviceIds: string[],
    seed?: string,
  ) => Promise<boolean>;
  onLoadReview: () => void;
  onPublish: (warningAcknowledged: boolean) => void;
  onInviteUnlinked: (rosterEntryId: string) => void;
}) {
  const months = useMemo(
    () => groupServicesByMonth(workspace.services),
    [workspace.services],
  );
  const defaultMonthKey = initialScheduleMonthKey(
    months.map((month) => month.key),
  );
  const [selectedMonthKey, setSelectedMonthKey] = useState(defaultMonthKey);
  const selectedMonth =
    months.find((month) => month.key === selectedMonthKey) ?? months[0];
  const monthServices = selectedMonth?.services ?? [];
  const [selectedServiceId, setSelectedServiceId] = useState(
    monthServices[2]?.id ??
      monthServices[0]?.id ??
      workspace.services[0]?.id ??
      "",
  );
  const selectedService =
    workspace.services.find((service) => service.id === selectedServiceId) ??
    monthServices[0] ??
    workspace.services[0];
  const [selectedRosterId, setSelectedRosterId] = useState(
    (preview
      ? workspace.roster.find((entry) => entry.displayName === "Casey Brooks")
      : workspace.roster.find((entry) => entry.active)
    )?.id ?? "",
  );
  const recoveryKey = buildWorshipStorageKey({
    actorId,
    departmentId: workspace.department.id,
    kind: "assignment-draft",
  });
  // A lazy useState initializer, not useMemo: every consumer below only reads
  // this as an initial value (never reactively), and useMemo's calculation is
  // expected to stay pure, which `readWorshipStorage`'s `Date.now()` is not.
  const [recoveredDraft] = useState(() => {
    if (typeof window === "undefined" || preview) return null;
    return readWorshipStorage<{
      manualSelections?: Record<string, string>;
      assignmentMode?: "manual" | "auto";
      selectedAutoServiceIds?: string[];
      castLotsSeed?: string;
    }>(recoveryKey, Date.now(), WORSHIP_STORAGE_TTL_MS);
  });
  const defaultAssignmentMode = preview
    ? "manual"
    : workspace.department.defaultAssignmentMode === "auto" ? "auto" : "manual";
  const [assignmentMode, setAssignmentMode] = useState<"manual" | "auto">(
    recoveredDraft?.assignmentMode ?? defaultAssignmentMode,
  );
  const [castLotsSeed, setCastLotsSeed] = useState(recoveredDraft?.castLotsSeed ?? "");
  const [doubleDutyOverrideReason, setDoubleDutyOverrideReason] = useState("");
  const [publishWarningAcknowledged, setPublishWarningAcknowledged] = useState(false);
  const [manualSelections, setManualSelections] = useState<Record<string, string>>(() => {
    if (recoveredDraft?.manualSelections) return recoveredDraft.manualSelections;
    // Backward-compatible recovery for the Section 4 preview/manual-only shape.
    if (recoveredDraft && !recoveredDraft.assignmentMode) {
      return recoveredDraft as Record<string, string>;
    }
    return {};
  });
  const [saveState, setSaveState] = useState<WorshipSaveState>(() => ({
    ...INITIAL_WORSHIP_SAVE_STATE,
    hasLocalDraft:
      typeof window !== "undefined" &&
      !preview &&
      Boolean(readWorshipStorage(recoveryKey, Date.now(), WORSHIP_STORAGE_TTL_MS)),
    isOffline: typeof navigator !== "undefined" && !navigator.onLine,
  }));
  const [dismissedRecovery, setDismissedRecovery] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      setSaveState((current) =>
        worshipSaveReducer(current, { type: "SET_OFFLINE", isOffline: false }),
      );
    };
    const onOffline = () => {
      setSaveState((current) =>
        worshipSaveReducer(current, { type: "SET_OFFLINE", isOffline: true }),
      );
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);
  const assignments = useMemo(() => {
    if (!selectedService) return [];
    return workspace.assignments.filter(
      (assignment) =>
        assignment.serviceId === selectedService.id &&
        !["cancelled", "replaced"].includes(assignment.state),
    );
  }, [selectedService, workspace.assignments]);
  const slots = useMemo(
    () =>
      workspace.roles.flatMap((role) =>
        Array.from({ length: role.positionsPerService }, (_, index) => {
          const position = index + 1;
          return {
            role,
            position,
            assignment: assignments.find(
              (assignment) =>
                assignment.dutyRoleId === role.id &&
                assignment.position === position,
            ),
          };
        }),
      ),
    [assignments, workspace.roles],
  );
  const firstOpen = slots.find((slot) => !slot.assignment) ?? slots[0];
  const [selectedSlotKey, setSelectedSlotKey] = useState("");
  const selectedSlot =
    slots.find(
      (slot) => `${slot.role.id}:${slot.position}` === selectedSlotKey,
    ) ?? firstOpen;
  const previewRoster = preview
    ? ["Casey Brooks", "Jordan Ellis", "Alexis Reed"]
        .map((name) => workspace.roster.find((entry) => entry.displayName === name))
        .filter((entry): entry is WorkspaceRosterEntry => Boolean(entry))
    : workspace.roster.filter((entry) => entry.active);
  const autoMode =
    workspace.department.autoAssignStrategy === "fixed"
      ? "auto_fixed"
      : workspace.department.autoAssignStrategy === "cast_lots"
        ? "auto_cast_lots"
        : "auto_balanced";
  const selectedRosterHasDuty = assignments.some(
    (assignment) =>
      assignment.rosterEntryId === selectedRosterId &&
      assignment.id !== selectedSlot?.assignment?.id,
  );
  const selectedDate = selectedService
    ? Date.parse(`${selectedService.serviceDate}T12:00:00Z`)
    : 0;
  const autoEligibleServices = workspace.services.filter((service) => {
    const value = Date.parse(`${service.serviceDate}T12:00:00Z`);
    if (value < selectedDate || value > selectedDate + 31 * 24 * 60 * 60_000) return false;
    return workspace.roles.some((role) =>
      Array.from({ length: role.positionsPerService }, (_, index) => index + 1).some(
        (position) => !workspace.assignments.some((assignment) =>
          assignment.serviceId === service.id &&
          assignment.dutyRoleId === role.id &&
          assignment.position === position &&
          !["cancelled", "replaced"].includes(assignment.state),
        ),
      ),
    );
  });
  const [selectedAutoServiceIds, setSelectedAutoServiceIds] = useState<string[]>(() =>
    recoveredDraft?.selectedAutoServiceIds?.filter((serviceId) =>
      autoEligibleServices.some((service) => service.id === serviceId),
    ) ?? autoEligibleServices.map((service) => service.id),
  );
  const defaultAutoServiceIds = autoEligibleServices.map((service) => service.id);
  const hasLocalDraft =
    !preview &&
    (Object.keys(manualSelections).length > 0 ||
      assignmentMode !== defaultAssignmentMode ||
      castLotsSeed.length > 0 ||
      JSON.stringify(selectedAutoServiceIds) !== JSON.stringify(defaultAutoServiceIds));

  const effectiveSaveState: WorshipSaveState = {
    ...saveState,
    hasLocalDraft: hasLocalDraft || saveState.hasLocalDraft,
  };

  useEffect(() => {
    if (preview) return;
    const hasRecoverableChanges =
      Object.keys(manualSelections).length > 0 ||
      assignmentMode !== defaultAssignmentMode ||
      castLotsSeed.length > 0 ||
      JSON.stringify(selectedAutoServiceIds) !== JSON.stringify(defaultAutoServiceIds);
    if (hasRecoverableChanges) {
      writeWorshipStorage(
        recoveryKey,
        { manualSelections, assignmentMode, selectedAutoServiceIds, castLotsSeed },
        Date.now(),
      );
    } else {
      window.localStorage.removeItem(recoveryKey);
    }
  }, [
    assignmentMode,
    castLotsSeed,
    defaultAssignmentMode,
    defaultAutoServiceIds,
    manualSelections,
    preview,
    recoveryKey,
    selectedAutoServiceIds,
  ]);

  const manualBatch = Object.entries(manualSelections).flatMap(([key, rosterEntryId]) => {
    const [serviceId, dutyRoleId, positionText] = key.split(":");
    const position = Number(positionText);
    return serviceId && dutyRoleId && Number.isInteger(position)
      ? [{ serviceId, dutyRoleId, rosterEntryId, position }]
      : [];
  });

  const performSave = useCallback(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSaveState((current) =>
        worshipSaveReducer(current, {
          type: "SAVE_FAILURE",
          error: "The browser is offline.",
          isOffline: true,
        }),
      );
      return;
    }
    if (assignmentMode === "auto") {
      setSaveState((current) => worshipSaveReducer(current, { type: "START_SAVE" }));
      void onAutoAssign(
        autoMode,
        selectedAutoServiceIds,
        castLotsSeed.trim() || undefined,
      ).then((saved) => {
        if (!saved) {
          setSaveState((current) =>
            worshipSaveReducer(current, {
              type: "SAVE_FAILURE",
              error: "The automatic assignment draft could not be created.",
              isOffline: typeof navigator !== "undefined" && !navigator.onLine,
            }),
          );
          return;
        }
        window.localStorage.removeItem(recoveryKey);
        setSaveState((current) =>
          worshipSaveReducer(current, {
            type: "SAVE_SUCCESS",
            serverTimestamp: new Date().toISOString(),
          }),
        );
      });
      return;
    }
    if (!selectedService || !selectedSlot) return;
    const fallback = {
      serviceId: selectedService.id,
      dutyRoleId: selectedSlot.role.id,
      rosterEntryId: selectedRosterId,
      position: selectedSlot.position,
      doubleDutyOverrideReason: doubleDutyOverrideReason.trim() || undefined,
    };
    setSaveState((current) => worshipSaveReducer(current, { type: "START_SAVE" }));
    void onSaveAssignments(manualBatch.length ? manualBatch : [fallback]).then((saved) => {
      if (!saved) {
        setSaveState((current) =>
          worshipSaveReducer(current, {
            type: "SAVE_FAILURE",
            error: "The assignment draft could not be saved.",
            isOffline: typeof navigator !== "undefined" && !navigator.onLine,
          }),
        );
        return;
      }
      window.localStorage.removeItem(recoveryKey);
      setManualSelections({});
      setSaveState((current) =>
        worshipSaveReducer(current, {
          type: "SAVE_SUCCESS",
          serverTimestamp: new Date().toISOString(),
        }),
      );
    });
  }, [
    assignmentMode,
    autoMode,
    castLotsSeed,
    doubleDutyOverrideReason,
    manualBatch,
    onAutoAssign,
    onSaveAssignments,
    recoveryKey,
    selectedAutoServiceIds,
    selectedRosterId,
    selectedService,
    selectedSlot,
  ]);

  const details =
    screen === "assign"
      ? "assignment"
      : screen === "review"
        ? "review"
        : screen === "published"
          ? "published"
        : "service";

  function selectMonth(monthKey: string) {
    const month = months.find((candidate) => candidate.key === monthKey);
    if (!month?.services[0]) return;
    setSelectedMonthKey(monthKey);
    setSelectedServiceId(month.services[0].id);
    onSelectScreen("schedule");
  }

  if (!selectedService) {
    return (
      <TimelineState
        screen="empty"
        role="coordinator"
        preview={preview}
        onContinue={() => onSelectScreen("schedule")}
      />
    );
  }

  const dateParts = serviceDateParts(selectedService.serviceDate);
  const assignedName = (assignment?: WorkspaceAssignment) => {
    const roster = workspace.roster.find(
      (entry) => entry.id === assignment?.rosterEntryId,
    );
    return roster?.displayName ?? "Not assigned";
  };

  return (
    <div className={styles.timelineWorkspace}>
      <header className={styles.timelineTitle}>
        <div>
          <p>
            {preview
              ? "Seasonal schedule · August 2026"
              : `${selectedService.state === "published" ? "Published" : "Draft"} schedule · ${serviceMonth(selectedService.serviceDate)}`}
          </p>
          <h2>
            {preview
              ? "Saturday afternoon unfolds in four duties."
              : dateParts.day === "Sat"
              ? `${dateParts.long} unfolds in ${slots.length || "several"} duties.`
              : `${dateParts.long} is ready to prepare.`}
          </h2>
        </div>
        <span>
          {preview
            ? "02:30"
            : displayTime(selectedService.localStartTime)
                .replace(" PM", "")
                .replace(" AM", "")}
        </span>
      </header>

      <TimelineMonthNavigation
        months={months}
        selectedMonthKey={selectedMonth?.key ?? ""}
        onSelectMonth={selectMonth}
      />

      <div className={styles.timelineLayout}>
        <ol className={styles.serviceRail} aria-label="Services in the selected month">
          {monthServices.map((service) => {
            const parts = serviceDateParts(service.serviceDate);
            return (
              <li key={service.id}>
                <button
                  type="button"
                  aria-current={service.id === selectedService.id ? "date" : undefined}
                  onClick={() => {
                    setSelectedMonthKey(scheduleMonthKey(service.serviceDate));
                    setSelectedServiceId(service.id);
                    onSelectScreen("schedule");
                  }}
                >
                  <span>{parts.day.toUpperCase()}</span>
                  <strong>{parts.date}</strong>
                  <small>{displayTime(service.localStartTime)}</small>
                </button>
              </li>
            );
          })}
        </ol>

        <section className={styles.timelineStory}>
          <p className={styles.timelineEyebrow}>
            {dateParts.long} · {workspace.department.name}
          </p>
          <h3>
            {details === "assignment"
              ? `Choose the ${selectedSlot?.role.name ?? "duty"}`
              : details === "review"
                ? "Read the service once more"
                : details === "published"
                  ? "This service is published"
                  : `Prepare the ${selectedService.name.toLowerCase()}`}
          </h3>
          <div
            className={styles.timeSpine}
            data-direction-signature="continuous-time-spine"
          >
            {slots.map((slot, index) => (
              <article
                key={`${slot.role.id}:${slot.position}`}
                className={!slot.assignment ? styles.timelineOpen : undefined}
              >
                <time>
                  {preview
                    ? ["2:30", "2:34", "3:15", "4:05"][index] ??
                      String(index + 1).padStart(2, "0")
                    : String(index + 1).padStart(2, "0")}
                </time>
                <div>
                  <p>
                    {slot.role.name}
                    {slot.role.positionsPerService > 1 ? ` · ${slot.position}` : ""}
                  </p>
                  <strong>
                    {preview &&
                    !slot.assignment &&
                    details !== "service"
                      ? "Casey Brooks"
                      : details === "assignment" &&
                          slot.role.id === selectedSlot?.role.id &&
                          slot.position === selectedSlot.position
                        ? workspace.roster.find((entry) => entry.id === selectedRosterId)
                            ?.displayName ?? "Choose a member"
                        : assignedName(slot.assignment)}
                  </strong>
                  <span>
                    {preview
                      ? slot.assignment || details !== "service"
                        ? "Available · no conflict"
                        : "This is the only open duty."
                      : slot.assignment
                        ? slot.assignment.state === "published"
                          ? "Published assignment"
                          : "Saved in draft"
                        : "This duty is open."}
                  </span>
                </div>
                {details === "service" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSlotKey(`${slot.role.id}:${slot.position}`);
                      if (slot.assignment) {
                        setSelectedRosterId(slot.assignment.rosterEntryId);
                      }
                      onRequireRoster();
                    }}
                  >
                    {slot.assignment ? "Edit" : "Assign"}
                  </button>
                ) : details === "assignment" && assignmentMode === "manual" ? (
                  <button
                    type="button"
                    aria-pressed={
                      slot.role.id === selectedSlot?.role.id && slot.position === selectedSlot.position
                    }
                    onClick={() => {
                      const key = `${selectedService.id}:${slot.role.id}:${slot.position}`;
                      setSelectedSlotKey(`${slot.role.id}:${slot.position}`);
                      setSelectedRosterId(
                        manualSelections[key] ?? slot.assignment?.rosterEntryId ?? "",
                      );
                    }}
                  >
                    Edit row
                  </button>
                ) : null}
              </article>
            ))}
          </div>
        </section>

        <aside className={styles.timelineAside}>
          {details === "assignment" && selectedSlot ? (
            <>
              <p>{selectedSlot.role.name}</p>
              <h3>Who can serve?</h3>
              {!preview ? (
                <div className={styles.assignmentModeSwitch} aria-label="Assignment method">
                  <button
                    type="button"
                    aria-pressed={assignmentMode === "manual"}
                    onClick={() => setAssignmentMode("manual")}
                  >
                    Manual
                  </button>
                  <button
                    type="button"
                    aria-pressed={assignmentMode === "auto"}
                    onClick={() => setAssignmentMode("auto")}
                  >
                    Auto Assign
                  </button>
                </div>
              ) : null}
              {(() => {
                const banner = getWorshipRecoveryBanner(effectiveSaveState);
                if (
                  !banner?.visible ||
                  (dismissedRecovery && banner.headline === "Unsaved assignment choices recovered")
                ) {
                  return null;
                }
                return (
                  <div
                    className={styles.autoAssignSummary}
                    role="status"
                    data-worship-recovery-banner=""
                  >
                    <strong>{banner.headline}</strong>
                    <p>{banner.explanation}</p>
                    <div className={styles.assignmentModeSwitch}>
                      {banner.canRetry ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            performSave();
                          }}
                        >
                          Retry save
                        </button>
                      ) : null}
                      {banner.headline === "Unsaved assignment choices recovered" ? (
                        <button
                          type="button"
                          onClick={() => setDismissedRecovery(true)}
                        >
                          Resume
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          window.localStorage.removeItem(recoveryKey);
                          setManualSelections({});
                          setAssignmentMode(defaultAssignmentMode);
                          setSelectedAutoServiceIds(defaultAutoServiceIds);
                          setCastLotsSeed("");
                          setDismissedRecovery(true);
                          setSaveState((current) =>
                            worshipSaveReducer(current, { type: "DISCARD_DRAFT" }),
                          );
                        }}
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                );
              })()}
              {assignmentMode === "manual" ? (
                previewRoster.slice(0, 12).map((entry, index) => (
                    <label key={entry.id}>
                      <input
                        type="radio"
                        name="worship-roster-member"
                        checked={
                          (manualSelections[
                            `${selectedService.id}:${selectedSlot.role.id}:${selectedSlot.position}`
                          ] ?? selectedRosterId) === entry.id
                        }
                        onChange={() => {
                          setSelectedRosterId(entry.id);
                          setManualSelections((current) => ({
                            ...current,
                            [`${selectedService.id}:${selectedSlot.role.id}:${selectedSlot.position}`]: entry.id,
                          }));
                          setDoubleDutyOverrideReason("");
                        }}
                      />
                      <span>
                        <strong>{entry.displayName}</strong>
                        <small>
                          {preview
                            ? index === 0
                              ? "Best rotation balance"
                              : "Available"
                            : index === 0
                              ? "First in current roster order"
                              : "Available for review"}
                        </small>
                      </span>
                    </label>
                  ))
              ) : (
                <div className={styles.autoAssignSummary}>
                  <strong>
                    {workspace.department.autoAssignStrategy === "cast_lots"
                      ? "Auditable Cast Lots"
                      : workspace.department.autoAssignStrategy === "fixed"
                        ? "Fixed roster order"
                        : "Balanced rotation"}
                  </strong>
                  <p>Select each incomplete service to include. Existing assignments are preserved and only open duties are filled.</p>
                  {autoEligibleServices.map((service) => (
                    <label key={service.id}>
                      <input
                        type="checkbox"
                        checked={selectedAutoServiceIds.includes(service.id)}
                        onChange={(event) => setSelectedAutoServiceIds((current) =>
                          event.target.checked
                            ? [...new Set([...current, service.id])]
                            : current.filter((id) => id !== service.id),
                        )}
                      />
                      <span><strong>{service.serviceDate}</strong><small>{service.name}</small></span>
                    </label>
                  ))}
                  {autoMode === "auto_cast_lots" ? (
                    <label>
                      Cast Lots record
                      <input
                        value={castLotsSeed}
                        onChange={(event) => setCastLotsSeed(event.target.value)}
                        placeholder="Enter the recorded seed"
                      />
                    </label>
                  ) : null}
                </div>
              )}
              {assignmentMode === "manual" && selectedRosterHasDuty ? (
                <label className={styles.overrideReason}>
                  Same-service override reason
                  <textarea
                    maxLength={500}
                    value={doubleDutyOverrideReason}
                    onChange={(event) =>
                      setDoubleDutyOverrideReason(event.target.value)
                    }
                    placeholder="Leave blank when the two roles are an approved compatible pair."
                  />
                </label>
              ) : null}
              {error ? <p role="alert" className={styles.inlineError}>{error}</p> : null}
              <button
                type="button"
                className={styles.primaryButton}
                disabled={
                  busy ||
                  (assignmentMode === "manual" && !selectedRosterId) ||
                  (assignmentMode === "auto" &&
                    (selectedAutoServiceIds.length === 0 ||
                      (autoMode === "auto_cast_lots" && castLotsSeed.trim().length === 0)))
                }
                onClick={performSave}
              >
                {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : null}
                {preview
                  ? "Continue to review"
                  : assignmentMode === "auto"
                    ? "Create automatic draft"
                    : `Save draft${manualBatch.length > 1 ? ` (${manualBatch.length} rows)` : ""}`}
                <ArrowRight aria-hidden="true" />
              </button>
              {!preview && assignmentMode === "manual" && error.toLowerCase().includes("unavailable") ? (
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={busy || !selectedRosterId}
                  onClick={() =>
                    onRequestException({
                      serviceId: selectedService.id,
                      dutyRoleId: selectedSlot.role.id,
                      rosterEntryId: selectedRosterId,
                      position: selectedSlot.position,
                    })
                  }
                >
                  Ask member to confirm this exception
                </button>
              ) : null}
            </>
          ) : details === "review" ? (
            <>
              <p>Quiet review</p>
              <h3>
                {preview
                  ? "Four duties are ready"
                  : publishPreview
                  ? `${publishPreview.assignmentCount} assignments are ready`
                  : "Check the Sheet revision"}
              </h3>
              <div className={styles.reviewLedger}>
                <span>
                  {preview
                    ? "No conflicts"
                    : slots.every((slot) => slot.assignment)
                    ? "All duties filled"
                    : `${slots.filter((slot) => !slot.assignment).length} open duties remain`}
                </span>
                <span>Roster confirmed</span>
                <span>
                  {preview
                    ? "Sheet revision current"
                    : publishPreview
                    ? `Sheet revision ${publishPreview.expectedRevision.slice(0, 12)}`
                    : "Preview required before publish"}
                </span>
              </div>
              {publishPreview ? (
                <div className={styles.autoAssignSummary}>
                  <strong>Affected services</strong>
                  {publishPreview.affectedServices.map((service) => (
                    <p key={service.id}>{service.serviceDate} · {service.name}</p>
                  ))}
                  {publishPreview.warningsRequireAcknowledgement ? (
                    <>
                    {publishPreview.unlinkedAssignees.map((assignee) => (
                      <div key={assignee.rosterEntryId} className={styles.reviewLedger}>
                        <span>{assignee.displayName} has no linked account</span>
                        <button type="button" onClick={() => onInviteUnlinked(assignee.rosterEntryId)}>
                          Create invitation
                        </button>
                      </div>
                    ))}
                    <label>
                      <input
                        type="checkbox"
                        checked={publishWarningAcknowledged}
                        onChange={(event) => setPublishWarningAcknowledged(event.target.checked)}
                      />
                      <span>
                        <strong>Publish with {publishPreview.gapCount} open duties and {publishPreview.unlinkedCount} unlinked names</strong>
                        <small>These warnings do not block publication. Invitations can be sent after review.</small>
                      </span>
                    </label>
                    </>
                  ) : null}
                </div>
              ) : null}
              {error ? <p role="alert" className={styles.inlineError}>{error}</p> : null}
              {preview ? (
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={() => onSelectScreen("success")}
                >
                  Publish service
                  <Send aria-hidden="true" />
                </button>
              ) : publishPreview ? (
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy || (publishPreview.warningsRequireAcknowledgement && !publishWarningAcknowledged)}
                  onClick={() => onPublish(publishWarningAcknowledged)}
                >
                  {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : null}
                  Publish {workspace.department.name}
                  <Send aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy}
                  onClick={onLoadReview}
                >
                  {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : null}
                  Verify with the Sheet
                  <RefreshCw aria-hidden="true" />
                </button>
              )}
            </>
          ) : details === "published" ? (
            <>
              <CheckCircle2 aria-hidden="true" />
              <p>Published</p>
              <h3>Members were alerted</h3>
              <span>The master Sheet and private schedule were verified together.</span>
            </>
          ) : (
            <>
              <p>Service note</p>
              <h3>
                {slots.filter((slot) => !slot.assignment).length === 1
                  ? "One measured decision"
                  : `${slots.filter((slot) => !slot.assignment).length} duties need attention`}
              </h3>
              <span>
                The timeline keeps service order visible while you fill only the
                duties your department owns.
              </span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={onLoadReview}
              >
                Preview review
              </button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
