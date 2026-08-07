/**
 * The New Song module's pure logic, ported to TypeScript from
 * `/Users/anthony/Projects/worship-duty-app/song-lib.js`.
 *
 * That file is the single source of truth shared by three consumers today —
 * the in-app presider picker, the Signal ingest daemon
 * (`~/tools/song-ingest/ingest.js`), and its test harness — and it stays the
 * source of truth until Section 11 retires the Firebase app. This port must
 * therefore behave IDENTICALLY, not merely similarly: from Section 9 the two
 * run side by side against the same data, and any divergence shows up as a
 * parity failure or, worse, as a song's sung count quietly disagreeing between
 * two screens.
 *
 * `song-lib.test.ts` enforces that by loading the real JavaScript file and
 * asserting both implementations return the same thing for the same input,
 * including the live production data. Do not "clean up" the behaviour here
 * without changing that file too — several of its rules look accidental and
 * are not:
 *
 *   - `serviceIdFor` output defines every existing `setlists/{id}` document id.
 *     Changing the slug scheme orphans the entire history.
 *   - `timesSung` counts history ENTRIES, so a backfill counts the same as a
 *     service, and a song listed twice on one setlist still counts once —
 *     `applySung` dedupes on the service key, not on the song.
 *   - `lastSung` is a string comparison over ISO dates, which is why the dates
 *     must stay `YYYY-MM-DD`.
 *   - `countedSongIds` excludes the Glory and Thanks songs because they are
 *     sung outside the new-song portion of the service.
 */

export interface SongHistoryEntry {
  readonly date: string;
  readonly service: string;
  readonly by: string;
  readonly markedAt: number;
  readonly backfilled?: boolean;
}

export interface SongStatsDoc {
  readonly songId: string;
  readonly timesSung: number;
  readonly lastSung: string | null;
  readonly history: readonly SongHistoryEntry[];
}

export type SongStatsMap = Record<string, SongStatsDoc>;

export interface SetlistLike {
  readonly id: string;
  readonly date: string;
  readonly songs?: readonly string[];
  readonly glorySong?: string | null;
  readonly thanksSong?: string | null;
}

export interface SongCatalogEntry {
  readonly id: string;
  readonly number: string;
  readonly category: string;
  readonly title: string;
  readonly durationSec: number;
}

export interface ApplyOptions {
  readonly by?: string;
  readonly markedAt?: number;
}

export interface ApplyResult {
  readonly changed: Record<string, SongStatsDoc>;
  readonly removed: string[];
}

/**
 * The service id every setlist document is keyed by: `YYYY-MM-DD_<slug>`.
 *
 * Note what this does NOT do: it never disambiguates two services that share a
 * date and a label. Three live setlists carry a hand-added `-2` suffix for
 * exactly that case, so an id may not be re-derived from its own row — see
 * migration 030's note 2.
 */
export function serviceIdFor(date: string, serviceLabel: string): string {
  return `${date}_${String(serviceLabel || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}`;
}

/** The cached counters, derived from history and never stored independently. */
export function recompute(history: readonly SongHistoryEntry[]): {
  timesSung: number;
  lastSung: string | null;
} {
  const timesSung = history.length;
  let lastSung: string | null = null;
  history.forEach((entry) => {
    if (entry.date && (!lastSung || entry.date > lastSung)) lastSung = entry.date;
  });
  return { timesSung, lastSung };
}

/**
 * Record a setlist as sung. Idempotent per service: a song already carrying a
 * history entry for this service is skipped, which is also what makes a song
 * listed twice on one setlist count once.
 */
export function applySung(
  statsMap: SongStatsMap,
  setlist: SetlistLike,
  options: ApplyOptions = {},
): ApplyResult {
  const by = options.by ?? "";
  const markedAt = options.markedAt ?? Date.now();
  const date = setlist.date;
  const service = setlist.id;
  const changed: Record<string, SongStatsDoc> = {};
  (setlist.songs ?? []).forEach((songId) => {
    const previous = statsMap[songId];
    const history: SongHistoryEntry[] =
      previous && Array.isArray(previous.history) ? previous.history.slice() : [];
    if (history.some((entry) => entry.service === service)) return;
    history.push({ date, service, by, markedAt });
    const counters = recompute(history);
    changed[songId] = {
      songId,
      timesSung: counters.timesSung,
      lastSung: counters.lastSung,
      history,
    };
  });
  return { changed, removed: [] };
}

/**
 * Reverse a mark-sung. A song whose history empties is removed rather than
 * kept at zero — the stats trigger in migration 030 does the same.
 */
export function applyUndo(
  statsMap: SongStatsMap,
  setlist: SetlistLike,
): ApplyResult {
  const service = setlist.id;
  const changed: Record<string, SongStatsDoc> = {};
  const removed: string[] = [];
  (setlist.songs ?? []).forEach((songId) => {
    const previous = statsMap[songId];
    if (!previous || !Array.isArray(previous.history)) return;
    const history = previous.history.filter((entry) => entry.service !== service);
    if (history.length === previous.history.length) return;
    if (history.length === 0) {
      removed.push(songId);
      return;
    }
    const counters = recompute(history);
    changed[songId] = {
      songId,
      timesSung: counters.timesSung,
      lastSung: counters.lastSung,
      history,
    };
  });
  return { changed, removed };
}

/** One synthetic service key per song+date, so re-backfilling is idempotent. */
export function backfillServiceId(date: string, songId: string): string {
  return `backfill-${date}-${songId}`;
}

/** Append one backfilled entry, or null when that exact backfill already exists. */
export function applyBackfill(
  statsMap: SongStatsMap,
  songId: string,
  date: string,
  options: ApplyOptions = {},
): SongStatsDoc | null {
  const by = options.by ?? "Backfill";
  const markedAt = options.markedAt ?? Date.now();
  const service = backfillServiceId(date, songId);
  const previous = statsMap[songId];
  const history: SongHistoryEntry[] =
    previous && Array.isArray(previous.history) ? previous.history.slice() : [];
  if (history.some((entry) => entry.service === service)) return null;
  history.push({ date, service, by, markedAt, backfilled: true });
  const counters = recompute(history);
  return {
    songId,
    timesSung: counters.timesSung,
    lastSung: counters.lastSung,
    history,
  };
}

/**
 * Drop one history entry by its service key. `removed: true` with a null
 * `changed` means the whole stats row should go.
 */
export function removeHistoryEntry(
  statsMap: SongStatsMap,
  songId: string,
  service: string,
): { changed: SongStatsDoc | null; removed: boolean } {
  const previous = statsMap[songId];
  if (!previous || !Array.isArray(previous.history)) {
    return { changed: null, removed: false };
  }
  const history = previous.history.filter((entry) => entry.service !== service);
  if (history.length === previous.history.length) {
    return { changed: null, removed: false };
  }
  if (history.length === 0) return { changed: null, removed: true };
  const counters = recompute(history);
  return {
    changed: {
      songId,
      timesSung: counters.timesSung,
      lastSung: counters.lastSung,
      history,
    },
    removed: false,
  };
}

/** Total running time of a song list, in seconds. */
export function totalDuration(
  songIds: readonly string[] | null | undefined,
  songById: Record<string, SongCatalogEntry | undefined>,
): number {
  return (songIds ?? []).reduce(
    (sum, id) => sum + (songById[id]?.durationSec ?? 0),
    0,
  );
}

/** The songs that count toward a setlist's running total. */
export function countedSongIds(setlist: SetlistLike): string[] {
  return (setlist.songs ?? []).filter(
    (songId) => songId !== setlist.glorySong && songId !== setlist.thanksSong,
  );
}

/**
 * The schema version migration 030 records. Read it the way `access-requests.ts`
 * reads 1028 rather than raising the app-wide gate in `db.ts`: that gate is
 * checked at startup, so raising it would take the live site down for the
 * window between a deploy and the migration being applied.
 */
export const SONG_MODULE_SCHEMA_VERSION = 1030;
