/**
 * Section 9 — the Signal robot's dual-write into LV Zion, against the real
 * migrations on a real Postgres (PGlite) and through the same service function
 * the route calls.
 *
 * What is worth proving here is everything that would only show up as two
 * systems quietly disagreeing about the church's worship record:
 *
 *   - the setlist the robot files carries the id `serviceIdFor` produces, and a
 *     payload whose id does NOT match its own date and label is refused;
 *   - replaying the same message — which is the normal case, because the daemon
 *     retries from an outbox whenever LV Zion is unreachable — changes nothing;
 *   - a presider's hand-built plan is UNIONED into, never clobbered, exactly as
 *     the daemon merges in Firestore;
 *   - a merge keeps the setlist's own worship type, so a human correction
 *     survives the robot;
 *   - the counters that come back are the DATABASE TRIGGER's, and the ingest
 *     never writes them;
 *   - a song listed twice on one setlist still counts once;
 *   - a redacted row keeps its redaction: retention wins over a re-ingest.
 *
 * Every date is derived from today, for the reason Section 5 recorded: a
 * hard-coded fixture date expires the moment that Saturday passes.
 */
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "@/lib/partner/db";

import { GET, POST } from "@/app/api/internal/song-ingest/route";

import { serviceIdFor } from "./song-lib";
import {
  cleanSignalIngest,
  getSongIngestParity,
  ingestSignalSetlist,
} from "./song-ingest";
import { WorshipDataError } from "./types";

let db: PGlite;

function isoShift(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Yesterday: what the daemon attributes a Saturday-evening post to. */
const SERVICE_DATE = isoShift(-1);
const SETLIST_ID = serviceIdFor(SERVICE_DATE, "Morning");
const OTHER_DATE = isoShift(-8);
const OTHER_SETLIST_ID = serviceIdFor(OTHER_DATE, "Evening");

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function adapter(target: PGlite | { query: PGlite["query"] }): PartnerSql {
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const result = await target.query<T>(pgQuery(query), params);
      return result.rows;
    },
    async get<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
      return (await sql.all<T>(query, params))[0];
    },
    async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
      const result = await target.query(pgQuery(query), params);
      return { changes: result.affectedRows ?? 0 };
    },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
      if (!(target instanceof PGlite)) return work(sql);
      return (await target.transaction(async (tx) =>
        work(adapter(tx as unknown as { query: PGlite["query"] })),
      )) as T;
    },
  };
  return sql;
}

/**
 * Read `last_sung` through `to_char` rather than the driver's Date, so an
 * assertion cannot pass or fail because of the machine's timezone.
 */
async function statsFor(songKey: string) {
  const rows = await db.query<{ times_sung: number; last_sung: string | null }>(
    `SELECT times_sung, to_char(last_sung, 'YYYY-MM-DD') AS last_sung
       FROM worship_song_stats WHERE song_key = $1`,
    [songKey],
  );
  return rows.rows[0] ?? null;
}

async function setlistRow(id: string) {
  const rows = await db.query<Record<string, unknown>>(
    `SELECT status, source, signal_sender, worship_type, presider_name, notes,
            imported_at, to_char(service_date, 'YYYY-MM-DD') AS service_date
       FROM worship_song_setlists WHERE id = $1`,
    [id],
  );
  return rows.rows[0] ?? null;
}

async function songsOf(id: string): Promise<string[]> {
  const rows = await db.query<{ song_key: string }>(
    `SELECT song_key FROM worship_song_setlist_items
      WHERE setlist_id = $1 ORDER BY position`,
    [id],
  );
  return rows.rows.map((row) => row.song_key);
}

/** The payload the daemon posts, with only the fields a test wants changed. */
function payload(overrides: Record<string, unknown> = {}) {
  return {
    setlistId: SETLIST_ID,
    date: SERVICE_DATE,
    serviceLabel: "Morning",
    worshipType: "Sabbath Day",
    songs: ["001", "002", "003"],
    sender: "Sister Signal",
    markedAt: Date.parse(`${SERVICE_DATE}T18:30:00Z`),
    messageId: "+15550000000-1786000000000",
    ...overrides,
  };
}

beforeAll(async () => {
  db = new PGlite();
  // The partner migrations build on the legacy Prime Time tables, exactly as
  // `scripts/check-partner-migrations.mjs` rehearses them.
  await db.exec(`
    CREATE TABLE clusters (
      id INTEGER PRIMARY KEY, region TEXT NOT NULL, name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL, chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery', address TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE, traffic INTEGER NOT NULL DEFAULT 2
    );
    CREATE TABLE signups (
      id INTEGER PRIMARY KEY, date TEXT NOT NULL, slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id), member_name TEXT NOT NULL,
      grp TEXT NOT NULL, owner_token TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX uniq_signup_member ON signups(date, slot, member_name);
  `);
  const migrationDir = join(process.cwd(), "migrations", "partner");
  const filenames = (await readdir(migrationDir))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort();
  for (const filename of filenames) {
    await db.exec(await readFile(join(migrationDir, filename), "utf8"));
  }
  await db.exec(`
    INSERT INTO worship_song_catalog
      (song_key, song_number, category, title, duration_sec, is_appendix)
    VALUES
      ('001', '001', 'Festival', 'Song One', 180, FALSE),
      ('002', '002', 'Glory', 'Song Two', 210, FALSE),
      ('003', '003', 'Gratitude', 'Song Three', 240, FALSE),
      ('004', '004', 'Faith', 'Song Four', 200, FALSE);
  `);
  setPartnerDbForTests(adapter(db));
}, 180_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

describe("Section 9 — what the endpoint refuses", () => {
  it("refuses a setlist id that does not match its own date and label", () => {
    expect(() =>
      cleanSignalIngest(payload({ setlistId: `${SERVICE_DATE}_evening` })),
    ).toThrowError(/does not match/i);
  });

  it("refuses a hand-suffixed second-service id, which no robot produces", () => {
    expect(() =>
      cleanSignalIngest(payload({ setlistId: `${SETLIST_ID}-2` })),
    ).toThrowError(/does not match/i);
  });

  it("refuses a service time the Firestore ids never use", () => {
    expect(() => cleanSignalIngest(payload({ serviceLabel: "Midnight" }))).toThrowError(
      /service time/i,
    );
  });

  it("refuses a date far outside the window a Signal post can mean", () => {
    const far = isoShift(400);
    expect(() =>
      cleanSignalIngest(
        payload({ date: far, setlistId: serviceIdFor(far, "Morning") }),
      ),
    ).toThrowError(/too far from today/i);
  });

  it("refuses a song key that is not a song key", () => {
    expect(() => cleanSignalIngest(payload({ songs: ["001", "DROP TABLE"] }))).toThrowError(
      /not a song key/i,
    );
  });

  it("refuses a sung service with no songs at all", () => {
    expect(() => cleanSignalIngest(payload({ songs: [] }))).toThrowError(
      /at least one song/i,
    );
  });

  it("accepts the labels the daemon actually produces", () => {
    for (const label of ["Early Morning", "Morning", "Afternoon", "Evening"]) {
      const id = serviceIdFor(SERVICE_DATE, label);
      expect(
        cleanSignalIngest(payload({ serviceLabel: label, setlistId: id })).setlistId,
      ).toBe(id);
    }
  });
});

describe("Section 9 — the first message for a service", () => {
  it("creates the setlist already sung, sourced to Signal, and never imported", async () => {
    const result = await ingestSignalSetlist(payload());
    expect(result.created).toBe(true);
    expect(result.setlistId).toBe(SETLIST_ID);
    expect(result.songs).toEqual(["001", "002", "003"]);
    expect(result.historyAdded).toEqual(["001", "002", "003"]);
    expect(result.historyRows).toBe(3);

    const row = await setlistRow(SETLIST_ID);
    expect(row).toMatchObject({
      status: "sung",
      source: "signal",
      signal_sender: "Sister Signal",
      service_date: SERVICE_DATE,
    });
    // Nobody presided in the record: the person who posted the numbers is a
    // witness. And `imported_at` stays NULL so the Firestore importer's --prune
    // can never delete a row the robot wrote.
    expect(row?.presider_name).toBeNull();
    expect(row?.imported_at).toBeNull();
    expect(await songsOf(SETLIST_ID)).toEqual(["001", "002", "003"]);
  });

  it("leaves the counters to the trigger, and reports exactly what it stored", async () => {
    expect(await statsFor("001")).toEqual({ times_sung: 1, last_sung: SERVICE_DATE });
    expect(await statsFor("002")).toEqual({ times_sung: 1, last_sung: SERVICE_DATE });
    // A song that was not sung has no stats row at all, which is what makes the
    // trigger's definition the same as `recompute()`.
    expect(await statsFor("004")).toBeNull();

    // The numbers the daemon compares against Firestore are read back from the
    // database, not computed by the ingest — so they cannot flatter themselves.
    const replay = await ingestSignalSetlist(payload());
    expect(replay.stats).toEqual([
      { songKey: "001", timesSung: 1, lastSung: SERVICE_DATE },
      { songKey: "002", timesSung: 1, lastSung: SERVICE_DATE },
      { songKey: "003", timesSung: 1, lastSung: SERVICE_DATE },
    ]);
  });

  it("writes one audit row naming the Signal sender and no actor", async () => {
    const rows = await db.query<{ actor_user_id: string | null; reason: string }>(
      `SELECT actor_user_id, reason FROM worship_audit_events
        WHERE action = 'song_setlist_signal_ingested' AND resource_id = $1
        ORDER BY created_at`,
      [SETLIST_ID],
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    expect(rows.rows[0].actor_user_id).toBeNull();
    expect(rows.rows[0].reason).toContain("Sister Signal");
  });
});

describe("Section 9 — replaying the same message", () => {
  it("is a no-op: no new history, no double count", async () => {
    const before = await getSongIngestParity();
    const result = await ingestSignalSetlist(payload());
    expect(result.created).toBe(false);
    expect(result.historyAdded).toEqual([]);
    expect(result.historyRows).toBe(3);
    const after = await getSongIngestParity();
    expect(after.historyRows).toBe(before.historyRows);
    expect(after.setlists).toBe(before.setlists);
    expect(await statsFor("001")).toEqual({ times_sung: 1, last_sung: SERVICE_DATE });
  });

  it("counts a song listed twice on one setlist once", async () => {
    const result = await ingestSignalSetlist(
      payload({ songs: ["001", "002", "003", "001"] }),
    );
    // The union does not add a song already on the list, so the stored list is
    // unchanged — and even if it were listed twice, applySung dedupes on the
    // service key rather than on the song.
    expect(result.songs).toEqual(["001", "002", "003"]);
    expect(result.historyRows).toBe(3);
    expect(await statsFor("001")).toEqual({ times_sung: 1, last_sung: SERVICE_DATE });
  });
});

describe("Section 9 — a presider got there first", () => {
  it("unions into a hand-built plan instead of clobbering it", async () => {
    await db.exec(`
      INSERT INTO worship_song_setlists
        (id, service_date, service_label, worship_type, presider_name, notes,
         status, source, updated_by, created_at, updated_at)
      VALUES ('${OTHER_SETLIST_ID}', DATE '${OTHER_DATE}', 'Evening', 'Passover',
              'B. Presider', 'Bring the second hymnal.', 'planned', 'manual',
              'B. Presider', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
      INSERT INTO worship_song_setlist_items (setlist_id, position, song_key)
      VALUES ('${OTHER_SETLIST_ID}', 1, '004'), ('${OTHER_SETLIST_ID}', 2, '001');
    `);

    const result = await ingestSignalSetlist(
      payload({
        setlistId: OTHER_SETLIST_ID,
        date: OTHER_DATE,
        serviceLabel: "Evening",
        worshipType: "Sabbath Day",
        songs: ["001", "002"],
        markedAt: Date.parse(`${OTHER_DATE}T20:00:00Z`),
      }),
    );

    expect(result.created).toBe(false);
    // The presider's order is preserved and only the genuinely new song is added.
    expect(result.songs).toEqual(["004", "001", "002"]);
    expect(await songsOf(OTHER_SETLIST_ID)).toEqual(["004", "001", "002"]);
    expect([...result.historyAdded].sort()).toEqual(["001", "002", "004"]);
  });

  it("keeps the setlist's own worship type, notes and presider", async () => {
    const row = await setlistRow(OTHER_SETLIST_ID);
    // The robot attributed "Sabbath Day" from a weekday rule; the presider had
    // corrected it to "Passover". The correction wins, exactly as it does in
    // Firestore, where the daemon writes back the fetched document's value.
    expect(row).toMatchObject({
      worship_type: "Passover",
      presider_name: "B. Presider",
      notes: "Bring the second hymnal.",
      status: "sung",
      source: "signal",
    });
  });

  it("counted the second service separately for a song sung at both", async () => {
    expect(await statsFor("001")).toEqual({ times_sung: 2, last_sung: SERVICE_DATE });
    expect(await statsFor("004")).toEqual({ times_sung: 1, last_sung: OTHER_DATE });
  });
});

describe("Section 9 — retention wins over a re-ingest", () => {
  it("does not put a redacted sender's name back on the setlist", async () => {
    await db.exec(`
      UPDATE worship_song_setlists
         SET signal_sender = NULL, updated_by = NULL,
             identity_redacted_at = CURRENT_TIMESTAMP
       WHERE id = '${SETLIST_ID}';
    `);
    await ingestSignalSetlist(payload({ sender: "Sister Signal" }));
    const row = await setlistRow(SETLIST_ID);
    expect(row?.signal_sender).toBeNull();
  });

  it("writes a NEW history row for a redacted setlist already redacted", async () => {
    // The dangerous case: a second Signal post names one more song for a
    // service whose names have already been aged out. `applySung` protects the
    // rows that exist; this one does not exist yet.
    const result = await ingestSignalSetlist(
      payload({ songs: ["001", "002", "003", "004"], sender: "Sister Signal" }),
    );
    expect(result.historyAdded).toEqual(["004"]);
    const rows = await db.query<{ marked_by: string | null; redacted: string | null }>(
      `SELECT marked_by, identity_redacted_at AS redacted
         FROM worship_song_history WHERE song_key = '004' AND service_key = $1`,
      [SETLIST_ID],
    );
    expect(rows.rows[0].marked_by).toBeNull();
    expect(rows.rows[0].redacted).not.toBeNull();
  });
});

describe("Section 9 — the parity endpoint", () => {
  it("reports counts and the newest Signal setlist, and no names", async () => {
    const parity = await getSongIngestParity();
    expect(parity.schemaVersion).toBe(1030);
    expect(parity.setlists).toBe(2);
    expect(parity.signalSetlists).toBe(2);
    expect(parity.historyRows).toBe(7);
    expect(parity.statsRows).toBe(4);
    expect(parity.catalogSongs).toBe(4);
    expect(parity.latestSignalSetlistId).not.toBeNull();
    expect(JSON.stringify(parity)).not.toContain("Presider");
  });
});

/**
 * The route, not only the service. Section 4's review found the shape where a
 * closed page still had a wide-open API behind it, so the thing that has to be
 * proven is the HTTP boundary: who is refused, with what status, and whether an
 * error ever echoes what was sent.
 */
describe("Section 9 — the endpoint's door", () => {
  const TOKEN = "section-nine-token-0123456789-0123456789";
  const URL = "https://lvzion.vercel.app/api/internal/song-ingest";

  function request(body: unknown, token: string | null, method = "POST") {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    return new Request(URL, {
      method,
      headers,
      ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
    }) as unknown as Parameters<typeof POST>[0];
  }

  it("answers 503 when no token is configured, never accepting an anonymous write", async () => {
    delete process.env.SONG_INGEST_TOKEN;
    const response = await POST(request(payload(), TOKEN));
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("song_ingest_not_configured");
  });

  it("refuses a caller with no token, and one with the wrong token", async () => {
    process.env.SONG_INGEST_TOKEN = TOKEN;
    expect((await POST(request(payload(), null))).status).toBe(401);
    expect((await POST(request(payload(), "not-the-token"))).status).toBe(401);
    expect((await GET(request(null, "not-the-token", "GET"))).status).toBe(401);
  });

  it("refuses a token that is too short to be one, rather than trusting it", async () => {
    process.env.SONG_INGEST_TOKEN = "short";
    expect((await POST(request(payload(), "short"))).status).toBe(503);
    process.env.SONG_INGEST_TOKEN = TOKEN;
  });

  it("maps a malformed payload to 422 with a code, and echoes nothing back", async () => {
    const response = await POST(request(payload({ songs: ["../../etc/passwd"] }), TOKEN));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error.code).toBe("invalid_song");
    expect(JSON.stringify(body)).not.toContain("passwd");
  });

  it("accepts a real payload and answers with the parity numbers", async () => {
    const response = await POST(request(payload(), TOKEN));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.setlistId).toBe(SETLIST_ID);
    expect(body.created).toBe(false);
    expect(Array.isArray(body.stats)).toBe(true);
  });

  it("serves counts on GET, and no cache anywhere", async () => {
    const response = await GET(request(null, TOKEN, "GET"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect((await response.json()).schemaVersion).toBe(1030);
  });
});

describe("Section 9 — a site without migration 030", () => {
  it("answers 503, which the daemon retries rather than discards", async () => {
    const bare = new PGlite();
    await bare.exec(
      `CREATE TABLE partner_schema_migrations (version INTEGER PRIMARY KEY,
         applied_at TEXT NOT NULL)`,
    );
    try {
      await ingestSignalSetlist(payload(), adapter(bare));
      throw new Error("expected the ingest to refuse");
    } catch (error) {
      expect(error).toBeInstanceOf(WorshipDataError);
      expect((error as WorshipDataError).status).toBe(503);
    } finally {
      await bare.close();
    }
  });
});
