"use client";

import {
  ArrowLeft,
  CalendarOff,
  CheckCircle2,
  LoaderCircle,
  Save,
  Trash2,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";

import { partnerFetch } from "@/lib/partner/client-http";
import { lasVegasLocalDateTimeToInstant } from "@/lib/worship/service-calendar";
import type {
  WorshipOwnRosterEntry,
  WorshipUnavailabilityOverrideOption,
} from "@/lib/worship/types";
import styles from "@/components/worship/design/worship-directions.module.css";

type Unavailability = {
  id: string;
  rosterEntryId: string;
  memberDisplayName: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  recurrence: "none" | "weekly";
  recurrenceEndsOn: string | null;
  source: string;
  note: string | null;
  createdAt: string;
};

type OverlappingDuty = {
  assignmentId: string;
  serviceId: string;
  serviceDate: string;
  serviceName: string;
  localStartTime: string;
  roleName: string;
  changeRequestPending?: boolean;
};

function dateTime(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Los_Angeles",
  }).format(new Date(value));
}

export function WorshipAvailabilityPanel({
  rosterEntries,
  overrideOptions,
  onClose,
  localOnly = false,
}: {
  rosterEntries: WorshipOwnRosterEntry[];
  overrideOptions: WorshipUnavailabilityOverrideOption[];
  onClose: () => void;
  localOnly?: boolean;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const selected = rosterEntries[selectedIndex];
  const [items, setItems] = useState<Unavailability[]>([]);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState("00:00");
  const [endTime, setEndTime] = useState("23:59");
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const [repeatEndsOn, setRepeatEndsOn] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(Boolean(selected));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmedOverrides, setConfirmedOverrides] = useState<string[]>([]);
  const [overlaps, setOverlaps] = useState<OverlappingDuty[]>([]);
  const [requestedAssignments, setRequestedAssignments] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!selected) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      if (localOnly) {
        const saved = window.localStorage.getItem("lvzion:worship-preview:availability");
        setItems(saved ? JSON.parse(saved) as Unavailability[] : []);
        setLoading(false);
        return;
      }
      setItems(
        await partnerFetch<Unavailability[]>(
          `/api/worship/unavailability?departmentId=${encodeURIComponent(selected.departmentId)}`,
        ),
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Your unavailable dates could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [localOnly, selected]);

  useEffect(() => {
    let active = true;
    if (!selected) return () => {
      active = false;
    };
    if (localOnly) {
      const saved = window.localStorage.getItem("lvzion:worship-preview:availability");
      const timer = window.setTimeout(() => {
        if (active) {
          setItems(saved ? JSON.parse(saved) as Unavailability[] : []);
          setLoading(false);
        }
      }, 0);
      return () => { active = false; window.clearTimeout(timer); };
    }
    partnerFetch<Unavailability[]>(
      `/api/worship/unavailability?departmentId=${encodeURIComponent(selected.departmentId)}`,
    )
      .then((result) => {
        if (active) setItems(result);
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Your unavailable dates could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [localOnly, selected]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const startsAt = lasVegasLocalDateTimeToInstant(startDate, allDay ? "00:00" : startTime);
      const endsAt = lasVegasLocalDateTimeToInstant(endDate, allDay ? "23:59" : endTime);
      const payload = {
        departmentId: selected.departmentId,
        rosterEntryId: selected.rosterEntryId,
        startsAt,
        endsAt,
        allDay,
        recurrence: repeatWeekly ? "weekly" : "none",
        recurrenceEndsOn: repeatWeekly ? repeatEndsOn : null,
        note,
      };
      let result: { id: string; overlappingAssignments?: OverlappingDuty[] };
      if (localOnly) {
        result = { id: `preview-${Date.now()}`, overlappingAssignments: [] };
        const item: Unavailability = {
          id: result.id,
          rosterEntryId: selected.rosterEntryId,
          memberDisplayName: "Sample Member A",
          startsAt,
          endsAt,
          allDay,
          recurrence: repeatWeekly ? "weekly" : "none",
          recurrenceEndsOn: repeatWeekly ? repeatEndsOn : null,
          source: "member",
          note: note || null,
          createdAt: new Date().toISOString(),
        };
        const next = [...items, item];
        window.localStorage.setItem("lvzion:worship-preview:availability", JSON.stringify(next));
        setItems(next);
      } else {
        result = await partnerFetch("/api/worship/unavailability", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        await load();
      }
      setOverlaps(result.overlappingAssignments ?? []);
      setStartDate("");
      setEndDate("");
      setRepeatEndsOn("");
      setNote("");
      setMessage(result.overlappingAssignments?.length
        ? "Unavailable time saved. Your published duty remains active until a coordinator verifies and republishes a replacement."
        : "Unavailable dates saved. Auto Assign will treat them as a hard block.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Your unavailable time could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (localOnly) {
        const next = items.filter((item) => item.id !== id);
        window.localStorage.setItem("lvzion:worship-preview:availability", JSON.stringify(next));
        setItems(next);
      } else {
        await partnerFetch(
          `/api/worship/unavailability/${encodeURIComponent(id)}`,
          { method: "DELETE" },
        );
        await load();
      }
      setMessage("Unavailable time removed.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Your unavailable time could not be removed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function requestChange(overlap: OverlappingDuty) {
    setBusy(true);
    setError("");
    try {
      if (!localOnly) {
        await partnerFetch(
          `/api/worship/assignments/${encodeURIComponent(overlap.assignmentId)}/change-request`,
          {
            method: "POST",
            body: JSON.stringify({ category: "unavailable", note: "" }),
          },
        );
      }
      setRequestedAssignments((current) => [...new Set([...current, overlap.assignmentId])]);
      setMessage("Change request sent. The original duty remains active until a verified replacement is published.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The change request could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmOverride(option: WorshipUnavailabilityOverrideOption) {
    const key = `${option.serviceId}:${option.dutyRoleId}:${option.position}`;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (!localOnly) {
        await partnerFetch("/api/worship/unavailability-overrides", {
          method: "POST",
          body: JSON.stringify({
            requestId: option.requestId,
          }),
        });
      }
      setConfirmedOverrides((current) =>
        current.includes(key) ? current : [...current, key],
      );
      setMessage(
        "Duty exception confirmed. Your coordinator can now retry this exact assignment.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The duty exception could not be confirmed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.toolWorkspace}>
      <header className={styles.toolHeader}>
        <button type="button" onClick={onClose}>
          <ArrowLeft aria-hidden="true" />
          Schedule
        </button>
        <div>
          <p>Member availability</p>
          <h2>Block dates before assignments are prepared.</h2>
          <span>
            Coordinators can see the scheduling window. Private notes remain
            encrypted and lock-screen alerts never reveal them.
          </span>
        </div>
        <CalendarOff aria-hidden="true" />
      </header>

      {error ? (
        <p role="alert" className={styles.toolError}>
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          {message}
        </p>
      ) : null}

      {!selected ? (
        <section className={styles.toolCard}>
          <p>Roster connection needed</p>
          <h3>Ask your coordinator to invite your account from your roster name.</h3>
          <span>
            Once the account and roster are linked, you can record unavailable
            dates here.
          </span>
        </section>
      ) : (
        <div className={styles.toolColumns}>
          <section className={styles.toolCard}>
            <p>New unavailable time</p>
            <h3>{selected.departmentName}</h3>
            <form className={styles.toolForm} onSubmit={save}>
              {rosterEntries.length > 1 ? (
                <label>
                  Department
                  <select
                    value={selectedIndex}
                    onChange={(event) => {
                      setLoading(true);
                      setMessage("");
                      setError("");
                      setSelectedIndex(Number(event.target.value));
                    }}
                  >
                    {rosterEntries.map((entry, index) => (
                      <option key={entry.rosterEntryId} value={index}>
                        {entry.departmentName}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label>
                First unavailable date
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(event) => { setStartDate(event.target.value); if (!endDate) setEndDate(event.target.value); }}
                />
              </label>
              <label>
                Last unavailable date
                <input
                  type="date"
                  required
                  min={startDate}
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                />
              </label>
              <label><input type="checkbox" checked={allDay} onChange={(event) => setAllDay(event.target.checked)} /> All day</label>
              {!allDay ? <div className="grid grid-cols-2 gap-3"><label>From time<input type="time" required value={startTime} onChange={(event) => setStartTime(event.target.value)} /></label><label>Until time<input type="time" required value={endTime} onChange={(event) => setEndTime(event.target.value)} /></label></div> : null}
              <label><input type="checkbox" checked={repeatWeekly} onChange={(event) => setRepeatWeekly(event.target.checked)} /> Repeat weekly</label>
              {repeatWeekly ? <label>Repeat through<input type="date" required min={startDate} value={repeatEndsOn} onChange={(event) => setRepeatEndsOn(event.target.value)} /></label> : null}
              <label>
                Private scheduling note (optional)
                <textarea
                  maxLength={500}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
              <button
                type="submit"
                disabled={
                  busy ||
                  !startDate ||
                  !endDate ||
                  endDate < startDate ||
                  (repeatWeekly && !repeatEndsOn) ||
                  (!allDay && startDate === endDate && endTime <= startTime)
                }
              >
                {busy ? (
                  <LoaderCircle className={styles.spinner} aria-hidden="true" />
                ) : (
                  <Save aria-hidden="true" />
                )}
                Save unavailable time
              </button>
            </form>
          </section>

          <section className={styles.toolCard}>
            <p>Current blocks</p>
            <h3>{items.length ? `${items.length} saved` : "No unavailable dates"}</h3>
            {loading ? (
              <p className={styles.securityNote}>
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
                Loading availability
              </p>
            ) : (
              <div className={styles.rosterEditorList}>
                {items.map((item) => (
                  <article key={item.id}>
                    <span>
                      <CalendarOff aria-hidden="true" />
                    </span>
                    <div>
                      <strong>{dateTime(item.startsAt)}</strong>
                      <small>until {dateTime(item.endsAt)}</small>
                      <small>{item.allDay ? "All day" : "Selected times"}{item.recurrence === "weekly" ? ` · weekly through ${item.recurrenceEndsOn}` : ""}</small>
                      {item.note ? <small>{item.note}</small> : null}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(item.id)}
                    >
                      <Trash2 aria-hidden="true" />
                      Remove
                    </button>
                  </article>
                ))}
              </div>
            )}
          </section>

          {overlaps.length ? <section className={`${styles.toolCard} ${styles.fullWidthCard}`}><p>Published duties overlap</p><h3>Unavailable dates do not cancel an active duty</h3><div className={styles.rosterEditorList}>{overlaps.map((overlap) => { const requested = overlap.changeRequestPending || requestedAssignments.includes(overlap.assignmentId); return <article key={overlap.assignmentId}><span><CalendarOff aria-hidden="true" /></span><div><strong>{overlap.serviceDate} · {overlap.serviceName}</strong><small>{overlap.roleName}</small></div><button type="button" disabled={busy || requested} onClick={() => void requestChange(overlap)}>{requested ? "Request sent" : "Request a change"}</button></article>; })}</div></section> : null}

          {overrideOptions.some(
            (option) =>
              option.departmentId === selected.departmentId &&
              option.rosterEntryId === selected.rosterEntryId,
          ) ? (
            <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
              <p>Unavailable-duty exceptions</p>
              <h3>Confirm only the exact duty your coordinator requested</h3>
              <div className={styles.rosterEditorList}>
                {overrideOptions
                  .filter(
                    (option) =>
                      option.departmentId === selected.departmentId &&
                      option.rosterEntryId === selected.rosterEntryId,
                  )
                  .map((option) => {
                    const key = `${option.serviceId}:${option.dutyRoleId}:${option.position}`;
                    const confirmed =
                      Boolean(option.confirmedAt) ||
                      confirmedOverrides.includes(key);
                    return (
                      <article key={key}>
                        <span>
                          <CalendarOff aria-hidden="true" />
                        </span>
                        <div>
                          <strong>
                            {option.serviceDate} · {option.serviceName}
                          </strong>
                          <small>
                            {option.roleName}
                            {option.position > 1 ? ` · position ${option.position}` : ""}
                          </small>
                        </div>
                        <button
                          type="button"
                          disabled={busy || confirmed}
                          onClick={() => void confirmOverride(option)}
                        >
                          {confirmed ? "Confirmed" : "Confirm exception"}
                        </button>
                      </article>
                    );
                  })}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
