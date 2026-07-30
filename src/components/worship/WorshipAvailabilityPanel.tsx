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
  source: string;
  note: string | null;
  createdAt: string;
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
}: {
  rosterEntries: WorshipOwnRosterEntry[];
  overrideOptions: WorshipUnavailabilityOverrideOption[];
  onClose: () => void;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const selected = rosterEntries[selectedIndex];
  const [items, setItems] = useState<Unavailability[]>([]);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(Boolean(selected));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmedOverrides, setConfirmedOverrides] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!selected) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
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
  }, [selected]);

  useEffect(() => {
    let active = true;
    if (!selected) return () => {
      active = false;
    };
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
  }, [selected]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch("/api/worship/unavailability", {
        method: "POST",
        body: JSON.stringify({
          departmentId: selected.departmentId,
          rosterEntryId: selected.rosterEntryId,
          startsAt: lasVegasLocalDateTimeToInstant(
            startsAt.slice(0, 10),
            startsAt.slice(11, 16),
          ),
          endsAt: lasVegasLocalDateTimeToInstant(
            endsAt.slice(0, 10),
            endsAt.slice(11, 16),
          ),
          note,
        }),
      });
      setStartsAt("");
      setEndsAt("");
      setNote("");
      await load();
      setMessage("Unavailable time saved. Auto Assign will treat it as a hard block.");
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
      await partnerFetch(
        `/api/worship/unavailability/${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
      await load();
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

  async function confirmOverride(option: WorshipUnavailabilityOverrideOption) {
    const key = `${option.serviceId}:${option.dutyRoleId}:${option.position}`;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch("/api/worship/unavailability-overrides", {
        method: "POST",
        body: JSON.stringify({
          requestId: option.requestId,
        }),
      });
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
                Unavailable from (Las Vegas time)
                <input
                  type="datetime-local"
                  required
                  value={startsAt}
                  onChange={(event) => setStartsAt(event.target.value)}
                />
              </label>
              <label>
                Available again (Las Vegas time)
                <input
                  type="datetime-local"
                  required
                  value={endsAt}
                  onChange={(event) => setEndsAt(event.target.value)}
                />
              </label>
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
                  !startsAt ||
                  !endsAt ||
                  new Date(endsAt).getTime() <= new Date(startsAt).getTime()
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
