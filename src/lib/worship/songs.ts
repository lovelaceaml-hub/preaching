/**
 * The New Song planner's service layer — Section 8 of the launch-completion plan.
 *
 * Section 7 gave the song module a home in Postgres (migration 030) and a
 * faithful port of the shared arithmetic (`song-lib.ts`). This file is the only
 * thing between that schema and the presider's screen, and it holds three rules
 * that are easy to get wrong:
 *
 *   1. EVERY COUNT COMES FROM `song-lib.ts`. Mark-sung, undo, backfill and the
 *      counted-songs total are decided by the ported functions and then written
 *      out, never re-implemented here or in a component. From Section 9 this
 *      module and the Firestore app run side by side against the same data, so
 *      "close enough" shows up as a song's sung count disagreeing between two
 *      screens in the same building.
 *
 *   2. NOTHING FANS OUT. The Postgres pool is `max: 1` (see the comment in
 *      `src/lib/db/connection.ts`), so a `Promise.all` over queries deadlocks
 *      the request rather than speeding it up. Every loop below is sequential
 *      on purpose.
 *
 *   3. THE PRESIDER IS A NAME, NOT AN ACCOUNT. All 110 imported setlists carry
 *      a typed string and `presider_user_id` is NULL on every one, so authority
 *      is resolved from the LV Zion Presider *assignment* first and the typed
 *      name only as a fallback, through `worship_song_presiders` and
 *      `worship_song_name_aliases`.
 */

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import { getWorshipCapabilities, recordWorshipAuditEvent } from "./db";
import { canEditSongPlan, canViewSavedSongDrafts } from "./authorization";
import {
  applyBackfill,
  applySung,
  applyUndo,
  backfillServiceId,
  serviceIdFor,
  type SongCatalogEntry,
  type SongHistoryEntry,
  type SongStatsDoc,
  type SongStatsMap,
} from "./song-lib";
import { WorshipDataError } from "./types";

type Row = Record<string, unknown>;
const SONG_WORKSPACE_SCHEMA_VERSION = 1037;

/**
 * The five time-of-day labels the Firestore app has always used. They are part
 * of the setlist id (`serviceIdFor`), so this list is not cosmetic — adding a
 * sixth would mint ids the Signal ingest daemon does not produce.
 *
 * Measured against the live export on 2026-08-07: every one of the 110 setlists
 * carries one of these five, across eleven different worship types. The label is
 * the time of day and says nothing about the feast.
 */
export const SONG_SERVICE_LABELS = [
  "Early Morning",
  "Morning",
  "Afternoon",
  "Evening",
  "Commemoration",
] as const;

export type SongServiceLabel = (typeof SONG_SERVICE_LABELS)[number];

/**
 * The worship types the picker offers. Deliberately a SUGGESTION list, not a
 * constraint: migration 030 keeps `worship_type` free text because the live data
 * holds eleven values where the Firebase app's constant listed six. A presider
 * who needs "2nd Passover" must be able to type it.
 */
export const SONG_WORSHIP_TYPE_SUGGESTIONS = [
  "Sabbath Day",
  "Third Day",
  "Passover",
  "Unleavened Bread",
  "Resurrection Day",
  "Pentecost",
  "Ascension Day",
  "Prayer Week",
  "Heavenly Parents Day",
  "Special Service",
] as const;

/**
 * A song sung within this many days is flagged in the picker. Ported verbatim
 * from `RECENT_WARN_DAYS` in `song-app.js` — the presider's whole job is not
 * repeating last month's songs.
 */
export const SONG_RECENT_WARN_DAYS = 28;

/** How far back and forward the planner lists setlists. */
const WINDOW_BACK_DAYS = 120;
const WINDOW_FORWARD_DAYS = 210;
const SETLIST_LIMIT = 120;

/**
 * How long after a service a presider keeps editing rights. Somebody who
 * presided last Saturday still has to mark it sung; somebody who presided a
 * year ago does not need write access to this month's plan.
 */
const PRESIDER_WINDOW_DAYS = 60;

const MAX_SONGS_PER_SETLIST = 60;
const MAX_NOTES_LENGTH = 500;

export interface SongPlannerCatalogEntry extends SongCatalogEntry {
  readonly isAppendix: boolean;
  readonly timesSung: number;
  readonly lastSung: string | null;
}

export interface SongPlannerSetlist {
  readonly id: string;
  readonly date: string;
  readonly serviceLabel: string;
  readonly worshipType: string;
  readonly presider: string | null;
  readonly notes: string;
  readonly status: "planned" | "sung";
  readonly sungAt: string | null;
  readonly songs: readonly string[];
  readonly glorySong: string | null;
  readonly thanksSong: string | null;
  readonly source: string | null;
  readonly serviceId: string | null;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
  readonly version: number;
  /** True when this account may change it. Computed, never trusted from a client. */
  readonly canEdit: boolean;
  /** True when it belongs to one of this account's own Presider duties. */
  readonly isOwnDuty: boolean;
}

export interface SongPlannerDuty {
  readonly serviceId: string;
  readonly serviceDate: string;
  readonly serviceName: string;
  readonly slot: string;
  readonly localStartTime: string;
  readonly assignmentState: string;
  /** The label this service most likely maps to, for the "start a plan" default. */
  readonly suggestedLabel: SongServiceLabel;
  /** The setlist already linked to it, when there is one. */
  readonly setlistId: string | null;
}

export interface SongPlannerSnapshot {
  readonly available: boolean;
  readonly unavailableReason: string | null;
  readonly canEdit: boolean;
  readonly canAdminister: boolean;
  readonly presiderName: string | null;
  readonly displayName: string;
  readonly recentWarnDays: number;
  readonly serviceLabels: readonly string[];
  readonly worshipTypes: readonly string[];
  readonly catalog: readonly SongPlannerCatalogEntry[];
  readonly setlists: readonly SongPlannerSetlist[];
  readonly duties: readonly SongPlannerDuty[];
}

/**
 * Which time-of-day label an LV Zion service slot most likely means.
 *
 * It is a DEFAULT the presider confirms, never a derivation the app acts on by
 * itself, because the live data proves it cannot be one: of eighteen Third Day
 * (Tuesday) setlists, thirteen are Evening, two Afternoon, two Morning and one
 * Early Morning. Guessing silently would mint a setlist id nobody else uses and
 * split one service's history in two.
 */
export function suggestedServiceLabel(slot: string): SongServiceLabel {
  switch (slot) {
    case "saturday_morning":
      return "Morning";
    case "saturday_afternoon":
      return "Afternoon";
    case "saturday_evening":
    case "tuesday":
      return "Evening";
    default:
      return "Morning";
  }
}

function at(): string {
  return new Date().toISOString();
}

function dateOnly(value: unknown): string {
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return new Date(text).toISOString().slice(0, 10);
}

function nullableIso(value: unknown): string | null {
  return value === null || value === undefined ? null : new Date(String(value)).toISOString();
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function shiftDays(days: number): string {
  const now = new Date();
  now.setUTCDate(now.getUTCDate() + days);
  return now.toISOString().slice(0, 10);
}

function text(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

/**
 * Migration 030 creates the module and migration 037 adds the version required
 * by every unified-workspace save. The app-wide startup gate in `db.ts`
 * stays at 1025 on purpose — raising it takes the live site down for the window
 * between a deploy and a migration — so the planner reports itself unavailable
 * rather than throwing "relation does not exist" at a presider.
 */
let songSchemaReady = false;

export function resetSongSchemaCacheForTests(): void {
  songSchemaReady = false;
  songCatalogSeen = false;
}

async function songSchemaApplied(db: PartnerSql): Promise<boolean> {
  if (db.dialect !== "postgres") return false;
  if (songSchemaReady) return true;
  const applied = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = ?",
    [SONG_WORKSPACE_SCHEMA_VERSION],
  );
  if (!applied) return false;
  songSchemaReady = true;
  return true;
}

/**
 * Whether the planner has anything to show, for the server component that
 * decides if the tab is drawn at all.
 *
 * Three conditions, checked in cheapening order: the feature switch (read by
 * the caller), migration 030, and a non-empty catalog. The last one matters —
 * the song data does not reach Postgres until the Section 9 repoint, and a tab
 * that opens onto 509 missing songs is worse than no tab.
 *
 * A positive answer is cached; an empty catalog is NOT, so the tab appears by
 * itself on the next page load after the import runs rather than after a
 * redeploy. It never throws: a database that is briefly unreachable hides one
 * tab, it does not take the Worship page down.
 */
let songCatalogSeen = false;

export async function isSongPlannerAvailable(
  db: PartnerSql = getPartnerDb(),
): Promise<boolean> {
  try {
    if (!(await songSchemaApplied(db))) return false;
    if (songCatalogSeen) return true;
    const song = await db.get<Row>(
      "SELECT song_key FROM worship_song_catalog WHERE active = TRUE LIMIT 1",
      [],
    );
    if (!song) return false;
    songCatalogSeen = true;
    return true;
  } catch {
    return false;
  }
}

function unavailable(message: string): WorshipDataError {
  return new WorshipDataError("song_planner_unavailable", message, 503);
}

async function requireSongSchema(db: PartnerSql): Promise<void> {
  if (!(await songSchemaApplied(db))) {
    throw unavailable("The song planner is not available on this site yet.");
  }
}

export interface SongPlannerAccess {
  readonly userId: string;
  readonly displayName: string;
  readonly canView: boolean;
  readonly canEdit: boolean;
  readonly canAdminister: boolean;
  readonly presiderName: string | null;
  readonly presiderServiceIds: ReadonlySet<string>;
}

/**
 * The canonical presider name for this account, resolved the way the Firestore
 * app resolves it: an explicit account link wins, then the variant→canonical
 * alias map, then an exact match on the presider list. Returns null when the
 * account has never presided under a recorded name, which is the normal state
 * for every LV Zion member today.
 */
async function resolvePresiderName(
  userId: string,
  displayName: string,
  db: PartnerSql,
): Promise<string | null> {
  const linked = await db.get<Row>(
    "SELECT name FROM worship_song_presiders WHERE user_id = ? ORDER BY name LIMIT 1",
    [userId],
  );
  if (linked) return String(linked.name);
  const alias = await db.get<Row>(
    "SELECT canonical FROM worship_song_name_aliases WHERE variant = ?",
    [displayName],
  );
  if (alias) return String(alias.canonical);
  const exact = await db.get<Row>(
    "SELECT name FROM worship_song_presiders WHERE name = ?",
    [displayName],
  );
  return exact ? String(exact.name) : null;
}

export async function resolveSongPlannerAccess(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<SongPlannerAccess> {
  const capabilities = await getWorshipCapabilities(actor.user.id, db);
  const worshipDepartment = await db.get<Row>(
    `SELECT id FROM worship_departments
      WHERE slug = 'worship' AND archived_at IS NULL
      ORDER BY sort_order, id LIMIT 1`,
    [],
  );
  if (!worshipDepartment) {
    throw unavailable("The Worship department has not been configured yet.");
  }
  const worshipDepartmentId = String(worshipDepartment.id);
  const designMigration = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = ?",
    [1033],
  );
  const viewerDepartmentRows = designMigration
    ? await db.all<Row>(
        `SELECT department_id FROM worship_song_viewer_departments
          WHERE revoked_at IS NULL ORDER BY department_id`,
        [],
      )
    : [];
  const viewerDepartmentAllowlist = viewerDepartmentRows.map((row) =>
    String(row.department_id),
  );
  const canAdminister = canEditSongPlan(
    capabilities,
    worshipDepartmentId,
    null,
  );

  const duties = await db.all<Row>(
    `SELECT service.id AS service_id, service.service_date
       FROM worship_assignments assignment
       JOIN worship_roster_entries roster
         ON roster.id = assignment.roster_entry_id
       JOIN worship_duty_roles role
         ON role.id = assignment.duty_role_id
       JOIN worship_services service
         ON service.id = assignment.service_id
      WHERE roster.user_id = ?
        AND role.is_presider = TRUE
        AND assignment.state NOT IN ('replaced', 'cancelled')
        AND service.service_date >= ?`,
    [actor.user.id, shiftDays(-PRESIDER_WINDOW_DAYS)],
  );

  const presiderServiceIds = new Set(duties.map((row) => String(row.service_id)));
  const presiderName = await resolvePresiderName(
    actor.user.id,
    actor.user.displayName,
    db,
  );
  const canViewSavedDrafts = canViewSavedSongDrafts(
    capabilities,
    worshipDepartmentId,
    viewerDepartmentAllowlist,
  );

  return {
    userId: actor.user.id,
    displayName: actor.user.displayName,
    canView: canViewSavedDrafts || presiderServiceIds.size > 0,
    canEdit: canAdminister || presiderServiceIds.size > 0,
    canAdminister,
    presiderName,
    presiderServiceIds,
  };
}

function setlistOwnedBy(row: Row, access: SongPlannerAccess): boolean {
  const serviceId = text(row.service_id);
  if (serviceId && access.presiderServiceIds.has(serviceId)) return true;
  if (text(row.presider_user_id) === access.userId) return true;
  const presider = text(row.presider_name);
  if (presider && access.presiderName && presider === access.presiderName) return true;
  // Unclaimed imported/Signal plans are deliberately coordinator-only. A date
  // match is not enough: LV Zion may hold several services on the same day.
  return false;
}

function mapSetlist(
  row: Row,
  songs: readonly string[],
  access: SongPlannerAccess,
): SongPlannerSetlist {
  const isOwnDuty = setlistOwnedBy(row, access);
  return {
    id: String(row.id),
    date: dateOnly(row.service_date),
    serviceLabel: String(row.service_label),
    worshipType: String(row.worship_type),
    presider: text(row.presider_name),
    notes: String(row.notes ?? ""),
    status: String(row.status) === "sung" ? "sung" : "planned",
    sungAt: nullableIso(row.sung_at),
    songs,
    glorySong: text(row.glory_song_key),
    thanksSong: text(row.thanks_song_key),
    source: text(row.source),
    serviceId: text(row.service_id),
    updatedBy: text(row.updated_by),
    updatedAt: nullableIso(row.updated_at),
    version: Number(row.version ?? 1),
    canEdit: access.canAdminister || isOwnDuty,
    isOwnDuty,
  };
}

async function loadSetlistSongs(
  setlistIds: readonly string[],
  db: PartnerSql,
): Promise<Map<string, string[]>> {
  const songs = new Map<string, string[]>();
  if (!setlistIds.length) return songs;
  const rows = await db.all<Row>(
    `SELECT setlist_id, position, song_key
       FROM worship_song_setlist_items
      WHERE setlist_id = ANY(?::TEXT[])
      ORDER BY setlist_id, position`,
    [setlistIds],
  );
  rows.forEach((row) => {
    const id = String(row.setlist_id);
    const list = songs.get(id) ?? [];
    list.push(String(row.song_key));
    songs.set(id, list);
  });
  return songs;
}

/**
 * Everything the picker needs in one payload: the 509-song catalog with its
 * counters, the setlists in the working window, and this account's own Presider
 * duties.
 *
 * It is deliberately one round trip rather than an endpoint per screen. The
 * catalog is reference data of a fixed size, the pool is `max: 1`, and the
 * presider is standing in a hall on a phone — search, sort and the least-sung
 * insight all have to work without another request.
 */
export async function getSongPlannerSnapshot(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<SongPlannerSnapshot> {
  const empty = {
    available: false,
    canEdit: false,
    canAdminister: false,
    presiderName: null,
    displayName: actor.user.displayName,
    recentWarnDays: SONG_RECENT_WARN_DAYS,
    serviceLabels: SONG_SERVICE_LABELS,
    worshipTypes: SONG_WORSHIP_TYPE_SUGGESTIONS,
    catalog: [],
    setlists: [],
    duties: [],
  } as const;

  if (!(await songSchemaApplied(db))) {
    return {
      ...empty,
      unavailableReason:
        "The song planner's database tables are not installed on this site yet.",
    };
  }

  const access = await resolveSongPlannerAccess(actor, db);
  if (!access.canView) {
    throw new WorshipDataError(
      "forbidden",
      "A current LV Zion account is required to open the song planner.",
      403,
    );
  }

  const catalogRows = await db.all<Row>(
    `SELECT catalog.song_key, catalog.song_number, catalog.category, catalog.title,
            catalog.duration_sec, catalog.is_appendix,
            stats.times_sung, stats.last_sung
       FROM worship_song_catalog catalog
       LEFT JOIN worship_song_stats stats ON stats.song_key = catalog.song_key
      WHERE catalog.active = TRUE
      ORDER BY catalog.is_appendix, catalog.song_number`,
    [],
  );

  if (!catalogRows.length) {
    return {
      ...empty,
      canEdit: access.canEdit,
      canAdminister: access.canAdminister,
      presiderName: access.presiderName,
      unavailableReason:
        "The song catalog has not been imported into LV Zion yet, so there is nothing to plan from.",
    };
  }

  // Songs really sung that are not in the published book: seven appendix keys
  // in the live data have no catalog row, because both the Signal parser and
  // the picker mint `appx-<n>` from typed text. They still need a title and a
  // count, or a setlist renders blanks.
  const orphanRows = await db.all<Row>(
    `SELECT stats.song_key, stats.times_sung, stats.last_sung
       FROM worship_song_stats stats
       LEFT JOIN worship_song_catalog catalog ON catalog.song_key = stats.song_key
      WHERE catalog.song_key IS NULL
      ORDER BY stats.song_key`,
    [],
  );

  const catalog: SongPlannerCatalogEntry[] = catalogRows.map((row) => ({
    id: String(row.song_key),
    number: String(row.song_number),
    category: String(row.category),
    title: String(row.title),
    durationSec: Number(row.duration_sec ?? 0),
    isAppendix: row.is_appendix === true || row.is_appendix === 1,
    timesSung: Number(row.times_sung ?? 0),
    lastSung: row.last_sung ? dateOnly(row.last_sung) : null,
  }));

  orphanRows.forEach((row) => {
    const key = String(row.song_key);
    const numbered = /^appx-(\d+)$/.exec(key);
    catalog.push({
      id: key,
      number: numbered ? `A${numbered[1]}` : key,
      category: "Appendix",
      title: numbered ? `Appendix ${numbered[1]}` : key,
      durationSec: 0,
      isAppendix: true,
      timesSung: Number(row.times_sung ?? 0),
      lastSung: row.last_sung ? dateOnly(row.last_sung) : null,
    });
  });

  const setlistRows = await db.all<Row>(
    `SELECT * FROM worship_song_setlists
      WHERE service_date BETWEEN ? AND ?
      ORDER BY service_date DESC, service_label
      LIMIT ?`,
    [shiftDays(-WINDOW_BACK_DAYS), shiftDays(WINDOW_FORWARD_DAYS), SETLIST_LIMIT],
  );
  const songsBySetlist = await loadSetlistSongs(
    setlistRows.map((row) => String(row.id)),
    db,
  );
  const setlists = setlistRows.map((row) =>
    mapSetlist(row, songsBySetlist.get(String(row.id)) ?? [], access),
  );

  const dutyRows = await db.all<Row>(
    `SELECT service.id, service.service_date, service.name, service.service_slot,
            service.local_start_time, assignment.state
       FROM worship_assignments assignment
       JOIN worship_roster_entries roster
         ON roster.id = assignment.roster_entry_id
       JOIN worship_duty_roles role
         ON role.id = assignment.duty_role_id
       JOIN worship_services service
         ON service.id = assignment.service_id
      WHERE role.is_presider = TRUE
        AND (? OR roster.user_id = ?)
        AND assignment.state NOT IN ('replaced', 'cancelled')
        AND service.service_date >= ?
      ORDER BY service.service_date, service.local_start_time`,
    [access.canAdminister, actor.user.id, shiftDays(-PRESIDER_WINDOW_DAYS)],
  );

  const setlistByServiceId = new Map<string, string>();
  setlists.forEach((setlist) => {
    if (setlist.serviceId) setlistByServiceId.set(setlist.serviceId, setlist.id);
  });

  const duties: SongPlannerDuty[] = dutyRows.map((row) => ({
    serviceId: String(row.id),
    serviceDate: dateOnly(row.service_date),
    serviceName: String(row.name),
    slot: String(row.service_slot),
    localStartTime: String(row.local_start_time).slice(0, 5),
    assignmentState: String(row.state),
    suggestedLabel: suggestedServiceLabel(String(row.service_slot)),
    setlistId: setlistByServiceId.get(String(row.id)) ?? null,
  }));

  return {
    available: true,
    unavailableReason: null,
    canEdit: access.canEdit,
    canAdminister: access.canAdminister,
    presiderName: access.presiderName,
    displayName: actor.user.displayName,
    recentWarnDays: SONG_RECENT_WARN_DAYS,
    serviceLabels: SONG_SERVICE_LABELS,
    worshipTypes: SONG_WORSHIP_TYPE_SUGGESTIONS,
    catalog,
    setlists,
    duties,
  };
}

async function loadSetlistRow(
  setlistId: string,
  db: PartnerSql,
): Promise<Row> {
  const row = await db.get<Row>(
    "SELECT * FROM worship_song_setlists WHERE id = ?",
    [setlistId],
  );
  if (!row) {
    throw new WorshipDataError("not_found", "That setlist no longer exists.", 404);
  }
  return row;
}

async function requireEditableSetlist(
  setlistId: string,
  access: SongPlannerAccess,
  db: PartnerSql,
): Promise<Row> {
  const row = await loadSetlistRow(setlistId, db);
  if (!access.canAdminister && !setlistOwnedBy(row, access)) {
    throw new WorshipDataError(
      "forbidden",
      "Only the presider for this service, or a worship coordinator, can change its songs.",
      403,
    );
  }
  return row;
}

function cleanSongKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const songs = value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean);
  if (songs.length > MAX_SONGS_PER_SETLIST) {
    throw new WorshipDataError(
      "too_many_songs",
      `A service can hold at most ${MAX_SONGS_PER_SETLIST} songs.`,
    );
  }
  if (songs.some((song) => song.length > 120)) {
    throw new WorshipDataError("invalid_song", "One of those song numbers is not valid.");
  }
  return songs;
}

function cleanOptionalSongKey(value: unknown, songs: readonly string[]): string | null {
  if (value === null || value === undefined || value === "") return null;
  const key = String(value).trim();
  if (!key) return null;
  if (!songs.includes(key)) {
    throw new WorshipDataError(
      "invalid_song",
      "The Glory and Thanks songs have to be on the service's song list.",
    );
  }
  return key;
}

function cleanLabel(value: unknown): SongServiceLabel {
  const label = String(value ?? "").trim();
  const match = SONG_SERVICE_LABELS.find((candidate) => candidate === label);
  if (!match) {
    throw new WorshipDataError(
      "invalid_label",
      "Choose one of the five service times.",
    );
  }
  return match;
}

function cleanWorshipType(value: unknown): string {
  const worshipType = String(value ?? "").trim().replace(/\s+/g, " ");
  if (worshipType.length < 1 || worshipType.length > 120) {
    throw new WorshipDataError("invalid_worship_type", "Name the kind of service.");
  }
  return worshipType;
}

function cleanNotes(value: unknown): string {
  const notes = value === null || value === undefined ? "" : String(value).trim();
  if (notes.length > MAX_NOTES_LENGTH) {
    throw new WorshipDataError(
      "invalid_notes",
      `Keep the note to ${MAX_NOTES_LENGTH} characters or fewer.`,
    );
  }
  return notes;
}

export interface CreateSetlistInput {
  readonly date?: unknown;
  readonly serviceLabel?: unknown;
  readonly worshipType?: unknown;
  readonly serviceId?: unknown;
}

/**
 * `ensureSetlist` from `song-app.js`, with the id still built by
 * `serviceIdFor` so the document a presider creates here is the same document
 * the Signal robot would have created.
 *
 * Creating one is idempotent: asking twice returns the existing setlist rather
 * than failing, because two presiders opening the same service is ordinary.
 */
export async function createSongSetlist(
  actor: PartnerActor,
  input: CreateSetlistInput,
  db: PartnerSql = getPartnerDb(),
): Promise<SongPlannerSetlist> {
  await requireSongSchema(db);
  const access = await resolveSongPlannerAccess(actor, db);
  if (!access.canEdit) {
    throw new WorshipDataError(
      "forbidden",
      "Only a presider or a worship coordinator can start a song plan.",
      403,
    );
  }

  const date = String(input.date ?? "").trim();
  if (!validDate(date)) {
    throw new WorshipDataError("invalid_date", "Pick a real service date.");
  }
  const serviceLabel = cleanLabel(input.serviceLabel);
  const worshipType = cleanWorshipType(input.worshipType);
  const serviceId =
    input.serviceId === null || input.serviceId === undefined || input.serviceId === ""
      ? null
      : String(input.serviceId);

  if (serviceId && !access.canAdminister && !access.presiderServiceIds.has(serviceId)) {
    throw new WorshipDataError(
      "forbidden",
      "You are not the presider for that service.",
      403,
    );
  }

  const id = serviceIdFor(date, serviceLabel);
  const existing = await db.get<Row>(
    "SELECT * FROM worship_song_setlists WHERE id = ?",
    [id],
  );
  if (existing) {
    // Link it to the LV Zion service if it was not linked before; that link is
    // what makes the deep link from a duty row exact next time.
    if (serviceId && !existing.service_id) {
      const now = at();
      await db.run(
        "UPDATE worship_song_setlists SET service_id = ?, version = version + 1, updated_at = ? WHERE id = ?",
        [serviceId, now, id],
      );
      existing.service_id = serviceId;
      existing.version = Number(existing.version ?? 1) + 1;
      existing.updated_at = now;
    }
    const songs = await loadSetlistSongs([id], db);
    return mapSetlist(existing, songs.get(id) ?? [], access);
  }

  const now = at();
  await db.run(
    `INSERT INTO worship_song_setlists
       (id, service_date, service_label, worship_type, presider_name, presider_user_id,
        notes, status, source, service_id, updated_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '', 'planned', 'manual', ?, ?, ?, ?)`,
    [
      id,
      date,
      serviceLabel,
      worshipType,
      access.presiderName ?? actor.user.displayName,
      actor.user.id,
      serviceId,
      actor.user.displayName,
      now,
      now,
    ],
  );

  await recordWorshipAuditEvent(
    {
      id: newId("waud"),
      actorUserId: actor.user.id,
      action: "song_setlist_created",
      resourceType: "worship_song_setlist",
      resourceId: id,
      after: { date, serviceLabel, worshipType, serviceId },
      createdAt: now,
    },
    db,
  );

  const row = await loadSetlistRow(id, db);
  return mapSetlist(row, [], access);
}

export interface SaveSetlistInput {
  readonly songs?: unknown;
  readonly glorySong?: unknown;
  readonly thanksSong?: unknown;
  readonly notes?: unknown;
  readonly worshipType?: unknown;
  readonly serviceId?: unknown;
  readonly expectedVersion?: unknown;
}

/**
 * Save the plan for one service.
 *
 * A setlist already marked sung refuses song edits. The Firestore app allows
 * them, and its `applyUndo` then only clears history for songs *still* on the
 * list — so editing a sung setlist there silently strands a history row and
 * inflates that song's count forever. Refusing the edit is the smallest fix
 * that cannot drift from `song-lib`: undo first, edit, mark sung again.
 */
export async function saveSongSetlist(
  actor: PartnerActor,
  setlistId: string,
  input: SaveSetlistInput,
  db: PartnerSql = getPartnerDb(),
): Promise<SongPlannerSetlist> {
  await requireSongSchema(db);
  const access = await resolveSongPlannerAccess(actor, db);
  const existing = await requireEditableSetlist(setlistId, access, db);
  const expectedVersion = input.expectedVersion === undefined
    ? null
    : Number(input.expectedVersion);
  if (input.expectedVersion !== undefined && (!Number.isInteger(expectedVersion) || expectedVersion! < 1)) {
    throw new WorshipDataError("invalid_version", "Reload the song plan before saving.", 400);
  }

  const songs = cleanSongKeys(input.songs);
  const glorySong = cleanOptionalSongKey(input.glorySong, songs);
  const thanksSong = cleanOptionalSongKey(input.thanksSong, songs);
  const notes = cleanNotes(input.notes);
  const worshipType =
    input.worshipType === undefined
      ? String(existing.worship_type)
      : cleanWorshipType(input.worshipType);

  const serviceId =
    input.serviceId === undefined
      ? text(existing.service_id)
      : input.serviceId === null || input.serviceId === ""
        ? null
        : String(input.serviceId);
  if (
    serviceId &&
    serviceId !== text(existing.service_id) &&
    !access.canAdminister &&
    !access.presiderServiceIds.has(serviceId)
  ) {
    throw new WorshipDataError(
      "forbidden",
      "You are not the presider for that service.",
      403,
    );
  }

  const now = at();
  let previousSongCount = 0;
  await db.transaction(async (tx) => {
    const locked = await tx.get<Row>(
      `SELECT * FROM worship_song_setlists WHERE id = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [setlistId],
    );
    if (!locked) {
      throw new WorshipDataError("not_found", "That setlist no longer exists.", 404);
    }
    if (expectedVersion !== null && Number(locked.version ?? 1) !== expectedVersion) {
      throw new WorshipDataError(
        "stale_song_plan",
        "A newer copy was saved. Your unsaved songs are still here; review the new copy before saving again.",
        409,
      );
    }
    const previousSongs = (await loadSetlistSongs([setlistId], tx)).get(setlistId) ?? [];
    previousSongCount = previousSongs.length;
    const songsChanged =
      previousSongs.length !== songs.length ||
      previousSongs.some((song, index) => song !== songs[index]);
    if (String(locked.status) === "sung" && songsChanged) {
      throw new WorshipDataError(
        "setlist_sung",
        "This service is already marked sung. Undo that first, then change the songs.",
        409,
      );
    }
    await tx.run(
      `UPDATE worship_song_setlists
          SET worship_type = ?, notes = ?, glory_song_key = ?, thanks_song_key = ?,
              service_id = ?, updated_by = ?, version = version + 1, updated_at = ?
        WHERE id = ?`,
      [
        worshipType,
        notes,
        glorySong,
        thanksSong,
        serviceId,
        actor.user.displayName,
        now,
        setlistId,
      ],
    );
    if (songsChanged) {
      await tx.run("DELETE FROM worship_song_setlist_items WHERE setlist_id = ?", [
        setlistId,
      ]);
      // Sequential on purpose: the pool is max: 1.
      for (let index = 0; index < songs.length; index += 1) {
        await tx.run(
          `INSERT INTO worship_song_setlist_items (setlist_id, position, song_key)
           VALUES (?, ?, ?)`,
          [setlistId, index + 1, songs[index]],
        );
      }
    }
  });

  await recordWorshipAuditEvent(
    {
      id: newId("waud"),
      actorUserId: actor.user.id,
      action: "song_setlist_saved",
      resourceType: "worship_song_setlist",
      resourceId: setlistId,
      before: { songCount: previousSongCount },
      after: { songCount: songs.length, glorySong, thanksSong },
      createdAt: now,
    },
    db,
  );

  const row = await loadSetlistRow(setlistId, db);
  return mapSetlist(row, songs, access);
}

/**
 * Read the history rows `applySung`/`applyUndo` need to make their decision.
 *
 * Only the entries for the songs in play are loaded, which is all those two
 * functions inspect — they ask "does this song already have an entry for this
 * service?" and nothing else. Loading 1,016 rows to answer that would be a
 * different kind of wrong on a `max: 1` pool.
 *
 * Exported for `song-ingest.ts`, which has to build the same map from inside a
 * transaction. Section 9's whole point is that the Signal robot and the presider
 * reach the same arithmetic, so it reads this rather than growing a second copy.
 */
export async function statsMapFor(
  songKeys: readonly string[],
  db: PartnerSql,
): Promise<SongStatsMap> {
  const statsMap: Record<string, SongStatsDoc> = {};
  if (!songKeys.length) return statsMap;
  const rows = await db.all<Row>(
    `SELECT song_key, service_key, sung_date, marked_by, marked_at, backfilled
       FROM worship_song_history
      WHERE song_key = ANY(?::TEXT[])
      ORDER BY song_key, sung_date`,
    [[...new Set(songKeys)]],
  );
  rows.forEach((row) => {
    const songId = String(row.song_key);
    const entry: SongHistoryEntry = {
      date: dateOnly(row.sung_date),
      service: String(row.service_key),
      by: String(row.marked_by ?? ""),
      markedAt: new Date(String(row.marked_at)).getTime(),
      ...(row.backfilled === true || row.backfilled === 1 ? { backfilled: true } : {}),
    };
    const previous = statsMap[songId];
    const history = previous ? [...previous.history, entry] : [entry];
    statsMap[songId] = {
      songId,
      timesSung: history.length,
      lastSung: history.reduce<string | null>(
        (latest, item) => (!latest || item.date > latest ? item.date : latest),
        null,
      ),
      history,
    };
  });
  return statsMap;
}

/**
 * Mark a service sung.
 *
 * `applySung` decides which songs gain a history entry; this function only
 * writes what it returns. The counters are not written at all — migration 030's
 * trigger recomputes `worship_song_stats` from history, which is the same
 * definition `recompute()` uses and the reason the two systems cannot drift the
 * way the Firestore client-written counters could.
 */
export async function markSongSetlistSung(
  actor: PartnerActor,
  setlistId: string,
  db: PartnerSql = getPartnerDb(),
): Promise<SongPlannerSetlist> {
  await requireSongSchema(db);
  const access = await resolveSongPlannerAccess(actor, db);
  const existing = await requireEditableSetlist(setlistId, access, db);
  if (String(existing.status) === "sung") {
    const songs = (await loadSetlistSongs([setlistId], db)).get(setlistId) ?? [];
    return mapSetlist(existing, songs, access);
  }

  const songs = (await loadSetlistSongs([setlistId], db)).get(setlistId) ?? [];
  if (!songs.length) {
    throw new WorshipDataError(
      "empty_setlist",
      "Add the songs that were sung before marking this service sung.",
    );
  }

  const statsMap = await statsMapFor(songs, db);
  const markedAtMs = Date.now();
  const result = applySung(
    statsMap,
    {
      id: setlistId,
      date: dateOnly(existing.service_date),
      songs,
      glorySong: text(existing.glory_song_key),
      thanksSong: text(existing.thanks_song_key),
    },
    { by: actor.user.displayName, markedAt: markedAtMs },
  );

  const now = new Date(markedAtMs).toISOString();
  const added = Object.keys(result.changed);
  await db.transaction(async (tx) => {
    for (const songKey of added) {
      const entry = result.changed[songKey].history.find(
        (item) => item.service === setlistId,
      );
      if (!entry) continue;
      await tx.run(
        `INSERT INTO worship_song_history
           (song_key, service_key, sung_date, marked_by, marked_at, backfilled)
         VALUES (?, ?, ?, ?, ?, FALSE)
         ON CONFLICT (song_key, service_key) DO NOTHING`,
        [songKey, setlistId, entry.date, entry.by || null, now],
      );
    }
    await tx.run(
      `UPDATE worship_song_setlists
          SET status = 'sung', sung_at = ?, updated_by = ?, version = version + 1, updated_at = ?
        WHERE id = ?`,
      [now, actor.user.displayName, now, setlistId],
    );
  });

  await recordWorshipAuditEvent(
    {
      id: newId("waud"),
      actorUserId: actor.user.id,
      action: "song_setlist_marked_sung",
      resourceType: "worship_song_setlist",
      resourceId: setlistId,
      after: { songCount: songs.length, historyRowsAdded: added.length },
      createdAt: now,
    },
    db,
  );

  const row = await loadSetlistRow(setlistId, db);
  return mapSetlist(row, songs, access);
}

/**
 * Undo a mark-sung.
 *
 * `applyUndo` names the songs whose history loses an entry, including the ones
 * whose stats row should disappear entirely; the trigger performs that deletion
 * when the last row goes, exactly as `applyUndo`'s `removed` list describes.
 */
export async function undoSongSetlistSung(
  actor: PartnerActor,
  setlistId: string,
  db: PartnerSql = getPartnerDb(),
): Promise<SongPlannerSetlist> {
  await requireSongSchema(db);
  const access = await resolveSongPlannerAccess(actor, db);
  const existing = await requireEditableSetlist(setlistId, access, db);
  const songs = (await loadSetlistSongs([setlistId], db)).get(setlistId) ?? [];
  if (String(existing.status) !== "sung") {
    return mapSetlist(existing, songs, access);
  }

  const statsMap = await statsMapFor(songs, db);
  const result = applyUndo(statsMap, {
    id: setlistId,
    date: dateOnly(existing.service_date),
    songs,
    glorySong: text(existing.glory_song_key),
    thanksSong: text(existing.thanks_song_key),
  });
  const touched = [...Object.keys(result.changed), ...result.removed];

  const now = at();
  await db.transaction(async (tx) => {
    for (const songKey of touched) {
      await tx.run(
        "DELETE FROM worship_song_history WHERE song_key = ? AND service_key = ?",
        [songKey, setlistId],
      );
    }
    await tx.run(
      `UPDATE worship_song_setlists
          SET status = 'planned', sung_at = NULL, updated_by = ?, version = version + 1, updated_at = ?
        WHERE id = ?`,
      [actor.user.displayName, now, setlistId],
    );
  });

  await recordWorshipAuditEvent(
    {
      id: newId("waud"),
      actorUserId: actor.user.id,
      action: "song_setlist_sung_undone",
      resourceType: "worship_song_setlist",
      resourceId: setlistId,
      after: { historyRowsRemoved: touched.length },
      createdAt: now,
    },
    db,
  );

  const row = await loadSetlistRow(setlistId, db);
  return mapSetlist(row, songs, access);
}

export interface BackfillInput {
  readonly songKey?: unknown;
  readonly date?: unknown;
}

/**
 * Record that a song was sung on a date with no setlist behind it — 368 of the
 * 1,016 imported history entries are exactly this.
 *
 * Coordinator-only. In Firestore this sat behind one shared editor PIN, which
 * migration 030 deliberately did not port; LV Zion has roles, so the role is
 * the gate. `applyBackfill` returns null when the same backfill already exists,
 * which is what makes pressing the button twice harmless.
 */
export async function backfillSongSung(
  actor: PartnerActor,
  input: BackfillInput,
  db: PartnerSql = getPartnerDb(),
): Promise<{ recorded: boolean; songKey: string; date: string }> {
  await requireSongSchema(db);
  const access = await resolveSongPlannerAccess(actor, db);
  if (!access.canAdminister) {
    throw new WorshipDataError(
      "forbidden",
      "Only a worship coordinator can backfill a song's history.",
      403,
    );
  }

  const songKey = String(input.songKey ?? "").trim();
  const date = String(input.date ?? "").trim();
  if (!songKey || songKey.length > 120) {
    throw new WorshipDataError("invalid_song", "Choose a song to record.");
  }
  if (!validDate(date)) {
    throw new WorshipDataError("invalid_date", "Pick the date it was sung.");
  }
  if (date > shiftDays(1)) {
    throw new WorshipDataError(
      "invalid_date",
      "A song cannot be recorded as sung in the future.",
    );
  }

  const statsMap = await statsMapFor([songKey], db);
  const markedAtMs = Date.now();
  const changed = applyBackfill(statsMap, songKey, date, {
    by: actor.user.displayName,
    markedAt: markedAtMs,
  });
  if (!changed) {
    return { recorded: false, songKey, date };
  }

  const now = new Date(markedAtMs).toISOString();
  await db.run(
    `INSERT INTO worship_song_history
       (song_key, service_key, sung_date, marked_by, marked_at, backfilled)
     VALUES (?, ?, ?, ?, ?, TRUE)
     ON CONFLICT (song_key, service_key) DO NOTHING`,
    [songKey, backfillServiceId(date, songKey), date, actor.user.displayName, now],
  );

  await recordWorshipAuditEvent(
    {
      id: newId("waud"),
      actorUserId: actor.user.id,
      action: "song_history_backfilled",
      resourceType: "worship_song_history",
      resourceId: backfillServiceId(date, songKey),
      after: { songKey, date },
      createdAt: now,
    },
    db,
  );

  return { recorded: true, songKey, date };
}
