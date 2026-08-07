"use client";

import {
  ArrowDown,
  ArrowUp,
  CalendarPlus,
  CircleCheck,
  History,
  LoaderCircle,
  Music2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import styles from "@/components/worship/design/worship-directions.module.css";
import { Feedback, ToolHeader } from "@/components/worship/WorshipToolChrome";
import { partnerFetch } from "@/lib/partner/client-http";
import {
  countedSongIds,
  totalDuration,
  type SongCatalogEntry,
} from "@/lib/worship/song-lib";

type CatalogEntry = SongCatalogEntry & {
  isAppendix: boolean;
  timesSung: number;
  lastSung: string | null;
};

type Setlist = {
  id: string;
  date: string;
  serviceLabel: string;
  worshipType: string;
  presider: string | null;
  notes: string;
  status: "planned" | "sung";
  sungAt: string | null;
  songs: string[];
  glorySong: string | null;
  thanksSong: string | null;
  source: string | null;
  serviceId: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  canEdit: boolean;
  isOwnDuty: boolean;
};

type Duty = {
  serviceId: string;
  serviceDate: string;
  serviceName: string;
  slot: string;
  localStartTime: string;
  assignmentState: string;
  suggestedLabel: string;
  setlistId: string | null;
};

type Snapshot = {
  available: boolean;
  unavailableReason: string | null;
  canEdit: boolean;
  canAdminister: boolean;
  presiderName: string | null;
  displayName: string;
  recentWarnDays: number;
  serviceLabels: string[];
  worshipTypes: string[];
  catalog: CatalogEntry[];
  setlists: Setlist[];
  duties: Duty[];
};

type SortKey = "number" | "times" | "last" | "duration";

/** Ported from `fmtDur` in song-app.js. */
function formatDuration(seconds: number): string {
  if (!seconds) return "—";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function formatDate(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Ported from `daysSince` in song-app.js: null when never sung. */
function daysSince(iso: string | null): number | null {
  if (!iso) return null;
  const then = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(then)) return null;
  return Math.floor((Date.now() - then) / 86_400_000);
}

/**
 * How long ago a song was last sung, in words.
 *
 * The negative case is not hypothetical: a presider plans a service that has not
 * happened yet, and both this app and the Signal robot let a setlist be marked
 * sung on the day it is filed. Subtracting today from a FUTURE service date
 * gives a negative number, and the first version of this read
 * "sung -6 days ago" on the very screen the presider uses every week.
 */
/** "8 days ago", "today", or the date itself for a service still to come. */
function whenSung(lastSung: string): string {
  const days = daysSince(lastSung);
  if (days === null) return lastSung;
  if (days < 0) return formatDate(lastSung);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  return `~${Math.round(days / 30)} months ago`;
}

function lastSungLabel(entry: CatalogEntry): string {
  return entry.lastSung ? `Sung ${whenSung(entry.lastSung)}` : "Never sung";
}

export function WorshipNewSongPanel({
  initialSetlistId,
  initialServiceId,
  onClose,
}: {
  initialSetlistId?: string | null;
  initialServiceId?: string | null;
  onClose: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [openId, setOpenId] = useState<string | null>(initialSetlistId ?? null);
  const [songs, setSongs] = useState<string[]>([]);
  const [glorySong, setGlorySong] = useState<string | null>(null);
  const [thanksSong, setThanksSong] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [worshipType, setWorshipType] = useState("");
  const [dirty, setDirty] = useState(false);

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState<SortKey>("number");
  const [showLibrary, setShowLibrary] = useState(false);
  const [backfillSong, setBackfillSong] = useState("");
  const [backfillDate, setBackfillDate] = useState("");

  // No setState before the first await, deliberately: `loading` starts true and
  // this is also the refresh called after every write, where `busy` is already
  // the thing showing progress.
  const load = useCallback(async () => {
    try {
      const result = await partnerFetch<Snapshot>("/api/worship/songs");
      setSnapshot(result);
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The song planner could not be opened.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // The repo's established first-load shape (see WorshipAccessPanel): the state
  // updates live in promise callbacks, not in the effect body, and the `active`
  // flag stops a slow response from writing into an unmounted panel.
  useEffect(() => {
    let active = true;
    partnerFetch<Snapshot>("/api/worship/songs")
      .then((result) => {
        if (active) setSnapshot(result);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(
          reason instanceof Error
            ? reason.message
            : "The song planner could not be opened.",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const setlists = useMemo(() => snapshot?.setlists ?? [], [snapshot]);
  // A deep link names a SERVICE; the plan for it may not exist yet. Resolving it
  // here rather than in an effect keeps the link read-only: arriving from a duty
  // row must never create a database row on its own — the presider taps
  // "Plan songs" for that.
  const linkedSetlistId = useMemo(
    () =>
      initialServiceId
        ? (setlists.find((setlist) => setlist.serviceId === initialServiceId)?.id ??
          null)
        : null,
    [setlists, initialServiceId],
  );
  const effectiveOpenId = openId ?? linkedSetlistId;
  // Arriving from a duty row for a service with no plan yet. Saying so beats
  // "Choose a service to plan", which reads as though the link went nowhere.
  const arrivedFromDuty =
    initialServiceId && !linkedSetlistId
      ? ((snapshot?.duties ?? []).find(
          (duty) => duty.serviceId === initialServiceId,
        ) ?? null)
      : null;
  const open = useMemo(
    () => setlists.find((setlist) => setlist.id === effectiveOpenId) ?? null,
    [setlists, effectiveOpenId],
  );

  const songById = useMemo(() => {
    const map: Record<string, CatalogEntry | undefined> = {};
    (snapshot?.catalog ?? []).forEach((entry) => {
      map[entry.id] = entry;
    });
    return map;
  }, [snapshot]);

  // Pull the server's copy of the open setlist into the editor fields.
  //
  // This is React's "adjust state when a prop changes" pattern, done during
  // render rather than in an effect: an effect here would render the previous
  // service's songs for one frame every time the presider switched services,
  // and on a phone that frame is visible. The signature includes updatedAt, so
  // a save or a mark-sung refreshes the fields too.
  const editorSignature = open ? `${open.id}@${open.updatedAt ?? ""}` : "";
  const [loadedSignature, setLoadedSignature] = useState("");
  if (open && editorSignature !== loadedSignature) {
    setLoadedSignature(editorSignature);
    setSongs([...open.songs]);
    setGlorySong(open.glorySong);
    setThanksSong(open.thanksSong);
    setNotes(open.notes);
    setWorshipType(open.worshipType);
    setDirty(false);
  }

  const categories = useMemo(() => {
    const found = new Set<string>();
    (snapshot?.catalog ?? []).forEach((entry) => {
      if (!entry.isAppendix) found.add(entry.category);
    });
    return ["All", ...[...found].sort(), "Appendix"];
  }, [snapshot]);

  /** `filteredSongs` from song-app.js, with the same four sorts. */
  const results = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list = (snapshot?.catalog ?? []).filter((entry) => {
      if (category === "Appendix") {
        if (!entry.isAppendix) return false;
      } else if (category !== "All" && entry.category !== category) {
        return false;
      }
      if (!query) return true;
      return (
        entry.title.toLowerCase().includes(query) ||
        entry.number.toLowerCase().includes(query)
      );
    });
    return [...list].sort((a, b) => {
      if (sort === "times" && a.timesSung !== b.timesSung) {
        return a.timesSung - b.timesSung;
      }
      if (sort === "last") {
        const aDays = daysSince(a.lastSung);
        const bDays = daysSince(b.lastSung);
        // Never sung sorts first: it is the strongest "pick me" signal there is.
        if (aDays === null && bDays !== null) return -1;
        if (bDays === null && aDays !== null) return 1;
        if (aDays !== null && bDays !== null && aDays !== bDays) return bDays - aDays;
      }
      if (sort === "duration" && a.durationSec !== b.durationSec) {
        return b.durationSec - a.durationSec;
      }
      return a.number.localeCompare(b.number, undefined, { numeric: true });
    });
  }, [snapshot, search, category, sort]);

  const counted = useMemo(
    () =>
      countedSongIds({
        id: openId ?? "",
        date: open?.date ?? "",
        songs,
        glorySong,
        thanksSong,
      }),
    [openId, open?.date, songs, glorySong, thanksSong],
  );
  const runningSeconds = useMemo(
    () => totalDuration(counted, songById),
    [counted, songById],
  );

  const canEditOpen = Boolean(open?.canEdit) && open?.status !== "sung";

  function change(next: () => void) {
    next();
    setDirty(true);
    setMessage("");
  }

  function addSong(songKey: string) {
    if (!canEditOpen) return;
    change(() => setSongs((current) => [...current, songKey]));
  }

  function removeAt(index: number) {
    if (!canEditOpen) return;
    change(() =>
      setSongs((current) => {
        const removed = current[index];
        const next = current.filter((_, position) => position !== index);
        if (!next.includes(removed)) {
          if (glorySong === removed) setGlorySong(null);
          if (thanksSong === removed) setThanksSong(null);
        }
        return next;
      }),
    );
  }

  function move(index: number, direction: -1 | 1) {
    if (!canEditOpen) return;
    const target = index + direction;
    if (target < 0 || target >= songs.length) return;
    change(() =>
      setSongs((current) => {
        const next = [...current];
        [next[index], next[target]] = [next[target], next[index]];
        return next;
      }),
    );
  }

  async function startPlan(duty: Duty) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const created = await partnerFetch<Setlist>("/api/worship/songs/setlists", {
        method: "POST",
        body: JSON.stringify({
          date: duty.serviceDate,
          serviceLabel: duty.suggestedLabel,
          worshipType: "Sabbath Day",
          serviceId: duty.serviceId,
        }),
      });
      await load();
      setOpenId(created.id);
      setMessage(`Plan opened for ${formatDate(created.date)}.`);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "That plan could not be started.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!open) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await partnerFetch<Setlist>(
        `/api/worship/songs/setlists/${encodeURIComponent(open.id)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            songs,
            glorySong,
            thanksSong,
            notes,
            worshipType,
          }),
        },
      );
      await load();
      setDirty(false);
      setMessage("Song plan saved.");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "The song plan could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function setSung(sung: boolean) {
    if (!open) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await partnerFetch<Setlist>(
        `/api/worship/songs/setlists/${encodeURIComponent(open.id)}/sung`,
        { method: sung ? "POST" : "DELETE" },
      );
      await load();
      setMessage(
        sung
          ? "Marked sung. Every song's count is updated."
          : "Mark-sung undone. The counts are back where they were.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "That change could not be recorded.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function recordBackfill() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await partnerFetch<{ recorded: boolean }>(
        "/api/worship/songs/backfill",
        {
          method: "POST",
          body: JSON.stringify({ songKey: backfillSong, date: backfillDate }),
        },
      );
      await load();
      setMessage(
        result.recorded
          ? "History recorded."
          : "That song was already recorded as sung on that date.",
      );
      setBackfillSong("");
      setBackfillDate("");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "That history could not be recorded.",
      );
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <ToolHeader
      icon={Music2}
      eyebrow="New Song"
      title="Plan the songs for your service."
      body={
        snapshot?.canAdminister
          ? "Every song carries how often it has been sung and how long ago, so the congregation is not given the same five hymns each month."
          : "The songs you choose here are the ones the church will sing. Marking the service sung is what updates every count."
      }
      onClose={onClose}
    />
  );

  if (loading) {
    return (
      <div className={styles.toolWorkspace}>
        {header}
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <p className={styles.securityNote}>
            <LoaderCircle className={styles.spinner} aria-hidden="true" /> Opening the
            song planner…
          </p>
        </section>
      </div>
    );
  }

  if (!snapshot?.available) {
    return (
      <div className={styles.toolWorkspace}>
        {header}
        <Feedback message="" error={error} />
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <h3>The planner is not ready yet.</h3>
          <p className={styles.securityNote}>
            {snapshot?.unavailableReason ??
              "The song planner is not available on this site yet."}
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.toolWorkspace}>
      {header}
      <Feedback message={message} error={error} />

      {snapshot.duties.length ? (
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <h3>Your presider duties</h3>
          <div className={styles.songDutyList}>
            {snapshot.duties.map((duty) => (
              <article key={duty.serviceId}>
                <div>
                  <strong>{formatDate(duty.serviceDate)}</strong>
                  <small>
                    {duty.serviceName} · {duty.localStartTime}
                  </small>
                </div>
                {duty.setlistId ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenId(duty.setlistId);
                      setMessage("");
                    }}
                  >
                    <Music2 aria-hidden="true" />
                    Open plan
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy || !snapshot.canEdit}
                    onClick={() => void startPlan(duty)}
                  >
                    <CalendarPlus aria-hidden="true" />
                    Plan songs
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <section className={`${styles.toolCard} ${styles.settingsCard}`}>
        <div className={styles.toolForm}>
          <label>
            Service
            <select
              value={openId ?? ""}
              onChange={(event) => {
                setOpenId(event.target.value || null);
                setMessage("");
                setError("");
              }}
            >
              <option value="">Choose a service…</option>
              {setlists.map((setlist) => (
                <option key={setlist.id} value={setlist.id}>
                  {formatDate(setlist.date)} · {setlist.serviceLabel}
                  {setlist.status === "sung" ? " · sung" : ""}
                  {setlist.isOwnDuty ? " · yours" : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {open ? (
        <>
          <section className={`${styles.toolCard} ${styles.settingsCard}`}>
            <p>{open.id}</p>
            <h3>
              {formatDate(open.date)} · {open.serviceLabel}
            </h3>
            <p className={styles.securityNote}>
              {open.presider ? `Presider: ${open.presider}. ` : "No presider recorded. "}
              {open.status === "sung"
                ? "Marked sung — undo before changing the songs."
                : open.canEdit
                  ? "Yours to plan."
                  : "Read-only: you are not the presider for this service."}
            </p>

            <div className={styles.songTotals}>
              <span>
                <strong>{counted.length}</strong> counted songs
              </span>
              <span>
                <strong>{formatDuration(runningSeconds)}</strong> running time
              </span>
              <span>
                <strong>{songs.length}</strong> on the list
              </span>
            </div>

            {songs.length ? (
              <ol className={styles.songList}>
                {songs.map((songKey, index) => {
                  const entry = songById[songKey];
                  const days = entry ? daysSince(entry.lastSung) : null;
                  const recent =
                    days !== null && days <= snapshot.recentWarnDays;
                  return (
                    <li key={`${songKey}-${index}`}>
                      <span className={styles.songNumber}>
                        {entry?.number ?? songKey}
                      </span>
                      <div>
                        <strong>{entry?.title ?? songKey}</strong>
                        <small>
                          {entry?.category ?? "Not in the catalog"} ·{" "}
                          {formatDuration(entry?.durationSec ?? 0)} ·{" "}
                          {entry ? `sung ${entry.timesSung}×` : "no catalog entry"}
                          {recent && entry?.lastSung ? (
                            <em className={styles.songWarn}>
                              {" "}
                              · sung {whenSung(entry.lastSung)}
                            </em>
                          ) : null}
                        </small>
                        <span className={styles.songTags}>
                          {glorySong === songKey ? <em>Glory song</em> : null}
                          {thanksSong === songKey ? <em>Thanks song</em> : null}
                        </span>
                      </div>
                      <div className={styles.songRowActions}>
                        <button
                          type="button"
                          aria-label={`Move ${entry?.title ?? songKey} earlier`}
                          disabled={!canEditOpen || index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${entry?.title ?? songKey} later`}
                          disabled={!canEditOpen || index === songs.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${entry?.title ?? songKey}`}
                          disabled={!canEditOpen}
                          onClick={() => removeAt(index)}
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className={styles.securityNote}>
                No songs chosen yet. Add them from the song book below.
              </p>
            )}

            {canEditOpen ? (
              <div className={styles.toolForm}>
                <div className={styles.inlineFields}>
                  <label>
                    Glory song
                    <select
                      value={glorySong ?? ""}
                      onChange={(event) =>
                        change(() => setGlorySong(event.target.value || null))
                      }
                    >
                      <option value="">None</option>
                      {songs.map((songKey) => (
                        <option key={songKey} value={songKey}>
                          {songById[songKey]?.title ?? songKey}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Thanks song
                    <select
                      value={thanksSong ?? ""}
                      onChange={(event) =>
                        change(() => setThanksSong(event.target.value || null))
                      }
                    >
                      <option value="">None</option>
                      {songs.map((songKey) => (
                        <option key={songKey} value={songKey}>
                          {songById[songKey]?.title ?? songKey}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Kind of service
                    <input
                      list="worship-type-suggestions"
                      value={worshipType}
                      maxLength={120}
                      onChange={(event) =>
                        change(() => setWorshipType(event.target.value))
                      }
                    />
                    <datalist id="worship-type-suggestions">
                      {snapshot.worshipTypes.map((type) => (
                        <option key={type} value={type} />
                      ))}
                    </datalist>
                  </label>
                </div>
                <label>
                  Note for the worship team
                  <textarea
                    value={notes}
                    maxLength={500}
                    onChange={(event) => change(() => setNotes(event.target.value))}
                    placeholder="Anything the singers or the media booth should know."
                  />
                </label>
              </div>
            ) : null}

            <p className={styles.securityNote}>
              The Glory and Thanks songs are sung outside the new-song portion, so
              they are excluded from the counted total above — but they are still
              recorded as sung.
            </p>

            <div className={styles.toolActions}>
              {canEditOpen ? (
                <button type="button" disabled={busy || !dirty} onClick={() => void save()}>
                  {busy ? (
                    <LoaderCircle className={styles.spinner} aria-hidden="true" />
                  ) : (
                    <Save aria-hidden="true" />
                  )}
                  Save plan
                </button>
              ) : null}
              {open.canEdit && open.status === "planned" ? (
                <button
                  type="button"
                  disabled={busy || dirty || !songs.length}
                  onClick={() => void setSung(true)}
                >
                  <CircleCheck aria-hidden="true" />
                  Mark sung
                </button>
              ) : null}
              {open.canEdit && open.status === "sung" ? (
                <button type="button" disabled={busy} onClick={() => void setSung(false)}>
                  <RotateCcw aria-hidden="true" />
                  Undo mark sung
                </button>
              ) : null}
            </div>
            {dirty && open.status === "planned" ? (
              <p className={styles.securityNote}>
                Save the plan before marking the service sung.
              </p>
            ) : null}
          </section>

          <section className={`${styles.toolCard} ${styles.settingsCard}`}>
            <h3>The song book</h3>
            <div className={styles.songFilters}>
              <label>
                <Search aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  placeholder="Search by title or number"
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setShowLibrary(true);
                  }}
                />
              </label>
              <label>
                Category
                <select
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                >
                  {categories.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Order by
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortKey)}
                >
                  <option value="number">Number</option>
                  <option value="times">Least sung first</option>
                  <option value="last">Longest since sung</option>
                  <option value="duration">Longest first</option>
                </select>
              </label>
            </div>
            <p className={styles.securityNote}>
              {results.length} of {snapshot.catalog.length} songs
              {results.length > 60 && !showLibrary
                ? " · search or change the filter to narrow this"
                : ""}
            </p>
            <ul className={styles.songLibrary}>
              {results.slice(0, 60).map((entry) => {
                const days = daysSince(entry.lastSung);
                const recent = days !== null && days <= snapshot.recentWarnDays;
                return (
                  <li key={entry.id}>
                    <span className={styles.songNumber}>{entry.number}</span>
                    <div>
                      <strong>{entry.title}</strong>
                      <small>
                        {entry.category} · {formatDuration(entry.durationSec)} · sung{" "}
                        {entry.timesSung}×
                        <em className={recent ? styles.songWarn : undefined}>
                          {" "}
                          · {lastSungLabel(entry)}
                        </em>
                      </small>
                    </div>
                    <button
                      type="button"
                      aria-label={`Add ${entry.title} to the plan`}
                      disabled={!canEditOpen}
                      onClick={() => addSong(entry.id)}
                    >
                      <Plus aria-hidden="true" />
                      Add
                    </button>
                  </li>
                );
              })}
            </ul>
            {results.length > 60 ? (
              <p className={styles.securityNote}>
                Showing the first 60. Narrow the search to see the rest.
              </p>
            ) : null}
          </section>
        </>
      ) : (
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <h3>
            {arrivedFromDuty
              ? `No songs are planned for ${formatDate(arrivedFromDuty.serviceDate)} yet.`
              : "Choose a service to plan."}
          </h3>
          <p className={styles.securityNote}>
            {arrivedFromDuty
              ? 'Tap "Plan songs" beside that date above to start one.'
              : snapshot.duties.length
                ? "Pick one of your duties above, or any service from the list."
                : "You have no Presider duties in the current window. Pick a service from the list to look at its songs."}
          </p>
        </section>
      )}

      {snapshot.canAdminister ? (
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <h3>Record a song sung without a plan</h3>
          <p className={styles.securityNote}>
            For services planned on paper. Recording the same song on the same date
            twice changes nothing.
          </p>
          <div className={styles.toolForm}>
            <div className={styles.inlineFields}>
              <label>
                Song
                <select
                  value={backfillSong}
                  onChange={(event) => setBackfillSong(event.target.value)}
                >
                  <option value="">Choose a song…</option>
                  {(snapshot.catalog ?? []).map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.number} · {entry.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Date sung
                <input
                  type="date"
                  value={backfillDate}
                  onChange={(event) => setBackfillDate(event.target.value)}
                />
              </label>
            </div>
            <div className={styles.toolActions}>
              <button
                type="button"
                disabled={busy || !backfillSong || !backfillDate}
                onClick={() => void recordBackfill()}
              >
                <History aria-hidden="true" />
                Record it
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
