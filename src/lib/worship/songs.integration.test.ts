/**
 * Section 8 — the New Song planner, against the real migrations on a real
 * Postgres (PGlite) and through the same service functions the HTTP routes call.
 *
 * The things worth proving here are the ones that would be invisible in a unit
 * test and expensive in production:
 *
 *   - the setlist a presider creates carries the id `serviceIdFor` produces, so
 *     it is the same document the Signal robot writes to in Section 9;
 *   - marking a service sung goes through `applySung`, and the counters that
 *     come back are the DATABASE TRIGGER's, not the caller's — which is the one
 *     structural difference from Firestore and the reason the two systems
 *     cannot drift;
 *   - the dedupe rules survive the round trip: a song listed twice counts once,
 *     and marking the same service sung twice changes nothing;
 *   - undo empties a song's history and takes its stats row with it;
 *   - somebody else's service is read-only.
 *
 * Every date is derived from today. Section 5 lost a Playwright test to a
 * hard-coded fixture date that expired the moment that Saturday passed.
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
import type { PartnerActor } from "@/lib/partner/types";

import { serviceIdFor } from "./song-lib";
import {
  backfillSongSung,
  createSongSetlist,
  getSongPlannerSnapshot,
  isSongPlannerAvailable,
  markSongSetlistSung,
  resetSongSchemaCacheForTests,
  saveSongSetlist,
  suggestedServiceLabel,
  undoSongSetlistSung,
} from "./songs";

const ADMIN_ID = "usr_aaaa1111111111111111111111111111";
const PRESIDER_ID = "usr_bbbb2222222222222222222222222222";
const OTHER_ID = "usr_cccc3333333333333333333333333333";
const OTHER_COORDINATOR_ID = "usr_dddd3333333333333333333333333333";
const DEPARTMENT = "wdep_dddd444444444444444444444444dddd";
const OTHER_DEPARTMENT = "wdep_aaaa444444444444444444444444aaaa";
const PRESIDER_ROLE = "wrol_eeee555555555555555555555555eeee";
const SERVICE_ID = "svc_section_eight_primary";
const OTHER_SERVICE_ID = "svc_section_eight_other";

let db: PGlite;

function isoShift(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A Saturday-ish future date the planner window definitely contains. */
const SERVICE_DATE = isoShift(14);
const OTHER_SERVICE_DATE = isoShift(21);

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

function actorFor(
  userId: string,
  displayName: string,
  extra: Partial<PartnerActor> = {},
): PartnerActor {
  return {
    sessionId: `ses_${userId}`,
    user: { id: userId, displayName } as PartnerActor["user"],
    memberships: [],
    modules: { worship: true, rooms: userId === ADMIN_ID },
    isAppAdmin: userId === ADMIN_ID,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
    ...extra,
  } as PartnerActor;
}

const admin = actorFor(ADMIN_ID, "Section Eight Admin");
const presider = actorFor(PRESIDER_ID, "B. Section Eight");
const other = actorFor(OTHER_ID, "S. Somebody Else");
const otherCoordinator = actorFor(
  OTHER_COORDINATOR_ID,
  "Other Department Coordinator",
);

/**
 * `last_sung` is read back through `to_char` rather than the driver's Date, so
 * the assertion cannot pass or fail because of the machine's timezone. A DATE
 * column that arrives as a local-midnight Date is exactly how an off-by-one day
 * gets into a sung count.
 */
async function statsFor(songKey: string) {
  const rows = await db.query<{ times_sung: number; last_sung: string | null }>(
    `SELECT times_sung, to_char(last_sung, 'YYYY-MM-DD') AS last_sung
       FROM worship_song_stats WHERE song_key = $1`,
    [songKey],
  );
  return rows.rows[0] ?? null;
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
    INSERT INTO partner_profiles (id, display_name, active, created_at, updated_at)
    VALUES
      ('${ADMIN_ID}', 'Section Eight Admin', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${PRESIDER_ID}', 'B. Section Eight', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${OTHER_ID}', 'S. Somebody Else', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO partner_profiles (id, display_name, active, created_at, updated_at)
    VALUES ('${OTHER_COORDINATOR_ID}', 'Other Department Coordinator', 1,
            CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

    INSERT INTO partner_global_role_appointments
      (id, user_id, role, started_at, appointed_by_user_id, created_at)
    VALUES ('gra_s8', '${ADMIN_ID}', 'app_admin', CURRENT_TIMESTAMP,
            '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO partner_webauthn_credentials
      (id, user_id, credential_id, public_key, public_key_algorithm, sign_count,
       discoverable, backup_eligible, backup_state, created_at)
    VALUES ('pwc_s8', '${ADMIN_ID}', 'cred-s8', 'key-s8', -7, 0,
            TRUE, FALSE, FALSE, CURRENT_TIMESTAMP);

    INSERT INTO worship_departments (id, name, slug, sort_order, created_by_user_id)
    VALUES ('${DEPARTMENT}', 'Worship', 'worship', 0, '${ADMIN_ID}');
    INSERT INTO worship_departments (id, name, slug, sort_order, created_by_user_id)
    VALUES ('${OTHER_DEPARTMENT}', 'Media', 'media', 1, '${ADMIN_ID}');

    INSERT INTO worship_duty_roles
      (id, department_id, name, stable_key, sheet_column_key, sheet_header,
       positions_per_service, is_presider, sort_order, created_by_user_id)
    VALUES ('${PRESIDER_ROLE}', '${DEPARTMENT}', 'Presider', 'presider_s8',
            'wrol_presider_s8', 'Presider', 1, TRUE, 1, '${ADMIN_ID}');

    INSERT INTO worship_roster_entries
      (id, department_id, display_name, user_id, active, created_by_user_id)
    VALUES
      ('wros_s8_presider', '${DEPARTMENT}', 'B. Section Eight', '${PRESIDER_ID}',
       TRUE, '${ADMIN_ID}'),
      ('wros_s8_other', '${DEPARTMENT}', 'S. Somebody Else', '${OTHER_ID}',
       TRUE, '${ADMIN_ID}');

    INSERT INTO worship_department_memberships
      (id, department_id, user_id, roster_entry_id, membership_role, started_at,
       invited_by_user_id, created_at)
    VALUES
      ('wdm_s8_presider', '${DEPARTMENT}', '${PRESIDER_ID}', 'wros_s8_presider',
       'member', CURRENT_TIMESTAMP, '${ADMIN_ID}', CURRENT_TIMESTAMP),
      ('wdm_s8_other', '${DEPARTMENT}', '${OTHER_ID}', 'wros_s8_other',
       'member', CURRENT_TIMESTAMP, '${ADMIN_ID}', CURRENT_TIMESTAMP);
    INSERT INTO worship_department_memberships
      (id, department_id, user_id, membership_role, started_at,
       invited_by_user_id, created_at)
    VALUES ('wdm_s8_other_coordinator', '${OTHER_DEPARTMENT}',
            '${OTHER_COORDINATOR_ID}', 'coordinator', CURRENT_TIMESTAMP,
            '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO worship_services
      (id, service_date, service_slot, name, local_start_time, timezone, state,
       source, created_by_user_id, published_at, published_by_user_id)
    VALUES
      ('${SERVICE_ID}', DATE '${SERVICE_DATE}', 'saturday_morning', 'Sabbath Day',
       TIME '09:00', 'America/Los_Angeles', 'published', 'sheet',
       '${ADMIN_ID}', CURRENT_TIMESTAMP, '${ADMIN_ID}'),
      ('${OTHER_SERVICE_ID}', DATE '${OTHER_SERVICE_DATE}', 'saturday_evening',
       'Sabbath Day', TIME '19:00', 'America/Los_Angeles', 'published', 'sheet',
       '${ADMIN_ID}', CURRENT_TIMESTAMP, '${ADMIN_ID}');

    INSERT INTO worship_publish_batches
      (id, department_id, service_id, state, expected_sheet_revision,
       observed_sheet_revision, requested_by_user_id, verified_by_user_id,
       verified_at)
    VALUES
      ('wpb_s8_primary', '${DEPARTMENT}', '${SERVICE_ID}', 'verified', 'rev-1',
       'rev-1', '${ADMIN_ID}', '${ADMIN_ID}', CURRENT_TIMESTAMP),
      ('wpb_s8_other', '${DEPARTMENT}', '${OTHER_SERVICE_ID}', 'verified', 'rev-1',
       'rev-1', '${ADMIN_ID}', '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO worship_assignments
      (id, service_id, duty_role_id, roster_entry_id, position, state, source,
       publish_batch_id, created_by_user_id, updated_by_user_id)
    VALUES
      ('wasg_s8_primary', '${SERVICE_ID}', '${PRESIDER_ROLE}', 'wros_s8_presider',
       1, 'published', 'manual', 'wpb_s8_primary', '${ADMIN_ID}', '${ADMIN_ID}'),
      ('wasg_s8_other', '${OTHER_SERVICE_ID}', '${PRESIDER_ROLE}', 'wros_s8_other',
       1, 'published', 'manual', 'wpb_s8_other', '${ADMIN_ID}', '${ADMIN_ID}');
  `);

  setPartnerDbForTests(adapter(db));
  resetSongSchemaCacheForTests();
}, 180_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

describe("Section 8 — the planner refuses to open on an empty catalog", () => {
  it("stays unavailable until the versioned-save migration is recorded", async () => {
    await db.exec("DELETE FROM partner_schema_migrations WHERE version = 1037");
    resetSongSchemaCacheForTests();

    expect(await isSongPlannerAvailable()).toBe(false);
    const snapshot = await getSongPlannerSnapshot(presider);
    expect(snapshot.available).toBe(false);
    expect(snapshot.unavailableReason).toMatch(/database tables/i);

    await db.exec(`
      INSERT INTO partner_schema_migrations(version, applied_at)
      VALUES (1037, CURRENT_TIMESTAMP::TEXT)
    `);
    resetSongSchemaCacheForTests();
  });

  it("reports itself unavailable before the song data is imported", async () => {
    expect(await isSongPlannerAvailable()).toBe(false);
    const snapshot = await getSongPlannerSnapshot(presider);
    expect(snapshot.available).toBe(false);
    expect(snapshot.unavailableReason).toMatch(/catalog/i);
    expect(snapshot.catalog).toHaveLength(0);
  });

  it("becomes available once the catalog is there", async () => {
    await db.exec(`
      INSERT INTO worship_song_catalog
        (song_key, song_number, category, title, duration_sec, is_appendix)
      VALUES
        ('1', '1', 'Festival', 'Song One', 180, FALSE),
        ('2', '2', 'Glory', 'Song Two', 210, FALSE),
        ('3', '3', 'Gratitude', 'Song Three', 240, FALSE),
        ('4', '4', 'Faith', 'Song Four', 200, FALSE),
        ('appx-9', 'A9', 'Appendix', 'Appendix Nine', 150, TRUE);
    `);
    resetSongSchemaCacheForTests();
    expect(await isSongPlannerAvailable()).toBe(true);
  });
});

describe("Section 8 — the presider's own duties", () => {
  it("lists the Presider duty with the label its slot suggests", async () => {
    const snapshot = await getSongPlannerSnapshot(presider);
    expect(snapshot.available).toBe(true);
    expect(snapshot.canEdit).toBe(true);
    expect(snapshot.canAdminister).toBe(false);
    expect(snapshot.duties).toHaveLength(1);
    expect(snapshot.duties[0]).toMatchObject({
      serviceId: SERVICE_ID,
      serviceDate: SERVICE_DATE,
      suggestedLabel: "Morning",
      setlistId: null,
    });
    expect(snapshot.catalog).toHaveLength(5);
  });

  it("maps every LV Zion slot to a label the Firestore ids actually use", () => {
    expect(suggestedServiceLabel("saturday_morning")).toBe("Morning");
    expect(suggestedServiceLabel("saturday_afternoon")).toBe("Afternoon");
    expect(suggestedServiceLabel("saturday_evening")).toBe("Evening");
    expect(suggestedServiceLabel("tuesday")).toBe("Evening");
    expect(suggestedServiceLabel("special")).toBe("Morning");
  });
});

describe("Section 8 — starting a plan", () => {
  it("uses serviceIdFor for the id, so it is the document the robot writes", async () => {
    const created = await createSongSetlist(presider, {
      date: SERVICE_DATE,
      serviceLabel: "Morning",
      worshipType: "Sabbath Day",
      serviceId: SERVICE_ID,
    });
    expect(created.id).toBe(serviceIdFor(SERVICE_DATE, "Morning"));
    expect(created.serviceId).toBe(SERVICE_ID);
    expect(created.canEdit).toBe(true);
    expect(created.isOwnDuty).toBe(true);
    expect(created.status).toBe("planned");
  });

  it("is idempotent — two presiders opening the same service get one setlist", async () => {
    const again = await createSongSetlist(presider, {
      date: SERVICE_DATE,
      serviceLabel: "Morning",
      worshipType: "Sabbath Day",
      serviceId: SERVICE_ID,
    });
    expect(again.id).toBe(serviceIdFor(SERVICE_DATE, "Morning"));
    const rows = await db.query(
      "SELECT id FROM worship_song_setlists WHERE service_date = $1",
      [SERVICE_DATE],
    );
    expect(rows.rows).toHaveLength(1);
  });

  it("refuses a label that is not one of the five the ids are built from", async () => {
    await expect(
      createSongSetlist(presider, {
        date: SERVICE_DATE,
        serviceLabel: "Midnight",
        worshipType: "Sabbath Day",
      }),
    ).rejects.toMatchObject({ code: "invalid_label" });
  });

  it("refuses to attach a plan to a service this account does not preside", async () => {
    await expect(
      createSongSetlist(presider, {
        date: OTHER_SERVICE_DATE,
        serviceLabel: "Evening",
        worshipType: "Sabbath Day",
        serviceId: OTHER_SERVICE_ID,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("Section 8 — saving the plan", () => {
  const setlistId = () => serviceIdFor(SERVICE_DATE, "Morning");

  it("stores the songs in order", async () => {
    const saved = await saveSongSetlist(presider, setlistId(), {
      songs: ["1", "2", "3", "2"],
      glorySong: "2",
      thanksSong: null,
      notes: "Second verse only on the last one.",
      worshipType: "Sabbath Day",
    });
    expect(saved.songs).toEqual(["1", "2", "3", "2"]);
    expect(saved.glorySong).toBe("2");
    const items = await db.query<{ position: number; song_key: string }>(
      "SELECT position, song_key FROM worship_song_setlist_items WHERE setlist_id = $1 ORDER BY position",
      [setlistId()],
    );
    expect(items.rows.map((row) => row.song_key)).toEqual(["1", "2", "3", "2"]);
  });

  it("refuses a Glory song that is not on the list", async () => {
    await expect(
      saveSongSetlist(presider, setlistId(), {
        songs: ["1", "2"],
        glorySong: "4",
      }),
    ).rejects.toMatchObject({ code: "invalid_song" });
  });

  it("will not let somebody else's account touch it", async () => {
    await expect(
      saveSongSetlist(other, setlistId(), { songs: ["1"] }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("rejects a stale concurrent save without replacing the newer plan", async () => {
    const before = await getSongPlannerSnapshot(presider);
    const current = before.setlists.find((setlist) => setlist.id === setlistId())!;
    const newer = await saveSongSetlist(presider, setlistId(), {
      songs: [...current.songs],
      glorySong: current.glorySong,
      thanksSong: current.thanksSong,
      notes: "Newer coordinator-reviewed note.",
      worshipType: current.worshipType,
      expectedVersion: current.version,
    });
    expect(newer.version).toBe(current.version + 1);
    await expect(saveSongSetlist(presider, setlistId(), {
      songs: [...current.songs],
      notes: "Stale note that must not win.",
      worshipType: current.worshipType,
      expectedVersion: current.version,
    })).rejects.toMatchObject({ code: "stale_song_plan", status: 409 });
    const after = await getSongPlannerSnapshot(presider);
    expect(after.setlists.find((setlist) => setlist.id === setlistId())?.notes)
      .toBe("Newer coordinator-reviewed note.");
  });

});

describe("Section 8 — marking sung, and the counters that come back", () => {
  const setlistId = () => serviceIdFor(SERVICE_DATE, "Morning");

  it("writes one history row per distinct song and lets the trigger count", async () => {
    const marked = await markSongSetlistSung(presider, setlistId());
    expect(marked.status).toBe("sung");
    expect(marked.sungAt).not.toBeNull();

    const history = await db.query<{ song_key: string }>(
      "SELECT song_key FROM worship_song_history WHERE service_key = $1 ORDER BY song_key",
      [setlistId()],
    );
    // Song "2" is on the list twice and gets ONE row: applySung dedupes on the
    // service, which is also the table's primary key.
    expect(history.rows.map((row) => row.song_key)).toEqual(["1", "2", "3"]);

    expect(await statsFor("2")).toMatchObject({ times_sung: 1 });
    const stats = await statsFor("1");
    expect(stats?.times_sung).toBe(1);
    // The date the service actually happened on, not the machine's idea of it.
    expect(stats?.last_sung).toBe(SERVICE_DATE);
  });

  it("shows the new counters in the next snapshot", async () => {
    const snapshot = await getSongPlannerSnapshot(presider);
    const songOne = snapshot.catalog.find((entry) => entry.id === "1");
    expect(songOne?.timesSung).toBe(1);
    expect(songOne?.lastSung).toBe(SERVICE_DATE);
    const songFour = snapshot.catalog.find((entry) => entry.id === "4");
    expect(songFour?.timesSung).toBe(0);
    expect(songFour?.lastSung).toBeNull();
    expect(snapshot.duties[0]?.setlistId).toBe(setlistId());
  });

  it("marking sung twice changes nothing", async () => {
    await markSongSetlistSung(presider, setlistId());
    expect(await statsFor("1")).toMatchObject({ times_sung: 1 });
    const history = await db.query(
      "SELECT song_key FROM worship_song_history WHERE service_key = $1",
      [setlistId()],
    );
    expect(history.rows).toHaveLength(3);
  });

  it("refuses to change the songs while it is marked sung", async () => {
    await expect(
      saveSongSetlist(presider, setlistId(), { songs: ["1", "4"] }),
    ).rejects.toMatchObject({ code: "setlist_sung" });
  });

  it("still allows a note or the service type to be corrected", async () => {
    const saved = await saveSongSetlist(presider, setlistId(), {
      songs: ["1", "2", "3", "2"],
      glorySong: "2",
      notes: "Corrected afterwards.",
      worshipType: "Third Day",
    });
    expect(saved.notes).toBe("Corrected afterwards.");
    expect(saved.worshipType).toBe("Third Day");
  });

  it("undo removes the history and takes the emptied stats rows with it", async () => {
    const undone = await undoSongSetlistSung(presider, setlistId());
    expect(undone.status).toBe("planned");
    expect(undone.sungAt).toBeNull();
    const history = await db.query(
      "SELECT song_key FROM worship_song_history WHERE service_key = $1",
      [setlistId()],
    );
    expect(history.rows).toHaveLength(0);
    // applyUndo's `removed` list, enforced by the trigger rather than by us.
    expect(await statsFor("1")).toBeNull();
    expect(await statsFor("2")).toBeNull();
    expect(await statsFor("3")).toBeNull();
  });
});

describe("Section 8 — backfilling history without a plan", () => {
  it("is refused for a member who does not coordinate", async () => {
    await expect(
      backfillSongSung(presider, { songKey: "4", date: isoShift(-30) }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("records the entry for an administrator and is idempotent", async () => {
    const date = isoShift(-30);
    const first = await backfillSongSung(admin, { songKey: "4", date });
    expect(first.recorded).toBe(true);
    expect(await statsFor("4")).toMatchObject({ times_sung: 1 });

    const second = await backfillSongSung(admin, { songKey: "4", date });
    expect(second.recorded).toBe(false);
    expect(await statsFor("4")).toMatchObject({ times_sung: 1 });

    const rows = await db.query<{ backfilled: boolean; service_key: string }>(
      "SELECT backfilled, service_key FROM worship_song_history WHERE song_key = $1",
      ["4"],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].backfilled).toBe(true);
    expect(rows.rows[0].service_key).toBe(`backfill-${date}-4`);
  });

  it("refuses a date in the future", async () => {
    await expect(
      backfillSongSung(admin, { songKey: "4", date: isoShift(30) }),
    ).rejects.toMatchObject({ code: "invalid_date" });
  });
});

describe("Section 8 — what a coordinator and a bystander each see", () => {
  it("gives an administrator edit rights over a plan that is not theirs", async () => {
    const snapshot = await getSongPlannerSnapshot(admin);
    expect(snapshot.canAdminister).toBe(true);
    const setlist = snapshot.setlists.find(
      (candidate) => candidate.id === serviceIdFor(SERVICE_DATE, "Morning"),
    );
    expect(setlist?.canEdit).toBe(true);
    expect(setlist?.isOwnDuty).toBe(false);
  });

  it("lets another member read the plan but not change it", async () => {
    const snapshot = await getSongPlannerSnapshot(other);
    const setlist = snapshot.setlists.find(
      (candidate) => candidate.id === serviceIdFor(SERVICE_DATE, "Morning"),
    );
    expect(setlist).toBeDefined();
    expect(setlist?.canEdit).toBe(false);
  });

  it("does not grant Songs authority to a coordinator from another department", async () => {
    await expect(getSongPlannerSnapshot(otherCoordinator)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("lets an administrator-allowlisted department view drafts but never edit them", async () => {
    await db.query(
      `INSERT INTO worship_song_viewer_departments
        (department_id, granted_by_user_id)
       VALUES ($1, $2)`,
      [OTHER_DEPARTMENT, ADMIN_ID],
    );
    const snapshot = await getSongPlannerSnapshot(otherCoordinator);
    expect(snapshot.setlists.length).toBeGreaterThan(0);
    expect(snapshot.canEdit).toBe(false);
    expect(snapshot.setlists.every((setlist) => !setlist.canEdit)).toBe(true);
  });

  it("lets a Worship coordinator edit any assigned Presider service", async () => {
    await db.query(
      `UPDATE worship_department_memberships SET membership_role = 'coordinator'
        WHERE id = 'wdm_s8_other'`,
    );
    try {
      const snapshot = await getSongPlannerSnapshot(other);
      expect(snapshot.canAdminister).toBe(true);
      expect(snapshot.duties.map((duty) => duty.serviceId)).toEqual(
        expect.arrayContaining([SERVICE_ID, OTHER_SERVICE_ID]),
      );
      const current = snapshot.setlists.find(
        (setlist) => setlist.id === serviceIdFor(SERVICE_DATE, "Morning"),
      )!;
      await expect(saveSongSetlist(other, current.id, {
        songs: [...current.songs],
        glorySong: current.glorySong,
        thanksSong: current.thanksSong,
        notes: "Coordinator-reviewed plan.",
        worshipType: current.worshipType,
        expectedVersion: current.version,
      })).resolves.toMatchObject({ notes: "Coordinator-reviewed plan." });
    } finally {
      await db.query(
        `UPDATE worship_department_memberships SET membership_role = 'member'
          WHERE id = 'wdm_s8_other'`,
      );
    }
  });

  it("does not let a Presider claim an unrelated unlinked plan by date alone", async () => {
    const unrelatedId = serviceIdFor(SERVICE_DATE, "Evening");
    await db.query(
      `INSERT INTO worship_song_setlists
        (id, service_date, service_label, worship_type, notes, status, source,
         created_at, updated_at)
       VALUES ($1, $2, 'Evening', 'Special Service', '', 'planned', 'signal',
               CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [unrelatedId, SERVICE_DATE],
    );
    const snapshot = await getSongPlannerSnapshot(presider);
    expect(snapshot.setlists.find((setlist) => setlist.id === unrelatedId)?.canEdit)
      .toBe(false);
    await expect(saveSongSetlist(presider, unrelatedId, {
      songs: [],
      worshipType: "Special Service",
    })).rejects.toMatchObject({ code: "forbidden" });
  });
});
