"use client";

import {
  ArrowLeft,
  CheckCircle2,
  FileUp,
  Link2,
  LoaderCircle,
  Music2,
  Plus,
  Save,
  Settings2,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";

import { WorshipAccessPanel } from "@/components/worship/WorshipAccessPanel";
import type { WorshipDepartmentWorkspace } from "@/components/worship/WorshipTimelineApp";
import { partnerFetch } from "@/lib/partner/client-http";
import { lasVegasLocalDateTimeToInstant } from "@/lib/worship/service-calendar";
import styles from "@/components/worship/design/worship-directions.module.css";

export type WorshipToolPanel = "roster" | "access" | "songs" | "settings";

type DepartmentSettings = {
  departmentId: string;
  defaultAssignmentMode: "manual" | "auto";
  autoAssignStrategy: "balanced" | "fixed" | "cast_lots";
  instructions: string;
};

type CsvPreview = {
  committed: false;
  preview: {
    valid: boolean;
    rows: Array<{
      row: number;
      displayName: string;
      memberTitle: string | null;
      fixedOrder: number | null;
    }>;
    errors: Array<{ row: number; message: string }>;
  };
};

type ResourceLink = {
  id: string;
  resourceType: "google_doc" | "google_sheet";
  label: string;
  url: string;
  createdAt: string;
};

type CompatiblePair = {
  firstRoleId: string;
  secondRoleId: string;
};

type AccommodationRecord = {
  id: string;
  rosterEntryId: string | null;
  departmentId: string | null;
  payload: {
    summary?: string;
    details?: string;
    limitations?: string[];
  };
  version: number;
  updatedAt: string;
};

type UnavailabilityRecord = {
  id: string;
  rosterEntryId: string;
  memberDisplayName: string;
  startsAt: string;
  endsAt: string;
  source: string;
  note: string | null;
  createdAt: string;
};

type SongPlan = {
  id: string;
  serviceId: string;
  presiderAssignmentId: string | null;
  state: "draft" | "finalized";
  suggestionMode: "manual" | "rules" | "ai";
  visibilityMode: "worship_team" | "custom";
  version: number;
  finalizedAt: string | null;
  items: Array<{
    id: string;
    position: number;
    songKey: string;
    songTitle: string;
    selectionSource: "manual" | "rules" | "ai";
  }>;
  visibility: Array<{
    id: string;
    subjectType: "department" | "duty_role" | "user";
    subjectId: string;
  }>;
};

function ToolHeader({
  icon: Icon,
  eyebrow,
  title,
  body,
  onClose,
}: {
  icon: typeof UsersRound;
  eyebrow: string;
  title: string;
  body: string;
  onClose: () => void;
}) {
  return (
    <header className={styles.toolHeader}>
      <button type="button" onClick={onClose}>
        <ArrowLeft aria-hidden="true" />
        Services
      </button>
      <div>
        <p>{eyebrow}</p>
        <h2>{title}</h2>
        <span>{body}</span>
      </div>
      <Icon aria-hidden="true" />
    </header>
  );
}

function Feedback({
  message,
  error,
}: {
  message: string;
  error: string;
}) {
  if (!message && !error) return null;
  return (
    <p
      role={error ? "alert" : "status"}
      className={error ? styles.toolError : styles.toolSuccess}
    >
      {error ? null : <CheckCircle2 aria-hidden="true" />}
      {error || message}
    </p>
  );
}

function RosterPanel({
  workspace,
  onClose,
  onWorkspaceChanged,
}: {
  workspace: WorshipDepartmentWorkspace;
  onClose: () => void;
  onWorkspaceChanged: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState("");
  const [fixedOrder, setFixedOrder] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [archiveConfirmId, setArchiveConfirmId] = useState<string | null>(null);
  const [csv, setCsv] = useState("displayName,memberTitle,fixedOrder\n");
  const [csvPreview, setCsvPreview] = useState<CsvPreview["preview"] | null>(null);
  const [accommodationRosterId, setAccommodationRosterId] = useState(
    workspace.roster[0]?.id ?? "",
  );
  const [accommodationSummary, setAccommodationSummary] = useState("");
  const [accommodationDetails, setAccommodationDetails] = useState("");
  const [editingAccommodationId, setEditingAccommodationId] =
    useState<string | null>(null);
  const [blockedRoleIds, setBlockedRoleIds] = useState<string[]>([]);
  const [accommodationScope, setAccommodationScope] = useState<
    "department" | "global"
  >("department");
  const [accommodations, setAccommodations] = useState<AccommodationRecord[]>([]);
  const [unavailability, setUnavailability] = useState<UnavailabilityRecord[]>([]);
  const [unavailableStartsAt, setUnavailableStartsAt] = useState("");
  const [unavailableEndsAt, setUnavailableEndsAt] = useState("");
  const [unavailableNote, setUnavailableNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const selectedRosterEntry = workspace.roster.find(
    (entry) => entry.id === accommodationRosterId,
  );

  useEffect(() => {
    let active = true;
    if (!accommodationRosterId) return () => {
      active = false;
    };
    const accommodationRequests = [
      partnerFetch<{ accommodations: AccommodationRecord[] }>(
        `/api/worship/accommodations?rosterEntryId=${encodeURIComponent(accommodationRosterId)}&departmentId=${encodeURIComponent(workspace.department.id)}`,
      ),
    ];
    if (selectedRosterEntry?.userId) {
      accommodationRequests.push(
        partnerFetch<{ accommodations: AccommodationRecord[] }>(
          `/api/worship/accommodations?subjectUserId=${encodeURIComponent(selectedRosterEntry.userId)}&authorizationDepartmentId=${encodeURIComponent(workspace.department.id)}`,
        ),
      );
    }
    Promise.all([
      Promise.all(accommodationRequests),
      partnerFetch<UnavailabilityRecord[]>(
        `/api/worship/unavailability?departmentId=${encodeURIComponent(workspace.department.id)}`,
      ),
    ])
      .then(([accommodationResults, unavailabilityResult]) => {
        if (active) {
          setAccommodations(
            accommodationResults.flatMap((result) => result.accommodations),
          );
          setUnavailability(unavailabilityResult);
        }
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Scheduling constraints could not be loaded.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [
    accommodationRosterId,
    selectedRosterEntry?.userId,
    workspace.department.id,
  ]);

  async function reloadConstraints() {
    if (!accommodationRosterId) return;
    const accommodationRequests = [
      partnerFetch<{ accommodations: AccommodationRecord[] }>(
        `/api/worship/accommodations?rosterEntryId=${encodeURIComponent(accommodationRosterId)}&departmentId=${encodeURIComponent(workspace.department.id)}`,
      ),
    ];
    if (selectedRosterEntry?.userId) {
      accommodationRequests.push(
        partnerFetch<{ accommodations: AccommodationRecord[] }>(
          `/api/worship/accommodations?subjectUserId=${encodeURIComponent(selectedRosterEntry.userId)}&authorizationDepartmentId=${encodeURIComponent(workspace.department.id)}`,
        ),
      );
    }
    const [accommodationResults, unavailabilityResult] = await Promise.all([
      Promise.all(accommodationRequests),
      partnerFetch<UnavailabilityRecord[]>(
        `/api/worship/unavailability?departmentId=${encodeURIComponent(workspace.department.id)}`,
      ),
    ]);
    setAccommodations(
      accommodationResults.flatMap((result) => result.accommodations),
    );
    setUnavailability(unavailabilityResult);
  }

  async function mutate(
    action: () => Promise<unknown>,
    successMessage: string,
  ) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await action();
      await onWorkspaceChanged();
      setMessage(successMessage);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The roster change could not be saved.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = {
      displayName: displayName.trim(),
      fixedOrder: fixedOrder.trim() ? Number(fixedOrder) : null,
    };
    const path = editingId
      ? `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/roster/${encodeURIComponent(editingId)}`
      : `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/roster`;
    const saved = await mutate(
      () =>
        partnerFetch(path, {
          method: editingId ? "PATCH" : "POST",
          body: JSON.stringify(body),
        }),
      editingId ? "Roster member updated." : "Roster member added.",
    );
    if (saved) {
      setDisplayName("");
      setFixedOrder("");
      setEditingId(null);
    }
  }

  async function archiveMember(rosterEntryId: string) {
    const archived = await mutate(
      () =>
        partnerFetch(
          `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/roster/${encodeURIComponent(rosterEntryId)}`,
          { method: "DELETE" },
        ),
      "Roster member archived. Existing history was preserved.",
    );
    if (archived) setArchiveConfirmId(null);
  }

  async function previewCsv() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<CsvPreview>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/roster/import`,
        {
          method: "POST",
          body: JSON.stringify({ csv, commit: false }),
        },
      );
      setCsvPreview(result.preview);
      setMessage(
        result.preview.valid
          ? `${result.preview.rows.length} roster rows are ready to import.`
          : "Correct the listed CSV rows before importing.",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The CSV could not be checked.");
    } finally {
      setBusy(false);
    }
  }

  async function commitCsv() {
    const imported = await mutate(
      () =>
        partnerFetch(
          `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/roster/import`,
          {
            method: "POST",
            body: JSON.stringify({ csv, commit: true }),
          },
        ),
      "Roster CSV imported. Roster confirmation is now required again.",
    );
    if (imported) {
      setCsv("displayName,memberTitle,fixedOrder\n");
      setCsvPreview(null);
    }
  }

  async function saveAccommodation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await mutate(
      () =>
        partnerFetch("/api/worship/accommodations", {
          method: "POST",
          body: JSON.stringify({
            id: editingAccommodationId,
            departmentId:
              accommodationScope === "department"
                ? workspace.department.id
                : null,
            subjectUserId:
              accommodationScope === "global"
                ? selectedRosterEntry?.userId
                : null,
            rosterEntryId:
              accommodationScope === "department"
                ? accommodationRosterId
                : null,
            authorizationDepartmentId: workspace.department.id,
            payload: {
              summary: accommodationSummary,
              details: accommodationDetails,
              limitations: blockedRoleIds.map(
                (roleId) => `role:${roleId}:blocked`,
              ),
            },
          }),
        }),
      "Encrypted accommodation saved.",
    );
    if (saved) {
      setAccommodationSummary("");
      setAccommodationDetails("");
      setEditingAccommodationId(null);
      setBlockedRoleIds([]);
      await reloadConstraints();
    }
  }

  async function archiveAccommodation(accommodationId: string) {
    const archived = await mutate(
      () =>
        partnerFetch(
          `/api/worship/accommodations/${encodeURIComponent(accommodationId)}?authorizationDepartmentId=${encodeURIComponent(workspace.department.id)}`,
          { method: "DELETE" },
        ),
      "Accommodation archived.",
    );
    if (archived) await reloadConstraints();
  }

  async function saveUnavailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await mutate(
      () =>
        partnerFetch("/api/worship/unavailability", {
          method: "POST",
          body: JSON.stringify({
            departmentId: workspace.department.id,
            rosterEntryId: accommodationRosterId,
            startsAt: lasVegasLocalDateTimeToInstant(
              unavailableStartsAt.slice(0, 10),
              unavailableStartsAt.slice(11, 16),
            ),
            endsAt: lasVegasLocalDateTimeToInstant(
              unavailableEndsAt.slice(0, 10),
              unavailableEndsAt.slice(11, 16),
            ),
            note: unavailableNote,
          }),
        }),
      "Unavailable time saved as a hard assignment block.",
    );
    if (saved) {
      setUnavailableStartsAt("");
      setUnavailableEndsAt("");
      setUnavailableNote("");
      await reloadConstraints();
    }
  }

  async function removeUnavailability(unavailableId: string) {
    const removed = await mutate(
      () =>
        partnerFetch(
          `/api/worship/unavailability/${encodeURIComponent(unavailableId)}`,
          { method: "DELETE" },
        ),
      "Unavailable time removed.",
    );
    if (removed) await reloadConstraints();
  }

  return (
    <div className={styles.toolWorkspace}>
      <ToolHeader
        icon={UsersRound}
        eyebrow={`${workspace.department.name} · revision ${workspace.department.rosterRevision}`}
        title="Roster stays beside every assignment."
        body="Add, update, archive, import, and record encrypted accommodations. Any roster change requires confirmation before the next assignment."
        onClose={onClose}
      />
      <Feedback message={message} error={error} />
      <div className={styles.toolColumns}>
        <section className={styles.toolCard}>
          <p>Current roster</p>
          <h3>{workspace.roster.length} active members</h3>
          <div className={styles.rosterEditorList}>
            {workspace.roster.map((entry, index) => (
              <article key={entry.id}>
                <span>{initials(entry.displayName)}</span>
                <div>
                  <strong>{entry.displayName}</strong>
                  <small>
                    Roster order {entry.fixedOrder ?? index + 1}
                  </small>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(entry.id);
                    setDisplayName(entry.displayName);
                    setFixedOrder(entry.fixedOrder?.toString() ?? "");
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={archiveConfirmId === entry.id ? styles.dangerButton : undefined}
                  onClick={() => {
                    if (archiveConfirmId === entry.id) {
                      void archiveMember(entry.id);
                    } else {
                      setArchiveConfirmId(entry.id);
                    }
                  }}
                >
                  {archiveConfirmId === entry.id ? "Confirm archive" : "Archive"}
                </button>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.toolCard}>
          <p>{editingId ? "Edit roster member" : "Add roster member"}</p>
          <h3>{editingId ? "Update the current record" : "Add one trusted name"}</h3>
          <form className={styles.toolForm} onSubmit={saveMember}>
            <label>
              Display name
              <input
                required
                minLength={2}
                maxLength={120}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </label>
            <label>
              Fixed roster order (optional)
              <input
                type="number"
                min={0}
                max={10_000}
                value={fixedOrder}
                onChange={(event) => setFixedOrder(event.target.value)}
              />
            </label>
            <div className={styles.toolActions}>
              <button type="submit" disabled={busy || displayName.trim().length < 2}>
                {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : <Plus aria-hidden="true" />}
                {editingId ? "Save changes" : "Add member"}
              </button>
              {editingId ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setDisplayName("");
                    setFixedOrder("");
                  }}
                >
                  Cancel edit
                </button>
              ) : null}
            </div>
          </form>
        </section>

        <section className={styles.toolCard}>
          <p>CSV import</p>
          <h3>Review before adding</h3>
          <div className={styles.toolForm}>
            <label>
              CSV rows
              <textarea
                value={csv}
                onChange={(event) => {
                  setCsv(event.target.value);
                  setCsvPreview(null);
                }}
              />
            </label>
            {csvPreview?.errors.length ? (
              <ul className={styles.csvErrors}>
                {csvPreview.errors.map((item) => (
                  <li key={`${item.row}:${item.message}`}>
                    Row {item.row}: {item.message}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className={styles.toolActions}>
              <button type="button" disabled={busy} onClick={() => void previewCsv()}>
                <FileUp aria-hidden="true" />
                Preview CSV
              </button>
              {csvPreview?.valid ? (
                <button type="button" disabled={busy} onClick={() => void commitCsv()}>
                  Import {csvPreview.rows.length}
                </button>
              ) : null}
            </div>
          </div>
        </section>

        <section className={styles.toolCard}>
          <p>Encrypted accommodation</p>
          <h3>Record only what scheduling needs</h3>
          <form className={styles.toolForm} onSubmit={saveAccommodation}>
            <label>
              Roster member
              <select
                value={accommodationRosterId}
                onChange={(event) => {
                  const nextId = event.target.value;
                  setAccommodationRosterId(nextId);
                  setEditingAccommodationId(null);
                  setAccommodationSummary("");
                  setAccommodationDetails("");
                  setBlockedRoleIds([]);
                  if (!workspace.roster.find((entry) => entry.id === nextId)?.userId) {
                    setAccommodationScope("department");
                  }
                }}
              >
                {workspace.roster.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Accommodation scope
              <select
                value={accommodationScope}
                onChange={(event) =>
                  setAccommodationScope(
                    event.target.value as "department" | "global",
                  )
                }
              >
                <option value="department">{workspace.department.name} only</option>
                <option value="global" disabled={!selectedRosterEntry?.userId}>
                  All departments
                </option>
              </select>
            </label>
            <label>
              Scheduling summary
              <input
                required
                maxLength={500}
                value={accommodationSummary}
                onChange={(event) => setAccommodationSummary(event.target.value)}
              />
            </label>
            <label>
              Private details
              <textarea
                maxLength={2_000}
                value={accommodationDetails}
                onChange={(event) => setAccommodationDetails(event.target.value)}
              />
            </label>
            <fieldset>
              <legend>Auto Assign limitations</legend>
              {workspace.roles.map((role) => (
                <label key={role.id} className={styles.radioChoice}>
                  <input
                    type="checkbox"
                    checked={blockedRoleIds.includes(role.id)}
                    onChange={() =>
                      setBlockedRoleIds((current) =>
                        current.includes(role.id)
                          ? current.filter((id) => id !== role.id)
                          : [...current, role.id],
                      )
                    }
                  />
                  <span>
                    <strong>Do not auto assign {role.name}</strong>
                    <small>Manual assignment still requires coordinator review.</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className={styles.securityNote}>
              <ShieldCheck aria-hidden="true" />
              Stored with versioned AES-256-GCM encryption.
            </p>
            <button
              type="submit"
              disabled={busy || !accommodationRosterId || !accommodationSummary.trim()}
            >
              <Save aria-hidden="true" />
              {editingAccommodationId
                ? "Update accommodation"
                : "Save accommodation"}
            </button>
          </form>
          <div className={styles.rosterEditorList}>
            {accommodations.map((record) => (
              <article key={record.id}>
                <span>
                  <ShieldCheck aria-hidden="true" />
                </span>
                <div>
                  <strong>{record.payload.summary ?? "Scheduling accommodation"}</strong>
                  <small>
                    {record.departmentId ? workspace.department.name : "All departments"}
                  </small>
                  {record.payload.details ? <small>{record.payload.details}</small> : null}
                </div>
                <div className={styles.toolActions}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditingAccommodationId(record.id);
                      setAccommodationScope(
                        record.departmentId ? "department" : "global",
                      );
                      setAccommodationSummary(record.payload.summary ?? "");
                      setAccommodationDetails(record.payload.details ?? "");
                      setBlockedRoleIds(
                        (record.payload.limitations ?? []).flatMap(
                          (limitation) => {
                            const match = /^role:([^:]+):blocked$/.exec(
                              limitation,
                            );
                            return match ? [match[1]] : [];
                          },
                        ),
                      );
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void archiveAccommodation(record.id)}
                  >
                    Archive
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.toolCard}>
          <p>Hard availability block</p>
          <h3>Protect a member’s unavailable time</h3>
          <form className={styles.toolForm} onSubmit={saveUnavailability}>
            <label>
                Unavailable from (Las Vegas time)
              <input
                type="datetime-local"
                required
                value={unavailableStartsAt}
                onChange={(event) => setUnavailableStartsAt(event.target.value)}
              />
            </label>
            <label>
                Available again (Las Vegas time)
              <input
                type="datetime-local"
                required
                value={unavailableEndsAt}
                onChange={(event) => setUnavailableEndsAt(event.target.value)}
              />
            </label>
            <label>
              Private note (optional)
              <textarea
                maxLength={500}
                value={unavailableNote}
                onChange={(event) => setUnavailableNote(event.target.value)}
              />
            </label>
            <button
              type="submit"
              disabled={
                busy ||
                !accommodationRosterId ||
                !unavailableStartsAt ||
                !unavailableEndsAt ||
                new Date(unavailableEndsAt).getTime() <=
                  new Date(unavailableStartsAt).getTime()
              }
            >
              <Save aria-hidden="true" />
              Save hard block
            </button>
          </form>
          <div className={styles.rosterEditorList}>
            {unavailability
              .filter((record) => record.rosterEntryId === accommodationRosterId)
              .map((record) => (
                <article key={record.id}>
                  <span>
                    <ShieldCheck aria-hidden="true" />
                  </span>
                  <div>
                    <strong>
                      {new Date(record.startsAt).toLocaleString()} –{" "}
                      {new Date(record.endsAt).toLocaleString()}
                    </strong>
                    {record.note ? <small>{record.note}</small> : null}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeUnavailability(record.id)}
                  >
                    Remove
                  </button>
                </article>
              ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function SettingsPanel({
  workspace,
  onClose,
  onWorkspaceChanged,
}: {
  workspace: WorshipDepartmentWorkspace;
  onClose: () => void;
  onWorkspaceChanged: () => Promise<void>;
}) {
  const [settings, setSettings] = useState<DepartmentSettings>({
    departmentId: workspace.department.id,
    defaultAssignmentMode:
      workspace.department.defaultAssignmentMode === "auto" ? "auto" : "manual",
    autoAssignStrategy:
      workspace.department.autoAssignStrategy === "fixed" ||
      workspace.department.autoAssignStrategy === "cast_lots"
        ? workspace.department.autoAssignStrategy
        : "balanced",
    instructions: "",
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [resourceLinks, setResourceLinks] = useState<ResourceLink[]>([]);
  const [resourceLabel, setResourceLabel] = useState("");
  const [resourceUrl, setResourceUrl] = useState("");
  const [compatiblePairs, setCompatiblePairs] = useState<CompatiblePair[]>([]);
  const [firstCompatibleRoleId, setFirstCompatibleRoleId] = useState(
    workspace.roles[0]?.id ?? "",
  );
  const [secondCompatibleRoleId, setSecondCompatibleRoleId] = useState(
    workspace.roles[1]?.id ?? "",
  );

  useEffect(() => {
    let active = true;
    Promise.all([
      partnerFetch<DepartmentSettings>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/settings`,
      ),
      partnerFetch<ResourceLink[]>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/resource-links`,
      ),
      partnerFetch<CompatiblePair[]>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/compatible-roles`,
      ),
    ])
      .then(([settingsResult, resourceResult, pairResult]) => {
        if (active) {
          setSettings(settingsResult);
          setResourceLinks(resourceResult);
          setCompatiblePairs(pairResult);
        }
      })
      .catch((reason) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Settings could not be loaded.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspace.department.id]);

  async function reloadResourceLinks() {
    setResourceLinks(
      await partnerFetch<ResourceLink[]>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/resource-links`,
      ),
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<DepartmentSettings>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/settings`,
        {
          method: "PUT",
          body: JSON.stringify(settings),
        },
      );
      setSettings(result);
      await onWorkspaceChanged();
      setMessage("Department settings and encrypted instructions saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Settings could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function addResourceLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/resource-links`,
        {
          method: "POST",
          body: JSON.stringify({ label: resourceLabel, url: resourceUrl }),
        },
      );
      setResourceLabel("");
      setResourceUrl("");
      await reloadResourceLinks();
      setMessage("Department Google link saved. The app stores the link only and never parses it.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The Google link could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function removeResourceLink(resourceId: string) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch(
        `/api/worship/resource-links/${encodeURIComponent(resourceId)}`,
        { method: "DELETE" },
      );
      await reloadResourceLinks();
      setMessage("Department link archived.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The Google link could not be archived.");
    } finally {
      setBusy(false);
    }
  }

  function addCompatiblePair() {
    if (
      !firstCompatibleRoleId ||
      !secondCompatibleRoleId ||
      firstCompatibleRoleId === secondCompatibleRoleId
    ) {
      setError("Choose two different duty roles.");
      return;
    }
    const pair =
      firstCompatibleRoleId < secondCompatibleRoleId
        ? {
            firstRoleId: firstCompatibleRoleId,
            secondRoleId: secondCompatibleRoleId,
          }
        : {
            firstRoleId: secondCompatibleRoleId,
            secondRoleId: firstCompatibleRoleId,
          };
    setCompatiblePairs((current) =>
      current.some(
        (candidate) =>
          candidate.firstRoleId === pair.firstRoleId &&
          candidate.secondRoleId === pair.secondRoleId,
      )
        ? current
        : [...current, pair],
    );
    setError("");
  }

  async function saveCompatiblePairs() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<{
        departmentId: string;
        pairs: CompatiblePair[];
      }>(
        `/api/worship/departments/${encodeURIComponent(workspace.department.id)}/compatible-roles`,
        {
          method: "PUT",
          body: JSON.stringify({ pairs: compatiblePairs }),
        },
      );
      setCompatiblePairs(result.pairs);
      setMessage("Compatible same-service duty pairs saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Compatible roles could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.toolWorkspace}>
      <ToolHeader
        icon={Settings2}
        eyebrow={`${workspace.department.name} · coordinator settings`}
        title="Manual stays the safe starting point."
        body="Auto Assign can open by default only when this department chooses it. Every generated result remains an unpublished draft."
        onClose={onClose}
      />
      <Feedback message={message} error={error} />
      <div className={styles.toolColumns}>
        <section className={styles.toolCard}>
          {loading ? (
            <p className={styles.securityNote}>
              <LoaderCircle className={styles.spinner} aria-hidden="true" />
              Loading encrypted instructions
            </p>
          ) : (
          <form className={styles.toolForm} onSubmit={save}>
            <fieldset>
              <legend>Default assignment screen</legend>
              <label className={styles.radioChoice}>
                <input
                  type="radio"
                  name="default-assignment-mode"
                  checked={settings.defaultAssignmentMode === "manual"}
                  onChange={() =>
                    setSettings((current) => ({
                      ...current,
                      defaultAssignmentMode: "manual",
                    }))
                  }
                />
                <span>
                  <strong>Manual</strong>
                  <small>Choose each member yourself. This is the recommended default.</small>
                </span>
              </label>
              <label className={styles.radioChoice}>
                <input
                  type="radio"
                  name="default-assignment-mode"
                  checked={settings.defaultAssignmentMode === "auto"}
                  onChange={() =>
                    setSettings((current) => ({
                      ...current,
                      defaultAssignmentMode: "auto",
                    }))
                  }
                />
                <span>
                  <strong>Auto Assign</strong>
                  <small>Open the draft generator first; never publish automatically.</small>
                </span>
              </label>
            </fieldset>
            <label>
              Auto Assign strategy
              <select
                value={settings.autoAssignStrategy}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    autoAssignStrategy: event.target.value as DepartmentSettings["autoAssignStrategy"],
                  }))
                }
              >
                <option value="balanced">Balanced rotation</option>
                <option value="fixed">Fixed roster order</option>
                <option value="cast_lots">Auditable Cast Lots</option>
              </select>
            </label>
            <label>
              Department scheduling instructions
              <textarea
                maxLength={8_000}
                value={settings.instructions}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    instructions: event.target.value,
                  }))
                }
                placeholder="Write the rules a coordinator should follow for this department."
              />
            </label>
            <p className={styles.securityNote}>
              <ShieldCheck aria-hidden="true" />
              Instructions are encrypted and only authorized coordinators can open them.
            </p>
            <button type="submit" disabled={busy}>
              {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : <Save aria-hidden="true" />}
              Save settings
            </button>
          </form>
          )}
        </section>

        <section className={styles.toolCard}>
          <p>Department Google links</p>
          <h3>Share a Doc or Sheet without importing it</h3>
          <form className={styles.toolForm} onSubmit={addResourceLink}>
            <label>
              Link label
              <input
                required
                minLength={2}
                maxLength={100}
                value={resourceLabel}
                onChange={(event) => setResourceLabel(event.target.value)}
              />
            </label>
            <label>
              Google Docs, Sheets, or Drive URL
              <input
                required
                type="url"
                value={resourceUrl}
                onChange={(event) => setResourceUrl(event.target.value)}
                placeholder="https://docs.google.com/..."
              />
            </label>
            <p className={styles.securityNote}>
              <ShieldCheck aria-hidden="true" />
              Stored as a link only. The app never reads or parses the linked file.
            </p>
            <button type="submit" disabled={busy}>
              <Link2 aria-hidden="true" />
              Add department link
            </button>
          </form>
          <div className={styles.rosterEditorList}>
            {resourceLinks.map((resource) => (
              <article key={resource.id}>
                <span>
                  <Link2 aria-hidden="true" />
                </span>
                <div>
                  <strong>{resource.label}</strong>
                  <small>
                    {resource.resourceType === "google_sheet" ? "Google Sheet" : "Google Doc"}
                  </small>
                </div>
                <a href={resource.url} target="_blank" rel="noreferrer">
                  Open
                </a>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void removeResourceLink(resource.id)}
                >
                  Archive
                </button>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.toolCard}>
          <p>Compatible same-service duties</p>
          <h3>Allow only reviewed role combinations</h3>
          <div className={styles.toolForm}>
            <div className={styles.inlineFields}>
              <label>
                First duty
                <select
                  value={firstCompatibleRoleId}
                  onChange={(event) => setFirstCompatibleRoleId(event.target.value)}
                >
                  {workspace.roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Second duty
                <select
                  value={secondCompatibleRoleId}
                  onChange={(event) => setSecondCompatibleRoleId(event.target.value)}
                >
                  {workspace.roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              disabled={busy || workspace.roles.length < 2}
              onClick={addCompatiblePair}
            >
              <Plus aria-hidden="true" />
              Add compatible pair
            </button>
            <div className={styles.rosterEditorList}>
              {compatiblePairs.map((pair) => (
                <article key={`${pair.firstRoleId}:${pair.secondRoleId}`}>
                  <span>2</span>
                  <div>
                    <strong>
                      {workspace.roles.find((role) => role.id === pair.firstRoleId)?.name} +{" "}
                      {workspace.roles.find((role) => role.id === pair.secondRoleId)?.name}
                    </strong>
                    <small>May be assigned to one person in the same service</small>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCompatiblePairs((current) =>
                        current.filter(
                          (candidate) =>
                            candidate.firstRoleId !== pair.firstRoleId ||
                            candidate.secondRoleId !== pair.secondRoleId,
                        ),
                      )
                    }
                  >
                    Remove
                  </button>
                </article>
              ))}
            </div>
            <button type="button" disabled={busy} onClick={() => void saveCompatiblePairs()}>
              <Save aria-hidden="true" />
              Save compatible pairs
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

export function WorshipSongPlansPanel({
  workspace,
  canManageOrganization,
  isCoordinator = true,
  onClose,
}: {
  workspace: WorshipDepartmentWorkspace;
  canManageOrganization: boolean;
  isCoordinator?: boolean;
  onClose: () => void;
}) {
  const [serviceId, setServiceId] = useState(workspace.services[0]?.id ?? "");
  const [plan, setPlan] = useState<SongPlan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [songs, setSongs] = useState("");
  const [suggestedSongKeys, setSuggestedSongKeys] = useState<
    Record<string, string>
  >({});
  const [suggestionMode, setSuggestionMode] = useState<"manual" | "rules" | "ai">("manual");
  const [correctionReason, setCorrectionReason] = useState("");
  const [visibilityMode, setVisibilityMode] = useState<"worship_team" | "custom">(
    "worship_team",
  );
  const [visibilityGrants, setVisibilityGrants] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const presiderRoleIds = new Set(
    workspace.roles.filter((role) => role.isPresider).map((role) => role.id),
  );
  const presiderAssignment = workspace.assignments.find(
    (assignment) =>
      assignment.serviceId === serviceId &&
      presiderRoleIds.has(assignment.dutyRoleId) &&
      !["cancelled", "replaced"].includes(assignment.state),
  );

  async function loadPlan(nextServiceId = serviceId) {
    if (!nextServiceId) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<SongPlan | null>(
        `/api/worship/song-plans/${encodeURIComponent(nextServiceId)}`,
      );
      setPlan(result);
      setSongs(result?.items.map((item) => item.songTitle).join("\n") ?? "");
      setSuggestedSongKeys(
        Object.fromEntries(
          result?.items.map((item) => [item.songTitle, item.songKey]) ?? [],
        ),
      );
      setSuggestionMode(result?.suggestionMode ?? "manual");
      setVisibilityMode(result?.visibilityMode ?? "worship_team");
      setVisibilityGrants(
        result?.visibility.map(
          (grant) => `${grant.subjectType}:${grant.subjectId}`,
        ) ?? [],
      );
      setLoaded(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The song plan could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  const songItems = useMemo(
    () =>
      songs
        .split("\n")
        .map((title) => title.trim())
        .filter(Boolean)
        .slice(0, 20)
        .map((title, index) => ({
          songKey: `song-${index + 1}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80)}`,
          ...(suggestedSongKeys[title]
            ? { songKey: suggestedSongKeys[title] }
            : {}),
          songTitle: title,
          selectionSource: suggestionMode,
        })),
    [songs, suggestedSongKeys, suggestionMode],
  );

  async function loadSuggestions() {
    if (!serviceId || suggestionMode === "manual") return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<{
        modeUsed: "rules";
        available: boolean;
        message: string;
        suggestions: Array<{
          songKey: string;
          songTitle: string;
          category: string;
          reason: string;
        }>;
      }>(
        `/api/worship/song-plans/${encodeURIComponent(serviceId)}/suggestions`,
        {
          method: "POST",
          body: JSON.stringify({ mode: suggestionMode, count: 5 }),
        },
      );
      setSongs(result.suggestions.map((song) => song.songTitle).join("\n"));
      setSuggestedSongKeys(
        Object.fromEntries(
          result.suggestions.map((song) => [song.songTitle, song.songKey]),
        ),
      );
      setSuggestionMode(result.modeUsed);
      setMessage(result.message);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Song suggestions are unavailable. Manual selection still works.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function savePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!serviceId || (!plan && !presiderAssignment)) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<SongPlan>(
        `/api/worship/song-plans/${encodeURIComponent(serviceId)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            presiderAssignmentId: plan?.presiderAssignmentId ?? presiderAssignment?.id,
            expectedVersion: plan?.version,
            suggestionMode,
            items: songItems,
            correctionReason: isCoordinator ? correctionReason : undefined,
          }),
        },
      );
      setPlan(result);
      setLoaded(true);
      setMessage("Song plan draft saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The song plan could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function changePlanState(action: "finalize" | "reopen") {
    if (!plan) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<{
        id: string;
        serviceId: string;
        state: "draft" | "finalized";
        version: number;
      }>(
        `/api/worship/song-plans/${encodeURIComponent(serviceId)}/${action}`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedVersion: plan.version,
            correctionReason: isCoordinator ? correctionReason : undefined,
          }),
        },
      );
      setPlan({ ...plan, state: result.state, version: result.version });
      setMessage(action === "finalize" ? "Song plan finalized." : "Song plan reopened for editing.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The song plan state could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  function toggleVisibilityGrant(value: string) {
    setVisibilityGrants((current) =>
      current.includes(value)
        ? current.filter((candidate) => candidate !== value)
        : [...current, value],
    );
  }

  async function saveVisibility() {
    if (!plan || !canManageOrganization) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await partnerFetch<{
        visibilityMode: "worship_team" | "custom";
        version: number;
      }>(
        `/api/worship/song-plans/${encodeURIComponent(serviceId)}/visibility`,
        {
          method: "PUT",
          body: JSON.stringify({
            visibilityMode,
            grants:
              visibilityMode === "custom"
                ? visibilityGrants.map((value) => {
                    const [subjectType, subjectId] = value.split(":");
                    return { subjectType, subjectId };
                  })
                : [],
          }),
        },
      );
      setPlan({ ...plan, visibilityMode: result.visibilityMode, version: result.version });
      setMessage("Song-plan visibility saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Song-plan visibility could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.toolWorkspace}>
      <ToolHeader
        icon={Music2}
        eyebrow="Presider workspace"
        title="The song plan reopens where it was left."
        body={
          isCoordinator
            ? "The assigned Presider owns finalization. Coordinators can assist with a recorded reason; saving never publishes the duty schedule."
            : "As the assigned Presider, you can save, finalize, and reopen this plan without changing the published duty schedule."
        }
        onClose={onClose}
      />
      <Feedback message={message} error={error} />
      <section className={`${styles.toolCard} ${styles.settingsCard}`}>
        <div className={styles.toolForm}>
          <label>
            Service
            <select
              value={serviceId}
              onChange={(event) => {
                setServiceId(event.target.value);
                setLoaded(false);
                setPlan(null);
                setSongs("");
                setSuggestedSongKeys({});
              }}
            >
              {workspace.services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.serviceDate} · {service.name}
                </option>
              ))}
            </select>
          </label>
          {!loaded ? (
            <button type="button" disabled={busy || !serviceId} onClick={() => void loadPlan()}>
              {busy ? <LoaderCircle className={styles.spinner} aria-hidden="true" /> : <Music2 aria-hidden="true" />}
              Open song plan
            </button>
          ) : (
            <form className={styles.toolForm} onSubmit={savePlan}>
              <label>
                Selection source
                <select
                  value={suggestionMode}
                  onChange={(event) =>
                    setSuggestionMode(event.target.value as "manual" | "rules" | "ai")
                  }
                  disabled={plan?.state === "finalized"}
                >
                  <option value="manual">Manual selection</option>
                  <option value="rules">Rule-based selection</option>
                  <option value="ai">AI-assisted selection</option>
                </select>
              </label>
              {suggestionMode !== "manual" ? (
                <button
                  type="button"
                  disabled={busy || plan?.state === "finalized"}
                  onClick={() => void loadSuggestions()}
                >
                  {suggestionMode === "ai"
                    ? "Try AI assistance"
                    : "Suggest least-used songs"}
                </button>
              ) : null}
              <p className={styles.securityNote}>
                This records how each song was selected. If suggestions are unavailable,
                enter songs manually; suggestion services never block saving.
              </p>
              <label>
                Songs, one per line
                <textarea
                  value={songs}
                  onChange={(event) => setSongs(event.target.value)}
                  disabled={plan?.state === "finalized"}
                  placeholder={"Opening song\nSecond song\nClosing song"}
                />
              </label>
              {isCoordinator ? (
                <label>
                  Coordinator assistance reason
                  <input
                    value={correctionReason}
                    onChange={(event) => setCorrectionReason(event.target.value)}
                    maxLength={500}
                    placeholder="Required when assisting the assigned Presider"
                  />
                </label>
              ) : null}
              <p className={styles.securityNote}>
                {plan?.state === "finalized"
                  ? `Finalized · version ${plan.version}`
                  : `${songItems.length} songs · draft version ${plan?.version ?? 0}`}
              </p>
              <div className={styles.toolActions}>
                {plan?.state !== "finalized" ? (
                  <>
                    <button type="submit" disabled={busy || songItems.length === 0}>
                      <Save aria-hidden="true" />
                      Save draft
                    </button>
                    {plan ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void changePlanState("finalize")}
                      >
                        Finalize plan
                      </button>
                    ) : null}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void changePlanState("reopen")}
                  >
                    Reopen plan
                  </button>
                )}
              </div>
              {canManageOrganization && plan ? (
                <fieldset>
                  <legend>Song-plan visibility</legend>
                  <label className={styles.radioChoice}>
                    <input
                      type="radio"
                      name="song-plan-visibility"
                      checked={visibilityMode === "worship_team"}
                      onChange={() => setVisibilityMode("worship_team")}
                    />
                    <span>
                      <strong>Worship team</strong>
                      <small>All active Worship department members.</small>
                    </span>
                  </label>
                  <label className={styles.radioChoice}>
                    <input
                      type="radio"
                      name="song-plan-visibility"
                      checked={visibilityMode === "custom"}
                      onChange={() => setVisibilityMode("custom")}
                    />
                    <span>
                      <strong>Selected access</strong>
                      <small>Only checked departments, roles, or accounts.</small>
                    </span>
                  </label>
                  {visibilityMode === "custom" ? (
                    <div className={styles.visibilityChoices}>
                      <label>
                        <input
                          type="checkbox"
                          checked={visibilityGrants.includes(
                            `department:${workspace.department.id}`,
                          )}
                          onChange={() =>
                            toggleVisibilityGrant(
                              `department:${workspace.department.id}`,
                            )
                          }
                        />
                        {workspace.department.name} department
                      </label>
                      {workspace.roles.map((role) => (
                        <label key={role.id}>
                          <input
                            type="checkbox"
                            checked={visibilityGrants.includes(`duty_role:${role.id}`)}
                            onChange={() =>
                              toggleVisibilityGrant(`duty_role:${role.id}`)
                            }
                          />
                          Assigned {role.name}
                        </label>
                      ))}
                      {workspace.roster
                        .filter((entry) => entry.userId)
                        .map((entry) => (
                          <label key={entry.id}>
                            <input
                              type="checkbox"
                              checked={visibilityGrants.includes(`user:${entry.userId}`)}
                              onChange={() =>
                                toggleVisibilityGrant(`user:${entry.userId}`)
                              }
                            />
                            {entry.displayName}
                          </label>
                        ))}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    disabled={
                      busy ||
                      (visibilityMode === "custom" && visibilityGrants.length === 0)
                    }
                    onClick={() => void saveVisibility()}
                  >
                    Save visibility
                  </button>
                </fieldset>
              ) : null}
              {!plan && !presiderAssignment ? (
                <p className={styles.toolError}>
                  Assign a Presider to this service before creating its song plan.
                </p>
              ) : null}
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

function initials(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

export function WorshipCoordinatorTools({
  panel,
  workspace,
  canManageOrganization,
  onClose,
  onWorkspaceChanged,
}: {
  panel: WorshipToolPanel;
  workspace: WorshipDepartmentWorkspace;
  canManageOrganization: boolean;
  onClose: () => void;
  onWorkspaceChanged: () => Promise<void>;
}) {
  if (panel === "roster") {
    return (
      <RosterPanel
        workspace={workspace}
        onClose={onClose}
        onWorkspaceChanged={onWorkspaceChanged}
      />
    );
  }
  if (panel === "settings") {
    return (
      <SettingsPanel
        workspace={workspace}
        onClose={onClose}
        onWorkspaceChanged={onWorkspaceChanged}
      />
    );
  }
  if (panel === "access") {
    return (
      <WorshipAccessPanel
        workspace={workspace}
        canManageOrganization={canManageOrganization}
        onClose={onClose}
        onWorkspaceChanged={onWorkspaceChanged}
      />
    );
  }
  return (
    <WorshipSongPlansPanel
      workspace={workspace}
      canManageOrganization={canManageOrganization}
      onClose={onClose}
    />
  );
}
