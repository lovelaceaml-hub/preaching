"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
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
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import styles from "@/components/worship/design/worship-directions.module.css";
import { Feedback } from "@/components/worship/WorshipToolChrome";
import { partnerFetch } from "@/lib/partner/client-http";
import {
  buildWorshipStorageKey,
  readWorshipStorage,
  WORSHIP_STORAGE_TTL_MS,
  writeWorshipStorage,
} from "@/lib/worship/preview-storage";
import {
  groupServicesByMonth,
  initialScheduleMonthKey,
  scheduleMonthKey,
} from "@/lib/worship/schedule-months";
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
  version: number;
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
const PREVIEW_SONGS_KEY = "lvzion:worship-preview:songs-workspace:v1";

function previewSongsSnapshot(
  serviceId: string | null | undefined,
  canEdit: boolean,
  canAdminister: boolean,
): Snapshot {
  const linkedServiceId = serviceId ?? "wsvc_sample_songs";
  return {
    available: true,
    unavailableReason: null,
    canEdit,
    canAdminister,
    presiderName: "Sample Member A",
    displayName: "Sample Member A",
    recentWarnDays: 28,
    serviceLabels: ["Early Morning", "Morning", "Afternoon", "Evening", "Commemoration"],
    worshipTypes: ["Sabbath Day", "Special Service"],
    catalog: [
      { id: "sample-001", number: "001", category: "Praise", title: "Sample Opening Song", durationSec: 180, isAppendix: false, timesSung: 4, lastSung: "2026-07-20" },
      { id: "sample-002", number: "002", category: "Praise", title: "Sample Closing Song", durationSec: 205, isAppendix: false, timesSung: 1, lastSung: null },
    ],
    setlists: [{
      id: "2030-08-10_afternoon",
      date: "2030-08-10",
      serviceLabel: "Afternoon",
      worshipType: "Sabbath Day",
      presider: "Sample Member A",
      notes: "",
      status: "planned",
      sungAt: null,
      songs: ["sample-001"],
      glorySong: null,
      thanksSong: null,
      source: "schedule",
      serviceId: linkedServiceId,
      updatedBy: "Sample Member A",
      updatedAt: "2030-08-01T12:00:00.000Z",
      version: 1,
      canEdit,
      isOwnDuty: true,
    }],
    duties: [{ serviceId: linkedServiceId, serviceDate: "2030-08-10", serviceName: "Sample Sabbath Service", slot: "saturday_afternoon", localStartTime: "14:30", assignmentState: "published", suggestedLabel: "Afternoon", setlistId: "2030-08-10_afternoon" }],
  };
}

/** Ported from `fmtDur` in song-app.js. */
function formatDuration(seconds: number): string {
  if (!seconds) return "0:00";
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

/**
 * Today in the church's timezone, in the same shape a service date carries.
 *
 * Compared as a plain string against `serviceDate`, so a phone left on another
 * timezone still lands the presider on the right Sabbath.
 */
function todayServiceDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "America/Los_Angeles",
  }).format(now);
}

/** The Timeline month switcher's shape, rebuilt here so the two panels stay independent. */
function SongMonthNavigation({
  months,
  selectedMonthKey,
  onSelectMonth,
  navLabel,
  fieldLabel,
  style,
}: {
  months: Array<{ key: string; label: string }>;
  selectedMonthKey: string;
  onSelectMonth: (monthKey: string) => void;
  navLabel: string;
  fieldLabel: string;
  style?: CSSProperties;
}) {
  const selectedIndex = months.findIndex((month) => month.key === selectedMonthKey);
  const previousMonth = months[selectedIndex - 1];
  const selectedMonth = months[selectedIndex] ?? months[0];
  const nextMonth = months[selectedIndex + 1];

  // One month of services is not a thing to navigate.
  if (!selectedMonth || months.length < 2) return null;

  return (
    <nav className={styles.monthNavigation} aria-label={navLabel} style={style}>
      <button
        type="button"
        disabled={!previousMonth}
        onClick={() => previousMonth && onSelectMonth(previousMonth.key)}
      >
        <ArrowLeft aria-hidden="true" />
        <span>Previous</span>
      </button>
      <p aria-live="polite">
        <span>{fieldLabel}</span>
        <strong>{selectedMonth.label}</strong>
      </p>
      <button
        type="button"
        disabled={!nextMonth}
        onClick={() => nextMonth && onSelectMonth(nextMonth.key)}
      >
        <span>Next</span>
        <ArrowRight aria-hidden="true" />
      </button>
    </nav>
  );
}

export function WorshipNewSongPanel({
  initialSetlistId,
  initialServiceId,
  localOnly = false,
  localCanEdit = true,
  localCanAdminister = localCanEdit,
  onClose,
  actorId = "anonymous",
}: {
  initialSetlistId?: string | null;
  initialServiceId?: string | null;
  localOnly?: boolean;
  localCanEdit?: boolean;
  localCanAdminister?: boolean;
  onClose: () => void;
  /** The signed-in actor's id, when the caller has one. Scopes the browser-local draft key. */
  actorId?: string;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const applyLocalPermission = useCallback((value: Snapshot): Snapshot => ({
    ...value,
    canEdit: localCanEdit,
    canAdminister: localCanAdminister,
    setlists: value.setlists.map((setlist) => ({
      ...setlist,
      canEdit: localCanEdit,
    })),
  }), [localCanAdminister, localCanEdit]);

  const [openId, setOpenId] = useState<string | null>(initialSetlistId ?? null);
  const [songs, setSongs] = useState<string[]>([]);
  const [glorySong, setGlorySong] = useState<string | null>(null);
  const [thanksSong, setThanksSong] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [worshipType, setWorshipType] = useState("");
  const [dirty, setDirty] = useState(false);
  const [recoveredDraft, setRecoveredDraft] = useState(false);
  const [editBaseVersion, setEditBaseVersion] = useState<number | null>(null);

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState<SortKey>("number");
  const [backfillSong, setBackfillSong] = useState("");
  const [backfillDate, setBackfillDate] = useState("");

  // Empty means "no month chosen yet", which resolves to the current month below.
  const [dutyMonthKey, setDutyMonthKey] = useState("");
  const [planMonthKey, setPlanMonthKey] = useState("");
  const dutyListRef = useRef<HTMLDivElement | null>(null);
  const [presiderMoved, setPresiderMoved] = useState(false);
  const [autoScrolled, setAutoScrolled] = useState(false);

  function storeLocalSnapshot(next: Snapshot) {
    const permitted = applyLocalPermission(next);
    setSnapshot(permitted);
    window.localStorage.setItem(PREVIEW_SONGS_KEY, JSON.stringify(permitted));
  }
  // The new key format has no preview-versus-production distinction, so both
  // cases now share one key per setlist for this actor.
  const draftKey = useCallback((setlistId: string) => buildWorshipStorageKey({
    actorId,
    kind: "songs-draft",
    id: setlistId,
  }), [actorId]);

  // No setState before the first await, deliberately: `loading` starts true and
  // this is also the refresh called after every write, where `busy` is already
  // the thing showing progress.
  const load = useCallback(async () => {
    try {
      if (localOnly) {
        const raw = window.localStorage.getItem(PREVIEW_SONGS_KEY);
        setSnapshot(applyLocalPermission(
          raw
            ? JSON.parse(raw) as Snapshot
            : previewSongsSnapshot(initialServiceId, localCanEdit, localCanAdminister),
        ));
        setError("");
        return;
      }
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
  }, [applyLocalPermission, initialServiceId, localCanAdminister, localCanEdit, localOnly]);

  // The repo's established first-load shape (see WorshipAccessPanel): the state
  // updates live in promise callbacks, not in the effect body, and the `active`
  // flag stops a slow response from writing into an unmounted panel.
  useEffect(() => {
    let active = true;
    if (localOnly) {
      queueMicrotask(() => {
        if (!active) return;
        const raw = window.localStorage.getItem(PREVIEW_SONGS_KEY);
        setSnapshot(applyLocalPermission(
          raw
            ? JSON.parse(raw) as Snapshot
            : previewSongsSnapshot(initialServiceId, localCanEdit, localCanAdminister),
        ));
        setLoading(false);
      });
      return () => { active = false; };
    }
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
  }, [applyLocalPermission, initialServiceId, localCanAdminister, localCanEdit, localOnly]);

  const setlists = useMemo(() => snapshot?.setlists ?? [], [snapshot]);
  // A deep link names a SERVICE; the plan for it may not exist yet. Resolving it
  // here rather than in an effect keeps the link read-only: arriving from a duty
  // row must never create a database row on its own: the presider taps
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

  // Both date-ordered lists are shown one month at a time. The month is derived
  // rather than stored, so a refresh that changes which months exist can never
  // strand the presider on a month with nothing in it.
  const dutyMonths = useMemo(
    () => groupServicesByMonth(snapshot?.duties ?? []),
    [snapshot],
  );
  const setlistMonths = useMemo(
    () =>
      groupServicesByMonth(
        setlists.map((setlist) => ({ ...setlist, serviceDate: setlist.date })),
      ),
    [setlists],
  );
  const dutyMonthKeys = useMemo(
    () => dutyMonths.map((month) => month.key),
    [dutyMonths],
  );
  const setlistMonthKeys = useMemo(
    () => setlistMonths.map((month) => month.key),
    [setlistMonths],
  );
  const activeDutyMonthKey = dutyMonthKeys.includes(dutyMonthKey)
    ? dutyMonthKey
    : initialScheduleMonthKey(dutyMonthKeys);
  // A plan opened from a duty or from history may sit outside the chosen month,
  // so its own month wins until the presider moves the switcher.
  const activePlanMonthKey = setlistMonthKeys.includes(planMonthKey)
    ? planMonthKey
    : open
      ? scheduleMonthKey(open.date)
      : initialScheduleMonthKey(setlistMonthKeys);
  const visibleDuties = useMemo(
    () =>
      dutyMonths.find((month) => month.key === activeDutyMonthKey)?.services ?? [],
    [activeDutyMonthKey, dutyMonths],
  );
  const monthSetlists = useMemo(
    () =>
      setlistMonths.find((month) => month.key === activePlanMonthKey)?.services ??
      [],
    [activePlanMonthKey, setlistMonths],
  );
  // The open plan always stays selectable, even from another month, so the
  // service picker can never show a blank while a plan is being edited.
  const visibleSetlists = useMemo(
    () =>
      open && !monthSetlists.some((setlist) => setlist.id === open.id)
        ? [{ ...open, serviceDate: open.date }, ...monthSetlists]
        : monthSetlists,
    [monthSetlists, open],
  );
  const upcomingDutyDate = useMemo(() => {
    const today = todayServiceDate();
    return (
      [...visibleDuties]
        .map((duty) => duty.serviceDate)
        .sort()
        .find((serviceDate) => serviceDate >= today) ?? null
    );
  }, [visibleDuties]);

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
    setEditBaseVersion(open.version);
    setDirty(false);
  }

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    let active = true;
    try {
      const draft = readWorshipStorage<{
        songs?: unknown;
        glorySong?: unknown;
        thanksSong?: unknown;
        notes?: unknown;
        worshipType?: unknown;
        baseVersion?: unknown;
      }>(draftKey(open.id), Date.now(), WORSHIP_STORAGE_TTL_MS);
      if (!draft) {
        queueMicrotask(() => {
          if (active) setRecoveredDraft(false);
        });
        return () => { active = false; };
      }
      if (!Array.isArray(draft.songs) || draft.songs.some((song) => typeof song !== "string")) {
        return () => { active = false; };
      }
      queueMicrotask(() => {
        if (!active) return;
        setSongs(draft.songs as string[]);
        setGlorySong(typeof draft.glorySong === "string" ? draft.glorySong : null);
        setThanksSong(typeof draft.thanksSong === "string" ? draft.thanksSong : null);
        setNotes(typeof draft.notes === "string" ? draft.notes : "");
        setWorshipType(typeof draft.worshipType === "string" ? draft.worshipType : "");
        setEditBaseVersion(
          Number.isInteger(Number(draft.baseVersion)) && Number(draft.baseVersion) > 0
            ? Number(draft.baseVersion)
            : null,
        );
        setDirty(true);
        setRecoveredDraft(true);
      });
    } catch {
      // A malformed browser draft is ignored; the signed-in server copy remains authoritative.
    }
    return () => { active = false; };
  }, [draftKey, editorSignature, open]);

  useEffect(() => {
    if (!open || !dirty || typeof window === "undefined") return;
    writeWorshipStorage(
      draftKey(open.id),
      { songs, glorySong, thanksSong, notes, worshipType, baseVersion: editBaseVersion },
      Date.now(),
    );
  }, [dirty, draftKey, editBaseVersion, glorySong, notes, open, songs, thanksSong, worshipType]);

  // The moment the presider scrolls, taps, or types, the panel stops moving the
  // page under them. Auto-scroll is a courtesy on arrival, never a correction.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const noteMove = () => setPresiderMoved(true);
    window.addEventListener("wheel", noteMove, { passive: true });
    window.addEventListener("touchmove", noteMove, { passive: true });
    window.addEventListener("pointerdown", noteMove);
    window.addEventListener("keydown", noteMove);
    return () => {
      window.removeEventListener("wheel", noteMove);
      window.removeEventListener("touchmove", noteMove);
      window.removeEventListener("pointerdown", noteMove);
      window.removeEventListener("keydown", noteMove);
    };
  }, []);

  useEffect(() => {
    if (presiderMoved || autoScrolled || !upcomingDutyDate) return;
    const row = dutyListRef.current?.querySelector<HTMLElement>(
      `[data-service-date="${upcomingDutyDate}"]`,
    );
    if (!row) return;
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({
      block: "start",
      behavior: reduceMotion ? "auto" : "smooth",
    });
    setAutoScrolled(true);
  }, [autoScrolled, presiderMoved, upcomingDutyDate]);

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
    if (localOnly && !localCanEdit) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (localOnly && snapshot) {
        const created: Setlist = {
          id: `${duty.serviceDate}_${duty.suggestedLabel.toLowerCase().replace(/\s+/g, "-")}`,
          date: duty.serviceDate,
          serviceLabel: duty.suggestedLabel,
          worshipType: "Sabbath Day",
          presider: snapshot.displayName,
          notes: "",
          status: "planned",
          sungAt: null,
          songs: [],
          glorySong: null,
          thanksSong: null,
          source: "schedule",
          serviceId: duty.serviceId,
          updatedBy: snapshot.displayName,
          updatedAt: new Date().toISOString(),
          version: 1,
          canEdit: localCanEdit,
          isOwnDuty: true,
        };
        storeLocalSnapshot({
          ...snapshot,
          setlists: [created, ...snapshot.setlists],
          duties: snapshot.duties.map((item) => item.serviceId === duty.serviceId
            ? { ...item, setlistId: created.id }
            : item),
        });
        setOpenId(created.id);
        setMessage(`Preview plan opened for ${formatDate(created.date)}.`);
        return;
      }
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
      if (localOnly && snapshot) {
        const savedAt = new Date().toISOString();
        const saved = { ...open, songs, glorySong, thanksSong, notes, worshipType, version: open.version + 1, updatedAt: savedAt };
        storeLocalSnapshot({
          ...snapshot,
          setlists: snapshot.setlists.map((setlist) => setlist.id === open.id ? saved : setlist),
        });
        window.localStorage.removeItem(draftKey(open.id));
        setEditBaseVersion(saved.version);
        setDirty(false);
        setRecoveredDraft(false);
        setMessage("Preview song plan saved in this browser.");
        return;
      }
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
            expectedVersion: editBaseVersion,
          }),
        },
      );
      await load();
      window.localStorage.removeItem(draftKey(open.id));
      setDirty(false);
      setRecoveredDraft(false);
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
      if (localOnly && snapshot) {
        const changed = {
          ...open,
          status: sung ? "sung" as const : "planned" as const,
          sungAt: sung ? new Date().toISOString() : null,
          version: open.version + 1,
          updatedAt: new Date().toISOString(),
        };
        storeLocalSnapshot({
          ...snapshot,
          setlists: snapshot.setlists.map((setlist) => setlist.id === open.id ? changed : setlist),
        });
        setMessage(sung ? "Preview plan marked sung in this browser." : "Preview mark-sung undone in this browser.");
        return;
      }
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
      if (localOnly) {
        setMessage("Preview history recorded in this browser.");
        setBackfillSong("");
        setBackfillDate("");
        return;
      }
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

  // The shared ToolHeader stacks an eyebrow, a display-size title, and a
  // paragraph, which on a phone pushed the first real control off the screen.
  // Same shell and same close control, one row.
  const header = (
    <header
      className={styles.toolHeader}
      style={{ alignItems: "center", paddingBottom: "14px" }}
    >
      <button type="button" style={{ minHeight: "44px" }} onClick={onClose}>
        <ArrowLeft aria-hidden="true" />
        Services
      </button>
      <h2 style={{ margin: 0, fontSize: "clamp(1.7rem, 3.4vw, 2.4rem)" }}>Songs</h2>
      <Music2 aria-hidden="true" style={{ width: "30px", height: "30px" }} />
    </header>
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

      <nav className={styles.toolActions} aria-label="Songs workspace sections">
        <a href="#songs-plan">Service plan</a>
        <a href="#songs-runsheet">Runsheet</a>
        <a href="#songs-library">Library</a>
        <a href="#songs-history">History &amp; insights</a>
      </nav>

      {snapshot.duties.length ? (
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <h3 style={{ margin: "0 0 6px" }}>Your duties</h3>
          <SongMonthNavigation
            months={dutyMonths}
            selectedMonthKey={activeDutyMonthKey}
            onSelectMonth={setDutyMonthKey}
            navLabel="Duty months"
            fieldLabel="Month"
            style={{ marginTop: "6px" }}
          />
          <div className={styles.songDutyList} ref={dutyListRef}>
            {visibleDuties.map((duty) => (
              <article key={duty.serviceId} data-service-date={duty.serviceDate}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 8px", alignItems: "baseline" }}>
                  <strong>{formatDate(duty.serviceDate)}</strong>
                  <small>
                    {duty.serviceName} · {duty.localStartTime}
                  </small>
                </div>
                {duty.setlistId ? (
                  <button
                    type="button"
                    aria-label={`Open the plan for ${formatDate(duty.serviceDate)}`}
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
                    aria-label={`Plan songs for ${formatDate(duty.serviceDate)}`}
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

      <section id="songs-plan" className={`${styles.toolCard} ${styles.settingsCard}`}>
        <SongMonthNavigation
          months={setlistMonths}
          selectedMonthKey={activePlanMonthKey}
          onSelectMonth={setPlanMonthKey}
          navLabel="Service months"
          fieldLabel="Month"
          style={{ marginTop: 0 }}
        />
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
              {visibleSetlists.map((setlist) => (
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
          <section id="songs-runsheet" className={`${styles.toolCard} ${styles.settingsCard}`}>
            <h3 style={{ margin: "0 0 6px" }}>
              {formatDate(open.date)} · {open.serviceLabel} ·{" "}
              {open.presider ?? "No presider"} · {songs.length}{" "}
              {songs.length === 1 ? "song" : "songs"}
            </h3>
            <p className={styles.securityNote}>
              {open.status === "sung"
                ? "Marked sung. Undo before changing the songs."
                : open.canEdit
                  ? "Yours to plan."
                  : "Read-only: you are not the presider for this service."}
            </p>
            {recoveredDraft ? (
              <p className={styles.securityNote} role="status">
                Unsaved song-plan edits were recovered from this browser. Save when ready.
              </p>
            ) : null}

            <div className={styles.songTotals}>
              <span>
                <strong>{counted.length}</strong> counted songs
              </span>
              <span>
                <strong>{formatDuration(runningSeconds)}</strong> running time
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
              Glory and Thanks songs are recorded as sung but left out of the
              counted total.
            </p>

            <div className={styles.toolActions}>
              {canEditOpen ? (
                <button type="button" disabled={busy || !dirty || editBaseVersion === null} onClick={() => void save()}>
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

          <section id="songs-library" className={`${styles.toolCard} ${styles.settingsCard}`}>
            <h3 style={{ margin: "0 0 10px" }}>Song book</h3>
            <div className={styles.songFilters}>
              <label>
                <Search aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  aria-label="Search songs by title or number"
                  placeholder="Search by title or number"
                  onChange={(event) => setSearch(event.target.value)}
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
      ) : arrivedFromDuty ? (
        // Only the deep-link case still needs a card: the service picker's own
        // "Choose a service…" option says the rest.
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <h3 style={{ margin: "0 0 6px" }}>
            {`No songs planned for ${formatDate(arrivedFromDuty.serviceDate)} yet.`}
          </h3>
          <p className={styles.securityNote}>
            {'Tap "Plan songs" beside that date above.'}
          </p>
        </section>
      ) : null}

      <section id="songs-history" className={`${styles.toolCard} ${styles.settingsCard}`}>
        <h3 style={{ margin: "0 0 6px" }}>Recent service plans</h3>
        <div className={styles.rosterEditorList}>
          {setlists.slice(0, 8).map((setlist) => (
            <article key={setlist.id}>
              <span>{setlist.status === "sung" ? "S" : "P"}</span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 8px", alignItems: "baseline" }}>
                <strong>{formatDate(setlist.date)} · {setlist.serviceLabel}</strong>
                <small>{setlist.songs.length} songs · {setlist.status === "sung" ? "sung" : "saved draft"}</small>
              </div>
              <button
                type="button"
                style={{ minHeight: "44px", minWidth: "44px" }}
                aria-label={`Open the plan for ${formatDate(setlist.date)} ${setlist.serviceLabel}`}
                onClick={() => setOpenId(setlist.id)}
              >
                Open
              </button>
            </article>
          ))}
          {!setlists.length ? <p className={styles.securityNote}>No saved service plans yet.</p> : null}
        </div>
      </section>

      {snapshot.canAdminister ? (
        <section className={`${styles.toolCard} ${styles.settingsCard}`}>
          <h3 style={{ margin: "0 0 10px" }}>Record a song sung without a plan</h3>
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
