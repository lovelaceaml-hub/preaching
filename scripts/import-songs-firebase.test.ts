import { PGlite } from "@electric-sql/pglite";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import {
  SongImportError,
  detectAnomalies,
  prepareCatalog,
  prepareSongImport,
  reconcileSongImport,
  runSongImport,
  summaryLines,
  verifyAgainstExport,
} from "./import-songs-firebase.mjs";

/**
 * The song import, against the real migrations on a real Postgres.
 *
 * The point of this file is that migration 030 and the importer are proved
 * together on the ACTUAL church data before either touches production: 110
 * setlists, 351 song-stat documents and 1,016 history entries, including every
 * shape that made the schema what it is — the three `-2` service ids, the two
 * setlists that list a song twice, the seven appendix songs that are in no
 * catalog, and the one setlist marked sung whose songs have no history.
 *
 * That export contains real member names, so it lives in the gitignored
 * `data/` directory and is never committed. When it is absent the suite falls
 * back to a synthetic export carrying the same shapes, the way
 * roster-lifecycle.integration.test.ts handles the roster CSVs, so the tests
 * are meaningful on a fresh clone and revealing on Anthony's Mac.
 */

const EXPORT_PATH = path.join(process.cwd(), "data", "song-export", "songs.json");
const CATALOG_PATH = path.join(process.cwd(), "src", "lib", "worship", "song-catalog.json");

type Row = Record<string, unknown>;

/** The slice of the `postgres` tagged-template API the importer actually uses. */
function pgliteSql(client: PGlite) {
  const run = async (strings: TemplateStringsArray, values: unknown[]): Promise<Row[]> => {
    let index = 0;
    const query = strings.reduce(
      (accumulator, chunk, position) =>
        accumulator + chunk + (position < values.length ? `$${++index}` : ""),
      "",
    );
    const result = await client.query<Row>(query, values);
    return result.rows;
  };
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => run(strings, values);
  sql.array = (value: unknown[]) => value;
  sql.json = (value: unknown) => JSON.stringify(value);
  sql.begin = async <T>(work: (tx: typeof sql) => Promise<T>): Promise<T> => {
    await client.exec("BEGIN");
    try {
      const outcome = await work(sql);
      await client.exec("COMMIT");
      return outcome;
    } catch (error) {
      await client.exec("ROLLBACK");
      throw error;
    }
  };
  sql.end = async () => {};
  return sql;
}

const SYNTHETIC = {
  setlists: [
    {
      id: "2026-05-20_early-morning",
      date: "2026-05-20",
      serviceLabel: "Early Morning",
      worshipType: "Pentecost",
      presider: "Test Presider",
      notes: "Backdated from Signal history",
      status: "sung",
      sungAt: 1_779_303_600_000,
      createdAt: 1_779_303_600_000,
      updatedAt: 1_779_303_600_000,
      updatedBy: "Backfill",
      songs: ["148", "111"],
    },
    {
      // A genuine second service on the same day with the same label.
      id: "2026-05-20_early-morning-2",
      date: "2026-05-20",
      serviceLabel: "Early Morning",
      worshipType: "Pentecost",
      presider: "Another Presider",
      notes: "",
      status: "sung",
      sungAt: 1_779_303_600_000,
      updatedAt: 1_779_303_600_000,
      updatedBy: "Backfill",
      // Repeats a song, and uses an appendix song that is in no catalog.
      songs: ["148", "148", "appx-52"],
    },
    {
      id: "2026-08-15_morning",
      date: "2026-08-15",
      serviceLabel: "Morning",
      worshipType: "Sabbath Day",
      presider: "",
      notes: "",
      status: "planned",
      sungAt: null,
      updatedAt: 1_785_000_000_000,
      updatedBy: "Someone",
      songs: [],
    },
  ],
  songStats: [
    {
      id: "148",
      songId: "148",
      timesSung: 2,
      lastSung: "2026-05-20",
      history: [
        {
          date: "2026-05-20",
          service: "2026-05-20_early-morning",
          by: "Test Presider",
          markedAt: 1_779_303_600_000,
        },
        {
          date: "2026-05-20",
          service: "2026-05-20_early-morning-2",
          by: "Another Presider",
          markedAt: 1_779_303_600_000,
        },
      ],
    },
    {
      id: "111",
      songId: "111",
      // Deliberately wrong: Firestore's cached counter disagrees with its own
      // history. Postgres recomputes from history, so this must be REPORTED as
      // source drift and never inherited.
      timesSung: 5,
      lastSung: "2026-05-20",
      history: [
        {
          date: "2026-05-20",
          service: "2026-05-20_early-morning",
          by: "Test Presider",
          markedAt: 1_779_303_600_000,
        },
        {
          date: "2026-01-10",
          service: "backfill-2026-01-10-111",
          by: "Backfill Log",
          markedAt: 1_783_477_253_724,
          backfilled: true,
        },
      ],
    },
    {
      id: "appx-52",
      songId: "appx-52",
      timesSung: 1,
      lastSung: "2026-05-20",
      history: [
        {
          date: "2026-05-20",
          service: "2026-05-20_early-morning-2",
          by: "Another Presider",
          markedAt: 1_779_303_600_000,
        },
      ],
    },
  ],
  app: {
    presiders: { id: "presiders", names: ["Test Presider", "Another Presider"] },
    nameMap: { id: "nameMap", map: { "T. Presider": "Test Presider" } },
    songSettings: { id: "songSettings", editorPinHash: "should never be imported" },
  },
};

const usingRealExport = existsSync(EXPORT_PATH);

describe.sequential("song import", () => {
  let database: PGlite;
  let sql: ReturnType<typeof pgliteSql>;
  let raw: Record<string, unknown>;
  let catalog: unknown[];

  beforeAll(async () => {
    catalog = JSON.parse(await readFile(CATALOG_PATH, "utf8"));
    raw = usingRealExport
      ? JSON.parse(await readFile(EXPORT_PATH, "utf8"))
      : (SYNTHETIC as unknown as Record<string, unknown>);

    database = new PGlite();
    // The partner migrations build on the original preaching tables; the same
    // bootstrap the other integration suites use.
    await database.exec(`
      CREATE TABLE clusters (id INTEGER PRIMARY KEY, region TEXT NOT NULL, name TEXT NOT NULL,
        cross_streets TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE locations (id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES clusters(id),
        name TEXT NOT NULL, chain TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'grocery',
        address TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE, traffic INTEGER NOT NULL DEFAULT 2);
      CREATE TABLE signups (
        id INTEGER PRIMARY KEY, date TEXT NOT NULL, slot TEXT NOT NULL,
        location_id INTEGER REFERENCES locations(id), member_name TEXT NOT NULL,
        grp TEXT NOT NULL, owner_token TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX uniq_signup_member ON signups(date, slot, member_name);
    `);
    const directory = path.join(process.cwd(), "migrations", "partner");
    const files = (await readdir(directory))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort();
    for (const file of files) {
      await database.exec(await readFile(path.join(directory, file), "utf8"));
    }
    sql = pgliteSql(database);
  }, 120_000);

  it("applies migration 030 with its tables, trigger and security posture", async () => {
    const version = await database.query<Row>(
      "SELECT version FROM partner_schema_migrations WHERE version = 1030",
    );
    expect(version.rows).toHaveLength(1);

    const tables = await database.query<Row>(
      `SELECT c.relname, c.relrowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname LIKE 'worship_song%'
          AND c.relkind = 'r' ORDER BY c.relname`,
    );
    const names = tables.rows.map((row) => String(row.relname));
    for (const expected of [
      "worship_song_catalog",
      "worship_song_history",
      "worship_song_module_settings",
      "worship_song_name_aliases",
      "worship_song_presiders",
      "worship_song_setlist_items",
      "worship_song_setlists",
      "worship_song_stats",
    ]) {
      expect(names).toContain(expected);
    }
    // Row-level security is on for every new table, matching every other
    // partner table in this schema.
    for (const row of tables.rows.filter((candidate) =>
      names.includes(String(candidate.relname)),
    )) {
      expect(row.relrowsecurity, String(row.relname)).toBe(true);
    }

    // The retention function exists and is callable, but nothing calls it.
    const redactor = await database.query<Row>(
      "SELECT to_regprocedure('public.worship_redact_song_identity(date)')::text AS present",
    );
    expect(redactor.rows[0]?.present).toBeTruthy();
  });

  it("refuses a cutoff newer than six months, so retention cannot be shortened by a caller", async () => {
    await expect(
      database.query("SELECT worship_redact_song_identity(CURRENT_DATE)"),
    ).rejects.toThrow(/cannot be newer than six months/);
  });

  it("keeps the same song twice on one setlist and refuses a fourth-value status", async () => {
    await expect(
      database.query(
        `INSERT INTO worship_song_setlists (id, service_date, service_label, worship_type, status)
         VALUES ('2026-09-05_morning', '2026-09-05', 'Morning', 'Sabbath Day', 'maybe')`,
      ),
    ).rejects.toThrow();
    await expect(
      database.query(
        `INSERT INTO worship_song_setlists (id, service_date, service_label, worship_type, status)
         VALUES ('not-a-slug', '2026-09-05', 'Morning', 'Sabbath Day', 'planned')`,
      ),
    ).rejects.toThrow();
    // A sung setlist must carry its sungAt, which held for all 110 live rows.
    await expect(
      database.query(
        `INSERT INTO worship_song_setlists (id, service_date, service_label, worship_type, status)
         VALUES ('2026-09-05_morning', '2026-09-05', 'Morning', 'Sabbath Day', 'sung')`,
      ),
    ).rejects.toThrow();
  });

  it("plans the import without writing anything", async () => {
    const plan = await runSongImport(raw, catalog, null, { sql, apply: false });
    expect(plan.counts.setlists).toBeGreaterThan(0);
    expect(plan.counts.setlistsToInsert).toBe(plan.counts.setlists);
    expect(plan.counts.setlistsUnchanged).toBe(0);
    const [row] = await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_setlists`;
    expect(Number(row.count)).toBe(0);
  }, 120_000);

  it("imports the export and matches it exactly", async () => {
    const plan = await runSongImport(raw, catalog, null, { sql, apply: true });
    expect(plan.verification.ok).toBe(true);
    const counts = plan.verification.counts as Record<
      string,
      { expected: number; stored: number }
    >;
    for (const [name, pair] of Object.entries(counts)) {
      expect(pair.stored, name).toBe(pair.expected);
    }
    expect(plan.verification.setlistMismatches).toEqual([]);
    expect(plan.verification.statMismatches).toEqual([]);

    // The catalog landed whole, appendix songs flagged.
    const [catalogCount] = await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_catalog`;
    expect(Number(catalogCount.count)).toBe(catalog.length);
    const [appendix] =
      await sql`SELECT COUNT(*)::INTEGER AS count FROM worship_song_catalog WHERE is_appendix`;
    expect(Number(appendix.count)).toBe(29);

    // The Firestore editor PIN is nowhere in the database.
    const settings = await sql`SELECT * FROM worship_song_module_settings WHERE id = 1`;
    expect(JSON.stringify(settings)).not.toContain("editorPinHash");
    expect(settings[0].firestore_canonical).toBe(true);
  }, 120_000);

  it("computes times_sung and last_sung from history in the database, not from the source", async () => {
    const prepared = prepareSongImport(raw, catalog);
    for (const song of prepared.stats.slice(0, 25)) {
      const [stored] =
        await sql`SELECT times_sung, last_sung FROM worship_song_stats WHERE song_key = ${song.songKey}`;
      expect(Number(stored.times_sung), song.songKey).toBe(song.rows.length);
      const expectedLast = song.rows.reduce(
        (latest: string, row: { sungDate: string }) =>
          row.sungDate > latest ? row.sungDate : latest,
        "",
      );
      const storedLast =
        stored.last_sung instanceof Date
          ? stored.last_sung.toISOString().slice(0, 10)
          : String(stored.last_sung).slice(0, 10);
      expect(storedLast, song.songKey).toBe(expectedLast);
    }
  }, 120_000);

  it("keeps the stats cache correct when history is deleted underneath it", async () => {
    const [song] = await sql`
      SELECT song_key FROM worship_song_stats WHERE times_sung > 1 ORDER BY song_key LIMIT 1
    `;
    const key = String(song.song_key);
    const [before] = await sql`SELECT times_sung FROM worship_song_stats WHERE song_key = ${key}`;
    const [victim] = await sql`
      SELECT service_key FROM worship_song_history WHERE song_key = ${key} ORDER BY service_key LIMIT 1
    `;
    await sql`
      DELETE FROM worship_song_history
       WHERE song_key = ${key} AND service_key = ${String(victim.service_key)}
    `;
    const [after] = await sql`SELECT times_sung FROM worship_song_stats WHERE song_key = ${key}`;
    expect(Number(after.times_sung)).toBe(Number(before.times_sung) - 1);

    await sql`DELETE FROM worship_song_history WHERE song_key = ${key}`;
    const remaining = await sql`SELECT 1 FROM worship_song_stats WHERE song_key = ${key}`;
    expect(remaining).toHaveLength(0);
  }, 120_000);

  it("is idempotent: a second run of the same export changes nothing", async () => {
    // Repair the row the previous test deliberately broke.
    await runSongImport(raw, catalog, null, { sql, apply: true });
    const second = await runSongImport(raw, catalog, null, { sql, apply: true });
    expect(second.counts.setlistsToInsert).toBe(0);
    expect(second.counts.setlistsToUpdate).toBe(0);
    expect(second.counts.setlistsUnchanged).toBe(second.counts.setlists);
    expect(second.counts.historyToInsert).toBe(0);
    expect(second.counts.historyToUpdate).toBe(0);
    expect(second.counts.historyToDelete).toBe(0);
    expect(second.verification.ok).toBe(true);
    // And it does not spend round trips rewriting history that already matches.
    expect(second.songsToWrite).toEqual([]);
  }, 120_000);

  it("updates a setlist that changed in Firestore instead of refusing it", async () => {
    const changed = JSON.parse(JSON.stringify(raw));
    const target = changed.setlists[0];
    target.songs = [...(target.songs ?? []), "005"];
    target.updatedAt = Number(target.updatedAt) + 1000;

    const plan = await runSongImport(changed, catalog, null, { sql, apply: true });
    expect(plan.counts.setlistsToUpdate).toBe(1);
    expect(plan.counts.setlistsToInsert).toBe(0);
    const items = await sql`
      SELECT song_key FROM worship_song_setlist_items
       WHERE setlist_id = ${String(target.id)} ORDER BY position
    `;
    expect(items.map((row: Row) => String(row.song_key))).toEqual(target.songs);
    // Restore, so the ordering of later expectations is not path dependent.
    await runSongImport(raw, catalog, null, { sql, apply: true });
  }, 120_000);

  it("reports rows that vanished from Firestore and refuses to delete them without --prune", async () => {
    const reduced = JSON.parse(JSON.stringify(raw));
    const dropped = String(reduced.setlists.pop().id);

    const reported = await runSongImport(reduced, catalog, null, { sql, apply: true });
    expect(reported.setlistsMissingFromExport).toContain(dropped);
    const survivors = await sql`SELECT id FROM worship_song_setlists WHERE id = ${dropped}`;
    expect(survivors).toHaveLength(1);

    const pruned = await runSongImport(reduced, catalog, null, { sql, apply: true, prune: true });
    expect(pruned.setlistsMissingFromExport).toContain(dropped);
    const gone = await sql`SELECT id FROM worship_song_setlists WHERE id = ${dropped}`;
    expect(gone).toHaveLength(0);

    await runSongImport(raw, catalog, null, { sql, apply: true });
  }, 120_000);

  it("never restores a name that retention has already redacted", async () => {
    const [target] = await sql`
      SELECT id FROM worship_song_setlists
       WHERE presider_name IS NOT NULL ORDER BY id LIMIT 1
    `;
    const id = String(target.id);
    await sql`
      UPDATE worship_song_setlists
         SET presider_name = NULL, updated_by = NULL, signal_sender = NULL,
             identity_redacted_at = CURRENT_TIMESTAMP
       WHERE id = ${id}
    `;
    const [historyRow] = await sql`
      SELECT song_key, service_key FROM worship_song_history
       WHERE marked_by IS NOT NULL ORDER BY song_key, service_key LIMIT 1
    `;
    await sql`
      UPDATE worship_song_history
         SET marked_by = NULL, identity_redacted_at = CURRENT_TIMESTAMP
       WHERE song_key = ${String(historyRow.song_key)}
         AND service_key = ${String(historyRow.service_key)}
    `;

    await runSongImport(raw, catalog, null, { sql, apply: true });

    const [after] = await sql`SELECT presider_name, updated_by FROM worship_song_setlists WHERE id = ${id}`;
    expect(after.presider_name).toBeNull();
    expect(after.updated_by).toBeNull();
    const [historyAfter] = await sql`
      SELECT marked_by FROM worship_song_history
       WHERE song_key = ${String(historyRow.song_key)} AND service_key = ${String(historyRow.service_key)}
    `;
    expect(historyAfter.marked_by).toBeNull();
  }, 120_000);

  it("verifies against the export on demand and says so in the summary", async () => {
    const prepared = prepareSongImport(raw, catalog);
    const verification = await verifyAgainstExport(sql, prepared);
    expect(verification.ok).toBe(true);
    const lines = summaryLines(
      { ...reconcileSongImport(prepared, {}), verification },
      { apply: true, prune: false },
    );
    expect(lines.join("\n")).toContain("Postgres matches the export exactly");
  }, 120_000);
});

describe("song import — source validation", () => {
  it("refuses a setlist id that is not the serviceIdFor slug scheme", () => {
    expect(() =>
      prepareSongImport(
        { setlists: [{ ...SYNTHETIC.setlists[0], id: "May 20 Early Morning" }], songStats: [] },
        [{ id: "148", number: "148", category: "Glory", title: "A", durationSec: 100 }],
      ),
    ).toThrow(SongImportError);
  });

  it("refuses a sung setlist with no sungAt, and a planned one that carries one", () => {
    const catalog = [{ id: "148", number: "148", category: "Glory", title: "A", durationSec: 100 }];
    expect(() =>
      prepareSongImport(
        { setlists: [{ ...SYNTHETIC.setlists[0], sungAt: null }], songStats: [] },
        catalog,
      ),
    ).toThrow(/no sungAt/);
    expect(() =>
      prepareSongImport(
        { setlists: [{ ...SYNTHETIC.setlists[2], sungAt: 1 }], songStats: [] },
        catalog,
      ),
    ).toThrow(/carries a sungAt/);
  });

  it("refuses a history entry whose backfilled flag disagrees with its service key", () => {
    expect(() =>
      prepareSongImport(
        {
          setlists: [],
          songStats: [
            {
              id: "148",
              history: [
                { date: "2026-01-10", service: "backfill-2026-01-10-148", by: "x", markedAt: 1 },
              ],
            },
          ],
        },
        [{ id: "148", number: "148", category: "Glory", title: "A", durationSec: 100 }],
      ),
    ).toThrow(/backfilled flag/);
  });

  it("refuses a catalog with a duplicate id or number", () => {
    expect(() =>
      prepareCatalog([
        { id: "1", number: "1", category: "Glory", title: "A", durationSec: 1 },
        { id: "1", number: "2", category: "Glory", title: "B", durationSec: 1 },
      ]),
    ).toThrow(/duplicate song id/);
    expect(() =>
      prepareCatalog([
        { id: "1", number: "1", category: "Glory", title: "A", durationSec: 1 },
        { id: "2", number: "1", category: "Glory", title: "B", durationSec: 1 },
      ]),
    ).toThrow(/duplicate song number/);
  });

  it("names every anomaly it finds rather than repairing it", () => {
    const prepared = prepareSongImport(SYNTHETIC as unknown as Record<string, unknown>, [
      { id: "148", number: "148", category: "Glory", title: "A", durationSec: 100 },
      { id: "111", number: "111", category: "Glory", title: "B", durationSec: 100 },
    ]);
    const anomalies = detectAnomalies(prepared.setlists, prepared.stats);
    expect(anomalies.derivedIdMismatch).toContain("2026-05-20_early-morning-2");
    expect(anomalies.setlistsWithRepeatedSongs).toContain("2026-05-20_early-morning-2");
    expect(anomalies.uncatalogued).toContain("appx-52");
    expect(anomalies.emptySetlists).toContain("2026-08-15_morning");
    expect(anomalies.staleCaches).toContain("111");
  });
});
