"use client";

import { CheckCircle2, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import type {
  MatchWorshipFirebaseNamesToRosterResult,
  WorshipFirebaseReconciliation,
} from "@/lib/worship/reconciliation";
import styles from "@/components/worship/design/worship-directions.module.css";

const FIREBASE_MAPPINGS_ENDPOINT = "/api/worship/administration/firebase-mappings";

export function WorshipFirebaseMappings({
  busy,
  begin,
  fail,
  setBusy,
  setMessage,
}: {
  busy: boolean;
  begin: (message?: string) => void;
  fail: (reason: unknown, fallback: string) => void;
  setBusy: (busy: boolean) => void;
  setMessage: (message: string) => void;
}) {
  const [firebaseMappingsData, setFirebaseMappingsData] =
    useState<WorshipFirebaseReconciliation | null>(null);
  const [nameFilter, setNameFilter] = useState("");
  const [selectedUnresolvedLabel, setSelectedUnresolvedLabel] = useState("");
  const [resolveDepartmentId, setResolveDepartmentId] = useState("");
  const [resolveRosterEntryId, setResolveRosterEntryId] = useState("");
  const [resolveReason, setResolveReason] = useState("");
  const [revokeReasons, setRevokeReasons] = useState<Record<string, string>>({});

  const selectedDepartment = firebaseMappingsData?.departments.find(
    (department) => department.id === resolveDepartmentId,
  );

  const filteredUnresolved = useMemo(() => {
    if (!firebaseMappingsData?.unresolved) return [];
    const query = nameFilter.trim().toLowerCase();
    if (!query) return firebaseMappingsData.unresolved;
    return firebaseMappingsData.unresolved.filter((item) =>
      item.memberLabel.toLowerCase().includes(query),
    );
  }, [firebaseMappingsData, nameFilter]);

  async function matchFirebaseNamesToRoster() {
    begin("Matching names to the roster...");
    try {
      const result = await partnerFetch<MatchWorshipFirebaseNamesToRosterResult>(
        FIREBASE_MAPPINGS_ENDPOINT,
        { method: "POST", body: JSON.stringify({ action: "match_all" }) },
      );
      setMessage(
        `${result.matched} matched, ${result.alreadyMapped} already mapped, ${result.unmatched} found no roster entry.`,
      );
      const updated = await partnerFetch<WorshipFirebaseReconciliation>(
        FIREBASE_MAPPINGS_ENDPOINT,
      );
      setFirebaseMappingsData(updated);
    } catch (reason) {
      fail(reason, "Names could not be matched to the roster.");
    } finally {
      setBusy(false);
    }
  }

  async function loadFirebaseMappings() {
    begin("Loading unresolved Firebase names...");
    try {
      const data = await partnerFetch<WorshipFirebaseReconciliation>(
        FIREBASE_MAPPINGS_ENDPOINT,
      );
      setFirebaseMappingsData(data);
      setMessage("Firebase names and mappings loaded.");
    } catch (reason) {
      fail(reason, "Firebase names and mappings could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function resolveFirebaseName() {
    if (!selectedUnresolvedLabel || !resolveDepartmentId || !resolveRosterEntryId) {
      return;
    }
    begin("Resolving Firebase name mapping...");
    try {
      const payload: {
        action: "resolve";
        memberLabel: string;
        departmentId: string;
        rosterEntryId: string;
        reason?: string;
      } = {
        action: "resolve",
        memberLabel: selectedUnresolvedLabel,
        departmentId: resolveDepartmentId,
        rosterEntryId: resolveRosterEntryId,
      };
      if (resolveReason.trim()) {
        payload.reason = resolveReason.trim();
      }
      await partnerFetch(FIREBASE_MAPPINGS_ENDPOINT, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setSelectedUnresolvedLabel("");
      setResolveDepartmentId("");
      setResolveRosterEntryId("");
      setResolveReason("");
      const updated = await partnerFetch<WorshipFirebaseReconciliation>(
        FIREBASE_MAPPINGS_ENDPOINT,
      );
      setFirebaseMappingsData(updated);
      setMessage("Firebase name mapping resolved.");
    } catch (reason) {
      fail(reason, "The Firebase name could not be resolved.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeFirebaseMapping(mappingId: string, reason: string) {
    if (!reason.trim()) {
      return;
    }
    begin("Revoking Firebase name mapping...");
    try {
      await partnerFetch(FIREBASE_MAPPINGS_ENDPOINT, {
        method: "POST",
        body: JSON.stringify({
          action: "revoke",
          mappingId,
          reason: reason.trim(),
        }),
      });
      setRevokeReasons((prev) => {
        const next = { ...prev };
        delete next[mappingId];
        return next;
      });
      const updated = await partnerFetch<WorshipFirebaseReconciliation>(
        FIREBASE_MAPPINGS_ENDPOINT,
      );
      setFirebaseMappingsData(updated);
      setMessage("Firebase name mapping revoked.");
    } catch (reason) {
      fail(reason, "The Firebase name mapping could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
      <h3>Firebase name reconciliation</h3>
      <p className={styles.securityNote}>
        Firebase sends member names as text, a name has to be pointed at a
        roster entry in its own department before the schedule can be
        adopted, and this screen never creates an account, a module grant,
        or a roster entry.
      </p>
      <button
        type="button"
        className={styles.primaryButton}
        disabled={busy}
        onClick={() => void matchFirebaseNamesToRoster()}
      >
        <CheckCircle2 aria-hidden="true" />
        Match names to the roster
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void loadFirebaseMappings()}
      >
        <RefreshCw aria-hidden="true" />
        Load unresolved names
      </button>
      {firebaseMappingsData ? (
        <>
          <div className={styles.reviewFacts} role="status">
            <span>
              {firebaseMappingsData.openUnresolvedCount > 0
                ? `${firebaseMappingsData.openUnresolvedCount} name${firebaseMappingsData.openUnresolvedCount === 1 ? "" : "s"} still open. The Firebase to Vercel authority transition stays refused until this reaches 0.`
                : "0 names still open. The Firebase to Vercel authority transition gate is clear."}
            </span>
          </div>

          {firebaseMappingsData.unresolved.length > 0 ? (
            <>
              <input
                type="search"
                aria-label="Filter open names"
                placeholder="Filter open names"
                value={nameFilter}
                onChange={(event) => setNameFilter(event.target.value)}
                style={{
                  width: "100%",
                  minHeight: "44px",
                  padding: "8px 12px",
                  border: "1px solid var(--line)",
                  background: "var(--surface)",
                  color: "var(--ink)",
                  font: "inherit",
                  fontSize: "0.85rem",
                  borderRadius: "4px",
                }}
              />

              {filteredUnresolved.length === 0 ? (
                <p className={styles.securityNote} role="status">
                  No open names match the filter.
                </p>
              ) : (
                <div className={styles.rosterEditorList}>
                  {filteredUnresolved.map((item) => {
                    const isSelected = selectedUnresolvedLabel === item.memberLabel;
                    return (
                      <article
                        key={item.id}
                        style={
                          isSelected
                            ? {
                                backgroundColor: "color-mix(in srgb, var(--focus) 10%, transparent)",
                                outline: "2px solid var(--focus)",
                                borderRadius: "4px",
                                padding: "8px 6px",
                              }
                            : undefined
                        }
                      >
                        <span>{item.occurrenceCount}</span>
                        <div>
                          <strong>{item.memberLabel}</strong>
                          <small>
                            First seen {new Date(item.firstSeenAtMs).toLocaleString()} · last seen {new Date(item.lastSeenAtMs).toLocaleString()}
                          </small>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={isSelected}
                          style={
                            isSelected
                              ? {
                                  minHeight: "44px",
                                  minWidth: "44px",
                                  background: "var(--ink)",
                                  color: "var(--surface)",
                                }
                              : { minHeight: "44px", minWidth: "44px" }
                          }
                          onClick={() => {
                            setSelectedUnresolvedLabel(item.memberLabel);
                            setResolveDepartmentId("");
                            setResolveRosterEntryId("");
                          }}
                        >
                          {isSelected ? "Selected" : "Select"}
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}

              {selectedUnresolvedLabel ? (
                <div style={{ marginTop: "12px" }}>
                  <div className={styles.inlineFields}>
                    <label htmlFor="firebase-resolve-department">
                      Department for {selectedUnresolvedLabel}
                      <select
                        id="firebase-resolve-department"
                        value={resolveDepartmentId}
                        onChange={(event) => {
                          setResolveDepartmentId(event.target.value);
                          setResolveRosterEntryId("");
                        }}
                      >
                        <option value="">Choose a department</option>
                        {firebaseMappingsData.departments.map(
                          (department) => (
                            <option
                              key={department.id}
                              value={department.id}
                            >
                              {department.name}
                            </option>
                          ),
                        )}
                      </select>
                    </label>

                    <label htmlFor="firebase-resolve-roster-entry">
                      Roster entry for {selectedUnresolvedLabel}
                      <select
                        id="firebase-resolve-roster-entry"
                        value={resolveRosterEntryId}
                        disabled={!resolveDepartmentId}
                        onChange={(event) =>
                          setResolveRosterEntryId(event.target.value)
                        }
                      >
                        <option value="">Choose a roster entry</option>
                        {selectedDepartment?.rosterEntries.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.displayName}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label htmlFor="firebase-resolve-reason">
                      Resolution reason (optional)
                      <input
                        id="firebase-resolve-reason"
                        type="text"
                        value={resolveReason}
                        placeholder="e.g. Spelling variation in duty sheet"
                        onChange={(event) =>
                          setResolveReason(event.target.value)
                        }
                      />
                    </label>

                    <div style={{ display: "flex", alignItems: "flex-end" }}>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !selectedUnresolvedLabel ||
                          !resolveDepartmentId ||
                          !resolveRosterEntryId
                        }
                        style={{ width: "100%", minHeight: "44px" }}
                        onClick={() => void resolveFirebaseName()}
                      >
                        <CheckCircle2 aria-hidden="true" />
                        Resolve {selectedUnresolvedLabel}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <p className={styles.securityNote} role="status">
              No open unresolved names.
            </p>
          )}

          {firebaseMappingsData.mappings.length > 0 ? (
            <div className={styles.rosterEditorList}>
              {firebaseMappingsData.mappings.map((mapping) => {
                const reason = revokeReasons[mapping.id] ?? "";
                return (
                  <article key={mapping.id}>
                    <span>Map</span>
                    <div>
                      <strong>{mapping.memberLabel}</strong>
                      <small>
                        Department: {mapping.departmentName} · Roster entry: {mapping.rosterDisplayName}
                      </small>
                      <label
                        htmlFor={`firebase-revoke-reason-${mapping.id}`}
                      >
                        Revocation reason (required)
                        <input
                          id={`firebase-revoke-reason-${mapping.id}`}
                          type="text"
                          value={reason}
                          placeholder="e.g. Member transferred to another department"
                          style={{ minHeight: "44px" }}
                          onChange={(event) => {
                            const value = event.target.value;
                            setRevokeReasons((prev) => ({
                              ...prev,
                              [mapping.id]: value,
                            }));
                          }}
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={busy || !reason.trim()}
                      style={{ minHeight: "44px", minWidth: "44px" }}
                      onClick={() =>
                        void revokeFirebaseMapping(mapping.id, reason)
                      }
                    >
                      <Trash2 aria-hidden="true" />
                      Revoke mapping
                    </button>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className={styles.securityNote} role="status">
              No active Firebase mappings recorded yet.
            </p>
          )}
        </>
      ) : null}
    </section>
  );
}
