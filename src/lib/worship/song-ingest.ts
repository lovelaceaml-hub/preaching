/**
 * The Signal song robot's second write target — Section 9 of the launch-completion plan.
 *
 * `~/tools/song-ingest/ingest.js` has been the only thing reading the worship
 * Signal group since July. It parses the hymn numbers a member posts after a
 * service, marks the setlist sung in Firestore, and — since July 17 — tees every
 * *other* envelope into `~/tools/church-announcements`. Section 9 gives it a
 * SECOND place to write, so LV Zion accumulates the same worship record while
 * Firestore stays canonical. Section 11 is what removes the Firestore write.
 *
 * Four rules hold this file together, and each one exists because breaking it
 * would make the two systems disagree about the church's own history:
 *
 *   1. IT MIRRORS THE DAEMON'S FIRESTORE SEMANTICS EXACTLY. The daemon UNIONS
 *      songs into an existing setlist and never clobbers a presider-built list;
 *      on a merge it keeps the setlist's own date, label and worship type rather
 *      than the ones it just attributed. Both behaviours are reproduced below.
 *      When they diverge, a song's sung count diverges with them.
 *
 *   2. EVERY COUNT COMES FROM `song-lib.ts`. `applySung` decides which songs
 *      gain a history entry — the same ported function the presider's screen
 *      uses and the same arithmetic as `song-lib.js` in the Firebase app. This
 *      file only writes what it returns.
 *
 *   3. IT NEVER WRITES `worship_song_stats`. Migration 030 maintains the
 *      counters with a trigger over `worship_song_history`. In Firestore those
 *      counters are client-written and could drift; here they cannot.
 *
 *   4. IT IS IDEMPOTENT, TWICE OVER. `applySung` skips a song that already has
 *      an entry for this service, and the history primary key `(song_key,
 *      service_key)` refuses a duplicate underneath it. The daemon retries from
 *      an outbox when LV Zion is unreachable, so replaying the same message is
 *      the normal case, not the exception.
 *
 * Authentication is a shared bearer token — `SONG_INGEST_TOKEN` — checked in the
 * route. There is no session and no actor: the caller is an unattended daemon on
 * Anthony's Mac, so the audit rows it writes carry a NULL actor and name the
 * Signal sender instead.
 */

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";

import { recordWorshipAuditEvent } from "./db";
import { applySung, serviceIdFor, SONG_MODULE_SCHEMA_VERSION } from "./song-lib";
import { SONG_SERVICE_LABELS, statsMapFor } from "./songs";
import { WorshipDataError } from "./types";

type Row = Record<string, unknown>;

/** Matches migration 030's `position` CHECK, and `MAX_SONGS_PER_SETLIST` in `songs.ts`. */
const MAX_SONGS_PER_SETLIST = 60;

/** Every catalog key in the 509-song book is lowercase alphanumerics and hyphens
 *  (`001` … `483`, `appx-1` … `appx-57`), and so is every key the Signal parser
 *  mints for a song that is not in the published book. */
const SONG_KEY_PATTERN = /^[a-z0-9-]{1,120}$/;

/**
 * How far from today a Signal-attributed service date may sit.
 *
 * The daemon attributes a post to the day it was sent or the day before, so in
 * ordinary running this is hours. The window is wide backwards because the
 * daemon's outbox replays messages LV Zion could not accept — a Mac asleep for a
 * fortnight replays a fortnight — and narrow forwards because a service date in
 * next year is a parsing accident, not worship.
 */
const MAX_BACKDATE_DAYS = 400;
const MAX_FUTURE_DAYS = 7;

/** The daemon's own name in the record, matching what it writes to Firestore. */
const INGEST_ACTOR = "Signal ingest";

export interface SignalSetlistIngestInput {
  readonly setlistId?: unknown;
  readonly date?: unknown;
  readonly serviceLabel?: unknown;
  readonly worshipType?: unknown;
  readonly songs?: unknown;
  readonly sender?: unknown;
  readonly markedAt?: unknown;
  readonly messageId?: unknown;
}

export interface SignalIngestSongStat {
  readonly songKey: string;
  readonly timesSung: number;
  readonly lastSung: string | null;
}

export interface SignalIngestResult {
  readonly ok: true;
  readonly schemaVersion: number;
  readonly setlistId: string;
  readonly created: boolean;
  readonly status: "sung";
  /**
   * The date the history rows were recorded against. The daemon compares it
   * with the date Firestore used: on a merge those two can differ, and a
   * divergence would silently move a song's `lastSung` in one system only.
   */
  readonly date: string;
  /** The song list AFTER the union — what the daemon compares its own against. */
  readonly songs: readonly string[];
  /** Songs that gained a history row on this call. Empty on a replay. */
  readonly historyAdded: readonly string[];
  /** Total history rows now recorded against this service key. */
  readonly historyRows: number;
  /** The trigger-maintained counters for every song on the list, for parity. */
  readonly stats: readonly SignalIngestSongStat[];
}

export interface SongIngestParity {
  readonly ok: true;
  readonly schemaVersion: number;
  readonly setlists: number;
  readonly setlistItems: number;
  readonly signalSetlists: number;
  readonly historyRows: number;
  readonly statsRows: number;
  readonly catalogSongs: number;
  readonly latestSignalSetlistId: string | null;
  readonly latestSignalIngestedAt: string | null;
}

function invalid(code: string, message: string): WorshipDataError {
  return new WorshipDataError(code, message, 422);
}

function unavailable(): WorshipDataError {
  return new WorshipDataError(
    "song_ingest_unavailable",
    "The song module's database tables are not installed on this site yet.",
    503,
  );
}

function dateOnly(value: unknown): string {
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return new Date(raw).toISOString().slice(0, 10);
}

function shiftDays(days: number): string {
  const now = new Date();
  now.setUTCDate(now.getUTCDate() + days);
  return now.toISOString().slice(0, 10);
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/**
 * The song module's schema gate, read the way `songs.ts` and `access-requests.ts`
 * read theirs. The app-wide startup gate in `db.ts` stays at 1025 on purpose, so
 * a site without migration 030 has to answer for itself — and it answers 503,
 * which the daemon treats as "try again later" rather than "this message is
 * malformed". A message must never be lost because a migration was late.
 */
async function requireSongSchema(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") throw unavailable();
  const applied = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = ?",
    [SONG_MODULE_SCHEMA_VERSION],
  );
  if (!applied) throw unavailable();
}

interface CleanIngest {
  readonly setlistId: string;
  readonly date: string;
  readonly serviceLabel: string;
  readonly worshipType: string;
  readonly songs: readonly string[];
  readonly sender: string | null;
  readonly markedAt: Date;
  readonly messageId: string | null;
}

/**
 * Validate the daemon's payload.
 *
 * The strongest rule here is that the setlist id must be exactly
 * `serviceIdFor(date, serviceLabel)`. The daemon derives it that way and so does
 * the presider's screen, so anything else is either a bug or somebody holding
 * the token who is not the daemon. It also means this endpoint can never create
 * one of the three hand-suffixed `-2` setlists, which is correct: those are
 * second services a person recorded deliberately, not something a robot infers.
 */
export function cleanSignalIngest(input: SignalSetlistIngestInput): CleanIngest {
  const date = String(input.date ?? "").trim();
  if (!validDate(date)) {
    throw invalid("invalid_date", "The service date is not a real date.");
  }
  if (date < shiftDays(-MAX_BACKDATE_DAYS) || date > shiftDays(MAX_FUTURE_DAYS)) {
    throw invalid(
      "date_out_of_range",
      "That service date is too far from today to have come from a Signal post.",
    );
  }

  const serviceLabel = String(input.serviceLabel ?? "").trim();
  if (!SONG_SERVICE_LABELS.some((candidate) => candidate === serviceLabel)) {
    throw invalid("invalid_label", "That is not one of the service times.");
  }

  const worshipType = String(input.worshipType ?? "").trim().replace(/\s+/g, " ");
  if (worshipType.length < 1 || worshipType.length > 120) {
    throw invalid("invalid_worship_type", "Name the kind of service.");
  }

  const setlistId = String(input.setlistId ?? "").trim();
  if (setlistId !== serviceIdFor(date, serviceLabel)) {
    throw invalid(
      "setlist_id_mismatch",
      "The setlist id does not match its own date and service time.",
    );
  }

  if (!Array.isArray(input.songs)) {
    throw invalid("invalid_songs", "Send the songs that were sung.");
  }
  const songs = input.songs.map((song) =>
    typeof song === "string" ? song.trim() : "",
  );
  if (!songs.length) {
    throw invalid("empty_setlist", "A sung service has to name at least one song.");
  }
  if (songs.length > MAX_SONGS_PER_SETLIST) {
    throw invalid(
      "too_many_songs",
      `A service can hold at most ${MAX_SONGS_PER_SETLIST} songs.`,
    );
  }
  if (!songs.every((song) => SONG_KEY_PATTERN.test(song))) {
    throw invalid("invalid_song", "One of those song numbers is not a song key.");
  }

  const senderRaw = input.sender === null || input.sender === undefined
    ? ""
    : String(input.sender).trim();
  if (senderRaw.length > 160) {
    throw invalid("invalid_sender", "That sender name is too long.");
  }

  const markedAtMs = Number(input.markedAt);
  if (!Number.isFinite(markedAtMs) || markedAtMs <= 0) {
    throw invalid("invalid_marked_at", "The mark-sung time is missing.");
  }
  const markedAt = new Date(markedAtMs);
  if (Number.isNaN(markedAt.getTime())) {
    throw invalid("invalid_marked_at", "The mark-sung time is not a real time.");
  }

  const messageIdRaw = input.messageId === null || input.messageId === undefined
    ? ""
    : String(input.messageId).trim();
  if (messageIdRaw.length > 160) {
    throw invalid("invalid_message_id", "That message id is too long.");
  }

  return {
    setlistId,
    date,
    serviceLabel,
    worshipType,
    songs,
    sender: senderRaw || null,
    markedAt,
    messageId: messageIdRaw || null,
  };
}

/**
 * Union the incoming songs into the list already on the setlist.
 *
 * This is `applyMessage`'s merge in `ingest.js`, verbatim in behaviour: existing
 * order is preserved and only genuinely new songs are appended. It is what stops
 * a robot from erasing a plan a presider built by hand ten minutes earlier.
 * Duplicates already on the list stay — the live data has two setlists that list
 * one song twice, and `applySung` counts the service once regardless.
 */
function unionSongs(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  const merged = [...existing];
  incoming.forEach((song) => {
    if (!merged.includes(song)) merged.push(song);
  });
  return merged;
}

async function loadSetlistSongs(
  setlistId: string,
  db: PartnerSql,
): Promise<string[]> {
  const rows = await db.all<Row>(
    `SELECT song_key FROM worship_song_setlist_items
      WHERE setlist_id = ? ORDER BY position`,
    [setlistId],
  );
  return rows.map((row) => String(row.song_key));
}

/**
 * Record one Signal-reported service in LV Zion.
 *
 * Everything that decides an outcome happens inside one transaction under a row
 * lock on the setlist, because a presider editing the same service from a phone
 * is an ordinary Saturday. The lock is a plain single-table `FOR UPDATE` — no
 * outer join, which is the shape that broke `invitationFromToken` in Section 2
 * and the reminder claim query in Section 6.
 */
export async function ingestSignalSetlist(
  input: SignalSetlistIngestInput,
  db: PartnerSql = getPartnerDb(),
): Promise<SignalIngestResult> {
  await requireSongSchema(db);
  const clean = cleanSignalIngest(input);
  const markedAtIso = clean.markedAt.toISOString();

  const outcome = await db.transaction(async (tx) => {
    // A plain single-table lock — no outer join, which is the shape that broke
    // `invitationFromToken` in Section 2 and the reminder claim query in
    // Section 6. It locks nothing when the row does not exist yet, and that is
    // deliberate: two simultaneous creates of the same id then both INSERT, the
    // loser gets a unique violation, and the daemon retries it as a merge from
    // its outbox. An `ON CONFLICT DO NOTHING` here would be worse — the loser
    // would go on to DELETE the winner's setlist items and replace them with
    // its own, because it read an empty previous list before the winner
    // committed.
    const existing = await tx.get<Row>(
      "SELECT * FROM worship_song_setlists WHERE id = ? FOR UPDATE",
      [clean.setlistId],
    );
    const setlistRedacted = existing?.identity_redacted_at != null;

    const previousSongs = existing
      ? await loadSetlistSongs(clean.setlistId, tx)
      : [];
    const songs = unionSongs(previousSongs, clean.songs);
    if (songs.length > MAX_SONGS_PER_SETLIST) {
      throw invalid(
        "too_many_songs",
        `Adding those songs would take the service past ${MAX_SONGS_PER_SETLIST}.`,
      );
    }

    if (!existing) {
      // A setlist the robot files has no presider recorded — the person who
      // posted the numbers is a witness, not the presider — so `presider_name`
      // stays NULL and `signal_sender` carries the name. `imported_at` stays
      // NULL so the Firestore importer's `--prune` can never delete it.
      await tx.run(
        `INSERT INTO worship_song_setlists
           (id, service_date, service_label, worship_type, notes, status, sung_at,
            source, signal_sender, ingested_at, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', 'sung', ?, 'signal', ?, ?, ?, ?, ?)`,
        [
          clean.setlistId,
          clean.date,
          clean.serviceLabel,
          clean.worshipType,
          markedAtIso,
          clean.sender,
          markedAtIso,
          INGEST_ACTOR,
          markedAtIso,
          markedAtIso,
        ],
      );
    } else {
      // On a merge the setlist keeps its OWN date, label and worship type. The
      // daemon does the same in Firestore: it writes back the fetched document's
      // values, not the ones it just attributed from a message timestamp, so a
      // presider who corrected "Sabbath Day" to "Passover" keeps the correction.
      //
      // `signal_sender` and `updated_by` are held back when the row has been
      // through `worship_redact_song_identity` — retention wins over a re-ingest,
      // exactly as the Firestore importer treats a redacted row.
      await tx.run(
        `UPDATE worship_song_setlists
            SET status = 'sung',
                sung_at = ?,
                source = 'signal',
                signal_sender = CASE WHEN identity_redacted_at IS NOT NULL
                                     THEN signal_sender ELSE ? END,
                ingested_at = ?,
                updated_by = CASE WHEN identity_redacted_at IS NOT NULL
                                  THEN updated_by ELSE ? END,
                updated_at = ?
          WHERE id = ?`,
        [
          markedAtIso,
          clean.sender,
          markedAtIso,
          INGEST_ACTOR,
          markedAtIso,
          clean.setlistId,
        ],
      );
    }

    const songsChanged =
      previousSongs.length !== songs.length ||
      previousSongs.some((song, index) => song !== songs[index]);
    if (songsChanged) {
      await tx.run("DELETE FROM worship_song_setlist_items WHERE setlist_id = ?", [
        clean.setlistId,
      ]);
      // Sequential on purpose: the pool is max: 1.
      for (let index = 0; index < songs.length; index += 1) {
        await tx.run(
          `INSERT INTO worship_song_setlist_items (setlist_id, position, song_key)
           VALUES (?, ?, ?)`,
          [clean.setlistId, index + 1, songs[index]],
        );
      }
    }

    // `applySung` names the songs that gain a history entry. It skips any song
    // already carrying one for this service, which is what makes a replay from
    // the daemon's outbox a no-op and a song listed twice count once.
    const statsMap = await statsMapFor(songs, tx);
    const result = applySung(
      statsMap,
      { id: clean.setlistId, date: clean.date, songs },
      // `by` is the Signal sender, and an empty string when there is none —
      // matching `applySung(statsMap, setlist, { by: sender })` in the daemon's
      // Firestore path exactly, so the two systems store the same `marked_by`.
      { by: clean.sender ?? "", markedAt: clean.markedAt.getTime() },
    );
    const historyAdded: string[] = [];
    for (const songKey of Object.keys(result.changed)) {
      const entry = result.changed[songKey].history.find(
        (item) => item.service === clean.setlistId,
      );
      if (!entry) continue;
      // A NEW history row for a setlist that has already been through
      // `worship_redact_song_identity` must arrive redacted. `MAX_BACKDATE_DAYS`
      // is 400 — well past the six-month cutoff — so an outbox replay, or a
      // second Signal post naming one more song for an old service, would
      // otherwise write a live member's name against a pre-cutoff date and
      // quietly undo the retention pass. Existing rows are already safe:
      // `applySung` skips them and the primary key refuses them underneath.
      const written = await tx.run(
        `INSERT INTO worship_song_history
           (song_key, service_key, sung_date, marked_by, marked_at, backfilled,
            identity_redacted_at)
         VALUES (?, ?, ?, ?, ?, FALSE, ?)
         ON CONFLICT (song_key, service_key) DO NOTHING`,
        [
          songKey,
          clean.setlistId,
          entry.date,
          setlistRedacted ? null : entry.by || null,
          markedAtIso,
          setlistRedacted ? markedAtIso : null,
        ],
      );
      if (written.changes !== 0) historyAdded.push(songKey);
    }

    return { created: !existing, songs, historyAdded };
  });

  // Read back what the database actually holds, outside the transaction. These
  // counters are the trigger's, never this file's, and they are the numbers the
  // daemon compares against Firestore's.
  const historyRow = await db.get<Row>(
    "SELECT COUNT(*)::INTEGER AS count FROM worship_song_history WHERE service_key = ?",
    [clean.setlistId],
  );
  const statRows = await db.all<Row>(
    `SELECT song_key, times_sung, last_sung FROM worship_song_stats
      WHERE song_key = ANY(?::TEXT[]) ORDER BY song_key`,
    [[...new Set(outcome.songs)]],
  );

  // The service is already committed. Recording the audit row is telemetry
  // ABOUT that operation, not the operation — so it must never be the thing
  // that answers. Section 3's addendum found the opposite shape: a failing
  // `recordAuthOutcome` in a catch block turned every clean 503 into a 500. A
  // throw here would answer 500 to a daemon whose write succeeded, and it would
  // dutifully retry the whole thing.
  try {
    await recordWorshipAuditEvent(
      {
        id: newId("waud"),
        actorUserId: null,
        action: "song_setlist_signal_ingested",
        resourceType: "worship_song_setlist",
        resourceId: clean.setlistId,
        after: {
          created: outcome.created,
          songCount: outcome.songs.length,
          historyRowsAdded: outcome.historyAdded.length,
          messageId: clean.messageId,
        },
        reason: clean.sender ? `Signal post by ${clean.sender}` : "Signal post",
        createdAt: new Date().toISOString(),
      },
      db,
    );
  } catch (error) {
    console.error("song_ingest_audit_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
  }

  return {
    ok: true,
    schemaVersion: SONG_MODULE_SCHEMA_VERSION,
    setlistId: clean.setlistId,
    created: outcome.created,
    status: "sung",
    date: clean.date,
    songs: outcome.songs,
    historyAdded: outcome.historyAdded,
    historyRows: Number(historyRow?.count ?? 0),
    stats: statRows.map((row) => ({
      songKey: String(row.song_key),
      timesSung: Number(row.times_sung ?? 0),
      lastSung: row.last_sung ? dateOnly(row.last_sung) : null,
    })),
  };
}

/**
 * The counts a parity check needs, so comparing the two systems is one request
 * rather than a database session.
 *
 * Deliberately only totals and the newest Signal-written setlist id: no presider
 * names, no senders, no song lists. A parity probe should not become a way to
 * read the congregation's worship record with a daemon's token.
 */
export async function getSongIngestParity(
  db: PartnerSql = getPartnerDb(),
): Promise<SongIngestParity> {
  await requireSongSchema(db);
  const counts = await db.get<Row>(
    `SELECT
       (SELECT COUNT(*) FROM worship_song_setlists)::INTEGER AS setlists,
       (SELECT COUNT(*) FROM worship_song_setlist_items)::INTEGER AS setlist_items,
       (SELECT COUNT(*) FROM worship_song_setlists WHERE source = 'signal')::INTEGER AS signal_setlists,
       (SELECT COUNT(*) FROM worship_song_history)::INTEGER AS history_rows,
       (SELECT COUNT(*) FROM worship_song_stats)::INTEGER AS stats_rows,
       (SELECT COUNT(*) FROM worship_song_catalog WHERE active = TRUE)::INTEGER AS catalog_songs`,
    [],
  );
  const latest = await db.get<Row>(
    `SELECT id, ingested_at FROM worship_song_setlists
      WHERE source = 'signal' AND ingested_at IS NOT NULL
      ORDER BY ingested_at DESC LIMIT 1`,
    [],
  );
  return {
    ok: true,
    schemaVersion: SONG_MODULE_SCHEMA_VERSION,
    setlists: Number(counts?.setlists ?? 0),
    setlistItems: Number(counts?.setlist_items ?? 0),
    signalSetlists: Number(counts?.signal_setlists ?? 0),
    historyRows: Number(counts?.history_rows ?? 0),
    statsRows: Number(counts?.stats_rows ?? 0),
    catalogSongs: Number(counts?.catalog_songs ?? 0),
    latestSignalSetlistId: latest ? String(latest.id) : null,
    latestSignalIngestedAt: latest?.ingested_at
      ? new Date(String(latest.ingested_at)).toISOString()
      : null,
  };
}
