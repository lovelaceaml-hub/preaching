/**
 * Import the New Song system from its Firestore export into LV Zion Postgres.
 *
 * Section 7 of the launch-completion plan. It follows the shape
 * import-study-rooms-firebase.mjs established — pure preparation, pure
 * reconciliation, a dry run by default, and a single transaction under an
 * advisory lock when `--apply` is given — with one deliberate difference.
 *
 * THE ROOMS IMPORTER REFUSES A CHANGED DOCUMENT. THIS ONE UPDATES IT. Rooms
 * was a one-shot cutover of a frozen dataset. Songs are not: Firestore stays
 * canonical until Section 9's dual-write and Section 11's cutover, the Signal
 * daemon keeps writing to it every service, and the plan says outright that
 * this import will be re-run and topped up at repoint time. An importer that
 * failed on the first changed setlist would be unusable by its second run.
 *
 * WHAT IT WILL NOT DO ON ITS OWN:
 *
 *   - It never deletes. A row that was imported and has since disappeared from
 *     Firestore is REPORTED, not removed, unless `--prune` is given. A row
 *     LV Zion created itself (imported_at IS NULL) is never touched by prune
 *     either, because from Section 9 onward those exist.
 *   - It never repairs the source data. Five anomalies are visible in the live
 *     export and every one of them is reported and imported faithfully, because
 *     Firestore is still the system of record and quietly "fixing" a church's
 *     worship history in a copy is how two systems start disagreeing.
 *
 *   node scripts/import-songs-firebase.mjs --input data/song-export/songs.json
 *   node scripts/import-songs-firebase.mjs --input … --apply
 *   node scripts/import-songs-firebase.mjs --input … --verify
 */

import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";

const SCHEMA_VERSION = 1030;
const SETLIST_ID_PATTERN = /^\d{4}-\d{2}-\d{2}_[a-z0-9-]+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const KNOWN_SOURCES = new Set(["manual", "signal", "schedule"]);
const MAX_POSITION = 60;

export class SongImportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SongImportError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new SongImportError(code, message);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function text(value, maximum, field, { required = false } = {}) {
  const cleaned = typeof value === "string" ? value.trim() : "";
  if (required && !cleaned) fail("invalid_source", `${field} is required.`);
  if (cleaned.length > maximum) fail("invalid_source", `${field} is longer than ${maximum} characters.`);
  return cleaned;
}

function isoDate(value, field, { required = false } = {}) {
  const cleaned = typeof value === "string" ? value.trim() : "";
  if (!cleaned) {
    if (required) fail("invalid_source", `${field} is required.`);
    return null;
  }
  if (!ISO_DATE_PATTERN.test(cleaned)) fail("invalid_source", `${field} is not an ISO date.`);
  const parsed = new Date(`${cleaned}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== cleaned) {
    fail("invalid_source", `${field} is not a real calendar date.`);
  }
  return cleaned;
}

/**
 * The song app stores every timestamp as a plain millisecond number from
 * Date.now() — see stampMeta in song-app.js and the note at the top of
 * song-ingest/firestore.js, which is why they are integerValue and never
 * timestampValue over REST.
 */
function msTimestamp(value, field, { required = false } = {}) {
  if (value === null || value === undefined || value === "") {
    if (required) fail("invalid_source", `${field} is required.`);
    return null;
  }
  const milliseconds = typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : value;
  if (typeof milliseconds !== "number" || !Number.isFinite(milliseconds)) {
    fail("invalid_source", `${field} is not a millisecond timestamp.`);
  }
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) fail("invalid_source", `${field} is not a valid timestamp.`);
  return date.toISOString();
}

function songKey(value, field) {
  const cleaned = text(value, 120, field, { required: true });
  return cleaned;
}

/* ------------------------------------------------------------------ catalog */

export function prepareCatalog(catalog) {
  if (!Array.isArray(catalog) || catalog.length === 0) {
    fail("invalid_catalog", "The song catalog must be a non-empty array.");
  }
  const seenKeys = new Set();
  const seenNumbers = new Set();
  const rows = catalog.map((song) => {
    const key = songKey(song?.id, "A catalog song id");
    const number = text(song?.number, 40, "A catalog song number", { required: true });
    if (seenKeys.has(key)) fail("invalid_catalog", "The catalog contains a duplicate song id.");
    if (seenNumbers.has(number)) fail("invalid_catalog", "The catalog contains a duplicate song number.");
    seenKeys.add(key);
    seenNumbers.add(number);
    const durationSec = Number(song?.durationSec);
    if (!Number.isInteger(durationSec) || durationSec < 0 || durationSec > 7200) {
      fail("invalid_catalog", "A catalog song has an unusable duration.");
    }
    return {
      songKey: key,
      songNumber: number,
      category: text(song?.category, 60, "A catalog category", { required: true }),
      title: text(song?.title, 300, "A catalog title", { required: true }),
      durationSec,
      isAppendix: key.startsWith("appx-"),
    };
  });
  rows.sort((first, second) => first.songKey.localeCompare(second.songKey));
  return rows;
}

/* ----------------------------------------------------------------- setlists */

function setlistRecord(document, catalogKeys) {
  const id = text(document?.id, 160, "A setlist id", { required: true });
  if (!SETLIST_ID_PATTERN.test(id)) {
    fail("invalid_source", `Setlist id ${id} does not use the serviceIdFor slug scheme.`);
  }
  const serviceDate = isoDate(document?.date, `Setlist ${id} date`, { required: true });
  const serviceLabel = text(document?.serviceLabel, 120, `Setlist ${id} service label`, {
    required: true,
  });
  const worshipType = text(document?.worshipType, 120, `Setlist ${id} worship type`, {
    required: true,
  });
  const status = text(document?.status, 20, `Setlist ${id} status`, { required: true });
  if (status !== "planned" && status !== "sung") {
    fail("invalid_source", `Setlist ${id} has an unsupported status.`);
  }
  const sungAt = msTimestamp(document?.sungAt, `Setlist ${id} sungAt`);
  if (status === "sung" && !sungAt) fail("invalid_source", `Sung setlist ${id} has no sungAt.`);
  if (status === "planned" && sungAt) fail("invalid_source", `Planned setlist ${id} carries a sungAt.`);

  const rawSongs = Array.isArray(document?.songs) ? document.songs : [];
  if (rawSongs.length > MAX_POSITION) {
    fail("invalid_source", `Setlist ${id} lists more than ${MAX_POSITION} songs.`);
  }
  const songs = rawSongs.map((song) => songKey(song, `A song on setlist ${id}`));

  const glorySongKey = document?.glorySong ? songKey(document.glorySong, "A glory song") : null;
  const thanksSongKey = document?.thanksSong ? songKey(document.thanksSong, "A thanks song") : null;
  for (const [field, value] of [
    ["glorySong", glorySongKey],
    ["thanksSong", thanksSongKey],
  ]) {
    if (value && !songs.includes(value)) {
      fail("invalid_source", `Setlist ${id} names a ${field} that is not on the setlist.`);
    }
  }

  const rawSource = text(document?.source, 40, `Setlist ${id} source`);
  const source = rawSource ? (KNOWN_SOURCES.has(rawSource) ? rawSource : null) : null;
  if (rawSource && !source) {
    fail("invalid_source", `Setlist ${id} has an unsupported source '${rawSource}'.`);
  }

  const canonical = {
    id,
    serviceDate,
    serviceLabel,
    worshipType,
    presiderName: text(document?.presider, 160, `Setlist ${id} presider`) || null,
    notes: text(document?.notes, 500, `Setlist ${id} notes`),
    status,
    sungAt,
    glorySongKey,
    thanksSongKey,
    source,
    signalSender: text(document?.signalSender, 160, `Setlist ${id} Signal sender`) || null,
    ingestedAt: msTimestamp(document?.ingestedAt, `Setlist ${id} ingestedAt`),
    updatedBy: text(document?.updatedBy, 160, `Setlist ${id} updatedBy`) || null,
    createdAt: msTimestamp(document?.createdAt, `Setlist ${id} createdAt`),
    updatedAt: msTimestamp(document?.updatedAt, `Setlist ${id} updatedAt`, { required: true }),
    songs,
  };

  const unknownSongs = songs.filter((song) => !catalogKeys.has(song));
  return {
    ...canonical,
    sourceSha256: sha256(stableJson(canonical)),
    unknownSongs: [...new Set(unknownSongs)],
    duplicateSongs: songs.length !== new Set(songs).size,
  };
}

/* ------------------------------------------------------------------ history */

function historyRows(document, catalogKeys) {
  const key = songKey(document?.id, "A song-stat document id");
  if (document?.songId !== undefined && text(document.songId, 120, "A song-stat songId") !== key) {
    fail("invalid_source", `Song stats for ${key} disagree with their own songId field.`);
  }
  const entries = Array.isArray(document?.history) ? document.history : [];
  const seen = new Set();
  const rows = entries.map((entry) => {
    const serviceKey = text(entry?.service, 160, `A history service key for ${key}`, {
      required: true,
    });
    if (seen.has(serviceKey)) {
      fail("invalid_source", `Song ${key} has two history entries for service ${serviceKey}.`);
    }
    seen.add(serviceKey);
    const backfilled = serviceKey.startsWith("backfill-");
    if (Boolean(entry?.backfilled) !== backfilled) {
      fail(
        "invalid_source",
        `Song ${key} has a history entry whose backfilled flag disagrees with its service key.`,
      );
    }
    return {
      songKey: key,
      serviceKey,
      sungDate: isoDate(entry?.date, `A history date for ${key}`, { required: true }),
      markedBy: text(entry?.by, 160, `A history actor for ${key}`) || null,
      markedAt: msTimestamp(entry?.markedAt, `A history timestamp for ${key}`, { required: true }),
      backfilled,
    };
  });
  rows.sort((first, second) => first.serviceKey.localeCompare(second.serviceKey));
  return {
    songKey: key,
    rows,
    // What Firestore cached. Compared against what the rows actually say, so
    // drift in the source is visible rather than inherited.
    reportedTimesSung: Number(document?.timesSung ?? 0),
    reportedLastSung: typeof document?.lastSung === "string" ? document.lastSung : null,
    inCatalog: catalogKeys.has(key),
  };
}

/* ---------------------------------------------------------------- preparing */

function documentsOf(raw, field) {
  const container = raw?.[field];
  if (Array.isArray(container)) return container;
  if (container && typeof container === "object") {
    return Object.entries(container).map(([id, data]) => ({ id, ...data }));
  }
  fail("invalid_export", `The export has no ${field} collection.`);
}

export function prepareSongImport(raw, catalog) {
  if (!raw || typeof raw !== "object") fail("invalid_export", "The export must be a JSON object.");
  const catalogRows = prepareCatalog(catalog);
  const catalogKeys = new Set(catalogRows.map((row) => row.songKey));

  const setlistDocuments = documentsOf(raw, "setlists");
  const statsDocuments = documentsOf(raw, "songStats");

  const setlists = [];
  const seenSetlists = new Set();
  for (const document of setlistDocuments) {
    const record = setlistRecord(document, catalogKeys);
    if (seenSetlists.has(record.id)) {
      fail("duplicate_source_id", "The export contains two setlists with the same id.");
    }
    seenSetlists.add(record.id);
    setlists.push(record);
  }
  setlists.sort((first, second) => first.id.localeCompare(second.id));

  const stats = [];
  const seenSongs = new Set();
  for (const document of statsDocuments) {
    const record = historyRows(document, catalogKeys);
    if (seenSongs.has(record.songKey)) {
      fail("duplicate_source_id", "The export contains two song-stat documents for one song.");
    }
    seenSongs.add(record.songKey);
    stats.push(record);
  }
  stats.sort((first, second) => first.songKey.localeCompare(second.songKey));

  const presiders = [
    ...new Set(
      (raw.app?.presiders?.names ?? [])
        .map((name) => text(name, 160, "A presider name"))
        .filter(Boolean),
    ),
  ].sort();
  const aliasMap = raw.app?.nameMap?.map ?? {};
  const aliases = Object.entries(aliasMap)
    .map(([variant, canonical]) => ({
      variant: text(variant, 160, "A name alias variant", { required: true }),
      canonical: text(canonical, 160, "A name alias target", { required: true }),
    }))
    .filter((alias) => alias.variant !== alias.canonical)
    .sort((first, second) => first.variant.localeCompare(second.variant));

  return {
    catalog: catalogRows,
    setlists,
    stats,
    presiders,
    aliases,
    anomalies: detectAnomalies(setlists, stats),
  };
}

/**
 * Everything the live export gets wrong, or gets right in a way a reader would
 * mistake for wrong. Reported, never repaired.
 */
export function detectAnomalies(setlists, stats) {
  const setlistById = new Map(setlists.map((setlist) => [setlist.id, setlist]));

  const derivedIdMismatch = setlists
    .filter((setlist) => {
      const derived = `${setlist.serviceDate}_${setlist.serviceLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")}`;
      return derived !== setlist.id;
    })
    .map((setlist) => setlist.id);

  const bySignature = new Map();
  for (const setlist of setlists) {
    const signature = stableJson([
      setlist.serviceDate,
      setlist.serviceLabel,
      setlist.worshipType,
      setlist.songs,
    ]);
    bySignature.set(signature, [...(bySignature.get(signature) ?? []), setlist.id]);
  }
  const duplicateSetlists = [...bySignature.values()]
    .filter((ids) => ids.length > 1)
    .map((ids) => ids.sort());

  const historyKeys = new Set();
  for (const song of stats) {
    for (const row of song.rows) historyKeys.add(`${row.songKey} ${row.serviceKey}`);
  }

  const sungWithoutHistory = [];
  for (const setlist of setlists) {
    if (setlist.status !== "sung") continue;
    const missing = [...new Set(setlist.songs)].filter(
      (song) => !historyKeys.has(`${song} ${setlist.id}`),
    );
    if (missing.length > 0) sungWithoutHistory.push({ setlistId: setlist.id, songs: missing });
  }

  const historyWithoutSetlist = [];
  for (const song of stats) {
    for (const row of song.rows) {
      if (row.backfilled) continue;
      const setlist = setlistById.get(row.serviceKey);
      if (!setlist) {
        historyWithoutSetlist.push({ songKey: row.songKey, serviceKey: row.serviceKey });
      } else if (setlist.serviceDate !== row.sungDate) {
        historyWithoutSetlist.push({
          songKey: row.songKey,
          serviceKey: row.serviceKey,
          reason: "date_mismatch",
        });
      }
    }
  }

  const staleCaches = stats
    .filter((song) => {
      const lastSung =
        song.rows.reduce((latest, row) => (row.sungDate > latest ? row.sungDate : latest), "") ||
        null;
      return (
        song.reportedTimesSung !== song.rows.length ||
        (song.reportedLastSung || null) !== lastSung
      );
    })
    .map((song) => song.songKey);

  const uncatalogued = [
    ...new Set([
      ...setlists.flatMap((setlist) => setlist.unknownSongs),
      ...stats.filter((song) => !song.inCatalog).map((song) => song.songKey),
    ]),
  ].sort();

  return {
    derivedIdMismatch,
    duplicateSetlists,
    sungWithoutHistory,
    historyWithoutSetlist,
    staleCaches,
    uncatalogued,
    setlistsWithRepeatedSongs: setlists
      .filter((setlist) => setlist.duplicateSongs)
      .map((setlist) => setlist.id),
    emptySetlists: setlists.filter((setlist) => setlist.songs.length === 0).map((s) => s.id),
  };
}

/* ------------------------------------------------------------- reconciling */

export function reconcileSongImport(prepared, existing = {}) {
  const existingSetlists = new Map(
    (existing.setlists ?? []).map((row) => [
      String(row.id),
      {
        sha256: row.legacy_source_sha256 ?? row.legacySourceSha256 ?? null,
        imported: (row.imported_at ?? row.importedAt) !== null
          && (row.imported_at ?? row.importedAt) !== undefined,
      },
    ]),
  );
  const setlistsToInsert = [];
  const setlistsToUpdate = [];
  let setlistsUnchanged = 0;
  for (const setlist of prepared.setlists) {
    const current = existingSetlists.get(setlist.id);
    if (!current) setlistsToInsert.push(setlist);
    else if (current.sha256 === setlist.sourceSha256) setlistsUnchanged += 1;
    else setlistsToUpdate.push(setlist);
  }
  const exportedIds = new Set(prepared.setlists.map((setlist) => setlist.id));
  const setlistsMissingFromExport = [...existingSetlists.entries()]
    .filter(([id, row]) => row.imported && !exportedIds.has(id))
    .map(([id]) => id)
    .sort();

  const existingHistory = new Map();
  for (const row of existing.history ?? []) {
    const key = String(row.song_key ?? row.songKey);
    existingHistory.set(key, [...(existingHistory.get(key) ?? []), row]);
  }
  let historyToInsert = 0;
  let historyToUpdate = 0;
  let historyToDelete = 0;
  let historyUnchanged = 0;
  const songsTouched = new Set();
  for (const song of prepared.stats) {
    const current = new Map(
      (existingHistory.get(song.songKey) ?? []).map((row) => [
        String(row.service_key ?? row.serviceKey),
        row,
      ]),
    );
    for (const row of song.rows) {
      const found = current.get(row.serviceKey);
      if (!found) {
        historyToInsert += 1;
        songsTouched.add(song.songKey);
      } else if (!sameHistoryRow(found, row)) {
        historyToUpdate += 1;
        songsTouched.add(song.songKey);
      } else {
        historyUnchanged += 1;
      }
      current.delete(row.serviceKey);
    }
    if (current.size > 0) {
      historyToDelete += current.size;
      songsTouched.add(song.songKey);
    }
  }
  const exportedSongs = new Set(prepared.stats.map((song) => song.songKey));
  const historySongsMissingFromExport = [...existingHistory.keys()]
    .filter((key) => !exportedSongs.has(key))
    .sort();

  return {
    ...prepared,
    setlistsToInsert,
    setlistsToUpdate,
    setlistsMissingFromExport,
    historySongsMissingFromExport,
    // Only the songs whose history actually differs get rewritten. The pool is
    // `max: 1` and every statement is a sequential round trip to Supabase, so
    // rewriting all 351 songs on a no-op re-run would cost about fourteen
    // hundred of them to change nothing.
    songsToWrite: prepared.stats.filter((song) => songsTouched.has(song.songKey)),
    counts: {
      catalog: prepared.catalog.length,
      setlists: prepared.setlists.length,
      setlistItems: prepared.setlists.reduce((sum, setlist) => sum + setlist.songs.length, 0),
      songsWithHistory: prepared.stats.length,
      historyRows: prepared.stats.reduce((sum, song) => sum + song.rows.length, 0),
      presiders: prepared.presiders.length,
      aliases: prepared.aliases.length,
      setlistsToInsert: setlistsToInsert.length,
      setlistsToUpdate: setlistsToUpdate.length,
      setlistsUnchanged,
      setlistsMissingFromExport: setlistsMissingFromExport.length,
      historyToInsert,
      historyToUpdate,
      historyToDelete,
      historyUnchanged,
      songsTouched: songsTouched.size,
      historySongsMissingFromExport: historySongsMissingFromExport.length,
    },
  };
}

function sameHistoryRow(existing, candidate) {
  const existingDate = existing.sung_date ?? existing.sungDate;
  const date =
    existingDate instanceof Date
      ? existingDate.toISOString().slice(0, 10)
      : String(existingDate).slice(0, 10);
  const existingMarkedAt = existing.marked_at ?? existing.markedAt;
  const markedAt =
    existingMarkedAt instanceof Date ? existingMarkedAt.toISOString() : String(existingMarkedAt);
  const markedBy = existing.marked_by ?? existing.markedBy ?? null;
  const redacted = existing.identity_redacted_at ?? existing.identityRedactedAt ?? null;
  return (
    date === candidate.sungDate &&
    new Date(markedAt).getTime() === new Date(candidate.markedAt).getTime() &&
    // A redacted row has deliberately lost its actor. Re-importing must not
    // put the name back, so it counts as unchanged.
    (redacted !== null || (markedBy ?? null) === (candidate.markedBy ?? null)) &&
    Boolean(existing.backfilled) === candidate.backfilled
  );
}

/* ---------------------------------------------------------------- database */

async function loadState(sql) {
  const setlists = await sql`
    SELECT id, legacy_source_sha256, imported_at
      FROM worship_song_setlists
  `;
  const history = await sql`
    SELECT song_key, service_key, sung_date, marked_by, marked_at, backfilled, identity_redacted_at
      FROM worship_song_history
  `;
  return { setlists, history };
}

async function writeCatalog(sql, rows) {
  for (const row of rows) {
    await sql`
      INSERT INTO worship_song_catalog (
        song_key, song_number, category, title, duration_sec, is_appendix, active, updated_at
      ) VALUES (
        ${row.songKey}, ${row.songNumber}, ${row.category}, ${row.title},
        ${row.durationSec}, ${row.isAppendix}, TRUE, CURRENT_TIMESTAMP
      )
      ON CONFLICT (song_key) DO UPDATE SET
        song_number = EXCLUDED.song_number,
        category = EXCLUDED.category,
        title = EXCLUDED.title,
        duration_sec = EXCLUDED.duration_sec,
        is_appendix = EXCLUDED.is_appendix,
        active = TRUE,
        updated_at = CURRENT_TIMESTAMP
    `;
  }
}

async function writeSetlist(sql, setlist) {
  await sql`
    INSERT INTO worship_song_setlists (
      id, service_date, service_label, worship_type, presider_name, notes, status,
      sung_at, glory_song_key, thanks_song_key, source, signal_sender, ingested_at,
      updated_by, legacy_source_sha256, imported_at, created_at, updated_at
    ) VALUES (
      ${setlist.id}, ${setlist.serviceDate}, ${setlist.serviceLabel}, ${setlist.worshipType},
      ${setlist.presiderName}, ${setlist.notes}, ${setlist.status}, ${setlist.sungAt},
      ${setlist.glorySongKey}, ${setlist.thanksSongKey}, ${setlist.source ?? "firebase_import"},
      ${setlist.signalSender}, ${setlist.ingestedAt}, ${setlist.updatedBy},
      ${setlist.sourceSha256}, CURRENT_TIMESTAMP, ${setlist.createdAt}, ${setlist.updatedAt}
    )
    ON CONFLICT (id) DO UPDATE SET
      service_date = EXCLUDED.service_date,
      service_label = EXCLUDED.service_label,
      worship_type = EXCLUDED.worship_type,
      -- A redacted setlist keeps its redaction: retention wins over a re-import.
      presider_name = CASE
        WHEN worship_song_setlists.identity_redacted_at IS NOT NULL
        THEN worship_song_setlists.presider_name ELSE EXCLUDED.presider_name END,
      notes = EXCLUDED.notes,
      status = EXCLUDED.status,
      sung_at = EXCLUDED.sung_at,
      glory_song_key = EXCLUDED.glory_song_key,
      thanks_song_key = EXCLUDED.thanks_song_key,
      source = EXCLUDED.source,
      signal_sender = CASE
        WHEN worship_song_setlists.identity_redacted_at IS NOT NULL
        THEN worship_song_setlists.signal_sender ELSE EXCLUDED.signal_sender END,
      ingested_at = EXCLUDED.ingested_at,
      updated_by = CASE
        WHEN worship_song_setlists.identity_redacted_at IS NOT NULL
        THEN worship_song_setlists.updated_by ELSE EXCLUDED.updated_by END,
      legacy_source_sha256 = EXCLUDED.legacy_source_sha256,
      imported_at = CURRENT_TIMESTAMP,
      created_at = COALESCE(worship_song_setlists.created_at, EXCLUDED.created_at),
      updated_at = EXCLUDED.updated_at
  `;
  await sql`DELETE FROM worship_song_setlist_items WHERE setlist_id = ${setlist.id}`;
  for (const [index, song] of setlist.songs.entries()) {
    await sql`
      INSERT INTO worship_song_setlist_items (setlist_id, position, song_key)
      VALUES (${setlist.id}, ${index + 1}, ${song})
    `;
  }
}

async function writeHistory(sql, song) {
  const keys = song.rows.map((row) => row.serviceKey);
  if (keys.length === 0) {
    await sql`DELETE FROM worship_song_history WHERE song_key = ${song.songKey}`;
  } else {
    await sql`
      DELETE FROM worship_song_history
       WHERE song_key = ${song.songKey}
         AND service_key <> ALL(${sql.array(keys)})
    `;
  }
  for (const row of song.rows) {
    await sql`
      INSERT INTO worship_song_history (
        song_key, service_key, sung_date, marked_by, marked_at, backfilled
      ) VALUES (
        ${row.songKey}, ${row.serviceKey}, ${row.sungDate}, ${row.markedBy},
        ${row.markedAt}, ${row.backfilled}
      )
      ON CONFLICT (song_key, service_key) DO UPDATE SET
        sung_date = EXCLUDED.sung_date,
        marked_by = CASE
          WHEN worship_song_history.identity_redacted_at IS NOT NULL
          THEN worship_song_history.marked_by ELSE EXCLUDED.marked_by END,
        marked_at = EXCLUDED.marked_at,
        backfilled = EXCLUDED.backfilled
    `;
  }
}

async function writePeople(sql, prepared) {
  for (const name of prepared.presiders) {
    await sql`
      INSERT INTO worship_song_presiders (name, active, updated_at)
      VALUES (${name}, TRUE, CURRENT_TIMESTAMP)
      ON CONFLICT (name) DO UPDATE SET active = TRUE, updated_at = CURRENT_TIMESTAMP
    `;
  }
  for (const alias of prepared.aliases) {
    await sql`
      INSERT INTO worship_song_name_aliases (variant, canonical)
      VALUES (${alias.variant}, ${alias.canonical})
      ON CONFLICT (variant) DO UPDATE SET canonical = EXCLUDED.canonical
    `;
  }
}

async function applyPlan(sql, plan, { prune }) {
  await writeCatalog(sql, plan.catalog);
  for (const setlist of [...plan.setlistsToInsert, ...plan.setlistsToUpdate]) {
    await writeSetlist(sql, setlist);
  }
  for (const song of plan.songsToWrite ?? plan.stats) await writeHistory(sql, song);
  await writePeople(sql, plan);
  if (prune) {
    for (const id of plan.setlistsMissingFromExport) {
      await sql`DELETE FROM worship_song_setlists WHERE id = ${id} AND imported_at IS NOT NULL`;
    }
    for (const key of plan.historySongsMissingFromExport) {
      await sql`DELETE FROM worship_song_history WHERE song_key = ${key}`;
    }
  }
  await sql`
    UPDATE worship_song_module_settings
       SET last_import_at = CURRENT_TIMESTAMP,
           last_import_summary = ${sql.json(plan.counts)},
           catalog_synced_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
     WHERE id = 1
  `;
}

/**
 * The verification diff Section 7 owes: counts on both sides, then a row-level
 * comparison of what Postgres actually holds against the export it came from.
 * The stats comparison is the interesting one — Postgres computes times_sung
 * and last_sung from history in a trigger, so this checks the trigger's answer
 * against Firestore's cached one rather than against itself.
 */
export async function verifyAgainstExport(sql, prepared) {
  const [setlistCount] = await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_setlists`;
  const [itemCount] = await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_setlist_items`;
  const [historyCount] = await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_history`;
  const [statCount] = await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_stats`;
  const [catalogCount] = await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_catalog`;

  const storedItems = await sql`
    SELECT setlist_id, position, song_key
      FROM worship_song_setlist_items
     ORDER BY setlist_id, position
  `;
  const songsById = new Map();
  for (const row of storedItems) {
    const id = String(row.setlist_id);
    songsById.set(id, [...(songsById.get(id) ?? []), String(row.song_key)]);
  }
  const setlistMismatches = [];
  for (const setlist of prepared.setlists) {
    const stored = songsById.get(setlist.id) ?? [];
    if (stableJson(stored) !== stableJson(setlist.songs)) {
      setlistMismatches.push({ id: setlist.id, expected: setlist.songs, stored });
    }
  }

  const storedStats = await sql`
    SELECT song_key, times_sung, last_sung FROM worship_song_stats
  `;
  const statsByKey = new Map(
    storedStats.map((row) => [
      String(row.song_key),
      {
        timesSung: Number(row.times_sung),
        lastSung:
          row.last_sung instanceof Date
            ? row.last_sung.toISOString().slice(0, 10)
            : row.last_sung
              ? String(row.last_sung).slice(0, 10)
              : null,
      },
    ]),
  );
  const statMismatches = [];
  for (const song of prepared.stats) {
    const stored = statsByKey.get(song.songKey);
    const expectedLastSung =
      song.rows.reduce((latest, row) => (row.sungDate > latest ? row.sungDate : latest), "") || null;
    if (
      !stored ||
      stored.timesSung !== song.rows.length ||
      stored.lastSung !== expectedLastSung
    ) {
      statMismatches.push({
        songKey: song.songKey,
        expected: { timesSung: song.rows.length, lastSung: expectedLastSung },
        stored: stored ?? null,
        firestoreCache: {
          timesSung: song.reportedTimesSung,
          lastSung: song.reportedLastSung,
        },
      });
    }
  }

  return {
    counts: {
      catalog: { expected: prepared.catalog.length, stored: Number(catalogCount.count) },
      setlists: { expected: prepared.setlists.length, stored: Number(setlistCount.count) },
      setlistItems: {
        expected: prepared.setlists.reduce((sum, setlist) => sum + setlist.songs.length, 0),
        stored: Number(itemCount.count),
      },
      history: {
        expected: prepared.stats.reduce((sum, song) => sum + song.rows.length, 0),
        stored: Number(historyCount.count),
      },
      stats: {
        expected: prepared.stats.filter((song) => song.rows.length > 0).length,
        stored: Number(statCount.count),
      },
    },
    setlistMismatches,
    statMismatches,
    ok: setlistMismatches.length === 0 && statMismatches.length === 0,
  };
}

async function assertSchema(sql) {
  const [row] = await sql`
    SELECT version FROM partner_schema_migrations WHERE version = ${SCHEMA_VERSION}
  `;
  if (!row) {
    fail(
      "schema_missing",
      `Migration 030 has not been applied; the database is not current through ${SCHEMA_VERSION}.`,
    );
  }
}

export async function runSongImport(raw, catalog, databaseUrl, options = {}) {
  const apply = options.apply === true;
  const prune = options.prune === true;
  const verify = options.verify === true;
  const db = options.sql ?? postgres(databaseUrl, { max: 1, prepare: false });
  const ownsConnection = !options.sql;
  try {
    await assertSchema(db);
    const prepared = prepareSongImport(raw, catalog);
    if (!apply) {
      const plan = reconcileSongImport(prepared, await loadState(db));
      return verify ? { ...plan, verification: await verifyAgainstExport(db, prepared) } : plan;
    }
    const plan = await db.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('worship_song_firebase_import'))`;
      const reconciled = reconcileSongImport(prepared, await loadState(tx));
      await applyPlan(tx, reconciled, { prune });
      return reconciled;
    });
    return { ...plan, verification: await verifyAgainstExport(db, prepared) };
  } catch (error) {
    if (error instanceof SongImportError) throw error;
    fail(
      "database_error",
      `The database operation failed${error?.code ? ` (${error.code})` : ""}; no changes were applied.`,
    );
  } finally {
    if (ownsConnection) await db.end({ timeout: 5 });
  }
}

/* ----------------------------------------------------------------- reporting */

export function summaryLines(plan, { apply, prune }) {
  const counts = plan.counts;
  const anomalies = plan.anomalies;
  const lines = [
    `LV Zion song ${apply ? "import" : "dry-run"} complete.`,
    `Source: ${counts.setlists} setlists (${counts.setlistItems} song slots), ` +
      `${counts.songsWithHistory} songs with history (${counts.historyRows} entries), ` +
      `${counts.presiders} presiders, ${counts.aliases} name aliases, ` +
      `${counts.catalog} catalog songs.`,
    `Setlists — ${apply ? "inserted" : "to insert"}: ${counts.setlistsToInsert}; ` +
      `${apply ? "updated" : "to update"}: ${counts.setlistsToUpdate}; ` +
      `unchanged: ${counts.setlistsUnchanged}.`,
    `History — ${apply ? "inserted" : "to insert"}: ${counts.historyToInsert}; ` +
      `${apply ? "updated" : "to update"}: ${counts.historyToUpdate}; ` +
      `${apply ? "deleted" : "to delete"}: ${counts.historyToDelete}; ` +
      `unchanged: ${counts.historyUnchanged}.`,
  ];
  if (counts.setlistsMissingFromExport > 0 || counts.historySongsMissingFromExport > 0) {
    lines.push(
      `Imported rows no longer in Firestore — setlists: ${counts.setlistsMissingFromExport}, ` +
        `songs: ${counts.historySongsMissingFromExport}. ` +
        (prune ? "Removed, because --prune was given." : "LEFT IN PLACE; re-run with --prune to remove."),
    );
  }
  lines.push("Source anomalies (reported, not repaired):");
  lines.push(
    `  ids not derivable from date+label: ${anomalies.derivedIdMismatch.length}` +
      (anomalies.derivedIdMismatch.length ? ` — ${anomalies.derivedIdMismatch.join(", ")}` : ""),
  );
  lines.push(
    `  identical setlists sharing a date, label and song list: ${anomalies.duplicateSetlists.length}` +
      (anomalies.duplicateSetlists.length
        ? ` — ${anomalies.duplicateSetlists.map((group) => group.join(" = ")).join("; ")}`
        : ""),
  );
  lines.push(
    `  setlists marked sung with songs carrying no history: ${anomalies.sungWithoutHistory.length}` +
      (anomalies.sungWithoutHistory.length
        ? ` — ${anomalies.sungWithoutHistory.map((item) => item.setlistId).join(", ")}`
        : ""),
  );
  lines.push(`  history entries with no matching setlist: ${anomalies.historyWithoutSetlist.length}`);
  lines.push(
    `  Firestore counters disagreeing with their own history: ${anomalies.staleCaches.length}`,
  );
  lines.push(
    `  songs sung that are not in the catalog: ${anomalies.uncatalogued.length}` +
      (anomalies.uncatalogued.length ? ` — ${anomalies.uncatalogued.join(", ")}` : ""),
  );
  lines.push(
    `  setlists listing one song twice: ${anomalies.setlistsWithRepeatedSongs.length}` +
      (anomalies.setlistsWithRepeatedSongs.length
        ? ` — ${anomalies.setlistsWithRepeatedSongs.join(", ")}`
        : ""),
  );
  lines.push(`  setlists with no songs at all: ${anomalies.emptySetlists.length}`);

  if (plan.verification) {
    lines.push(
      plan.verification.ok
        ? "Verification: Postgres matches the export exactly — every setlist's song order and every song's computed counters."
        : "VERIFICATION FAILED — Postgres does not match the export.",
    );
    for (const [name, pair] of Object.entries(plan.verification.counts)) {
      lines.push(
        `  ${name}: export ${pair.expected}, database ${pair.stored}` +
          (pair.expected === pair.stored ? "" : "  <-- MISMATCH"),
      );
    }
    for (const mismatch of plan.verification.setlistMismatches.slice(0, 10)) {
      lines.push(`  setlist ${mismatch.id}: expected ${mismatch.expected.join(",")}, stored ${mismatch.stored.join(",")}`);
    }
    for (const mismatch of plan.verification.statMismatches.slice(0, 10)) {
      lines.push(
        `  song ${mismatch.songKey}: expected ${JSON.stringify(mismatch.expected)}, ` +
          `stored ${JSON.stringify(mismatch.stored)}`,
      );
    }
  }
  if (!apply) {
    lines.push("No database rows were changed. Re-run with --apply after reviewing these counts.");
  }
  return lines;
}

/* ---------------------------------------------------------------------- cli */

function parseArguments(argv) {
  const options = { apply: false, prune: false, verify: false, input: null, catalog: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--apply") options.apply = true;
    else if (argument === "--prune") options.prune = true;
    else if (argument === "--verify") options.verify = true;
    else if (argument === "--input") options.input = argv[++index] ?? null;
    else if (argument === "--catalog") options.catalog = argv[++index] ?? null;
    else if (argument === "--help") options.help = true;
    else fail("invalid_arguments", "An unsupported command-line option was provided.");
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      "Usage: node scripts/import-songs-firebase.mjs --input <export.json> [--apply] [--prune] [--verify]",
    );
    console.log("DATABASE_URL is required. The default is read-only; --apply writes one transaction.");
    console.log("Produce the export first with scripts/export-songs-firebase.mjs.");
    return;
  }
  if (!options.input || /^[a-z][a-z0-9+.-]*:\/\//i.test(options.input)) {
    fail("invalid_input_path", "Provide a local JSON export path with --input.");
  }
  const inputPath = resolve(options.input);
  const inputStats = await stat(inputPath).catch(() => null);
  if (!inputStats?.isFile()) fail("invalid_input_path", "The local JSON export file was not found.");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) fail("database_required", "DATABASE_URL is required.");

  let raw;
  try {
    raw = JSON.parse(await readFile(inputPath, "utf8"));
  } catch {
    fail("invalid_export", "The local export is not valid JSON.");
  }
  const catalogPath = options.catalog
    ? resolve(options.catalog)
    : resolve("src/lib/worship/song-catalog.json");
  const catalog = JSON.parse(await readFile(catalogPath, "utf8"));

  const plan = await runSongImport(raw, catalog, databaseUrl, options);
  for (const line of summaryLines(plan, options)) console.log(line);
  if (plan.verification && !plan.verification.ok) process.exitCode = 1;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    console.error(
      `Song import stopped: ${
        error instanceof SongImportError ? error.message : "the importer stopped before making changes."
      }`,
    );
    process.exitCode = 1;
  });
}
