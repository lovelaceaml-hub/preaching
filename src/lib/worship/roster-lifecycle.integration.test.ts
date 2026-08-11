/**
 * Section 2 of the launch-completion plan loads the six department rosters into
 * production and then has to answer four questions that were deferred as
 * "Partial" while the rosters were empty:
 *
 *   1. does a roster CSV import produce the rows the app expects?
 *   2. does an invitation actually LINK an account to a roster entry?
 *   3. does a linked member then see their own published duty?
 *   4. does the member change-request round trip work end to end?
 *
 * Production cannot answer 2-4 by hand while public demo mode redirects every
 * member-facing page, so they are answered here instead: real migrations, a
 * real Postgres (PGlite), and the same service functions the HTTP routes call.
 *
 * The real roster CSVs live in the gitignored `data/sheet-connect/` folder
 * because they carry member names. When they are present this test validates
 * the actual files; when they are not it falls back to synthetic names, so the
 * repository never has to hold a name to keep its own tests honest.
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

import { getWorshipSnapshot } from "./db";
import {
  acceptWorshipInvitation,
  createWorshipInvitation,
} from "./invitations";
import {
  approveWorshipChangeRequest,
  confirmWorshipAssignment,
  importWorshipRosterCsv,
  listWorshipChangeRequests,
  listWorshipRoster,
  markWorshipAssignmentSeen,
  previewWorshipRosterCsv,
  submitWorshipChangeRequest,
} from "./service";

const ADMIN_ID = "usr_1111111111111111111111111111aaaa";
const MEMBER_ID = "usr_2222222222222222222222222222bbbb";
const WORSHIP_DEPARTMENT = "wdep_3333333333333333333333333333cccc";
const PRESIDER_ROLE = "wrol_4444444444444444444444444444dddd";
const SERMON_ROLE = "wrol_5555555555555555555555555555eeee";
const SERVICE_ID = "svc_20260808_morning";
const SHEET_CONNECT_DIR = join(process.cwd(), "data", "sheet-connect");

/**
 * The six departments the Sheet defines, in the order the generator emits
 * them. `expectRows` is null where the file's own row count is the only truth
 * we can assert — the synthetic fallback has its own count.
 */
const DEPARTMENT_FILES = [
  "roster-lobby.csv",
  "roster-media.csv",
  "roster-translation.csv",
  "roster-usher-brothers.csv",
  "roster-usher-sisters.csv",
  "roster-worship.csv",
];

let db: PGlite;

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

function actorFor(userId: string): PartnerActor {
  return {
    sessionId: `ses_${userId}`,
    user: { id: userId } as PartnerActor["user"],
    memberships: [],
    modules: { worship: true, rooms: userId === ADMIN_ID },
    isAppAdmin: userId === ADMIN_ID,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {} as PartnerActor["capabilities"],
  };
}

/** Reads a real roster CSV, or a synthetic stand-in when the file is absent. */
async function rosterCsv(filename: string): Promise<{ csv: string; real: boolean }> {
  try {
    return { csv: await readFile(join(SHEET_CONNECT_DIR, filename), "utf8"), real: true };
  } catch {
    const stem = filename.replace(/^roster-|\.csv$/g, "");
    return {
      csv: `display_name\nTest ${stem} One\nTest ${stem} Two\n`,
      real: false,
    };
  }
}

function nameRowCount(csv: string): number {
  return csv
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim().length > 0).length;
}

beforeAll(async () => {
  db = new PGlite();
  // The partner migrations build on the legacy Prime Time tables, exactly as
  // `scripts/check-partner-migrations.mjs` rehearses them.
  await db.exec(`
    CREATE TABLE clusters (
      id INTEGER PRIMARY KEY,
      region TEXT NOT NULL,
      name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE locations (
      id INTEGER PRIMARY KEY,
      cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL,
      chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery',
      address TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      traffic INTEGER NOT NULL DEFAULT 2
    );
    CREATE TABLE signups (
      id INTEGER PRIMARY KEY,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id),
      member_name TEXT NOT NULL,
      grp TEXT NOT NULL,
      owner_token TEXT NOT NULL,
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
      ('${ADMIN_ID}', 'Section Two Admin', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${MEMBER_ID}', 'Section Two Member', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

    INSERT INTO partner_global_role_appointments
      (id, user_id, role, started_at, appointed_by_user_id, created_at)
    VALUES ('gra_test', '${ADMIN_ID}', 'app_admin', CURRENT_TIMESTAMP,
            '${ADMIN_ID}', CURRENT_TIMESTAMP);

    INSERT INTO partner_webauthn_credentials
      (id, user_id, credential_id, public_key, public_key_algorithm, sign_count,
       discoverable, backup_eligible, backup_state, created_at)
    VALUES ('pwc_test', '${ADMIN_ID}', 'cred-admin', 'key-admin', -7, 0,
            TRUE, FALSE, FALSE, CURRENT_TIMESTAMP);

    INSERT INTO worship_departments
      (id, name, slug, sort_order, created_by_user_id)
    VALUES ('${WORSHIP_DEPARTMENT}', 'Worship', 'worship', 0, '${ADMIN_ID}');

    INSERT INTO worship_duty_roles
      (id, department_id, name, stable_key, sheet_column_key, sheet_header,
       positions_per_service, is_presider, sort_order, created_by_user_id)
    VALUES
      ('${PRESIDER_ROLE}', '${WORSHIP_DEPARTMENT}', 'Presider',
       'presider_test', 'wrol_presider_test', 'Presider', 1, TRUE, 1, '${ADMIN_ID}'),
      ('${SERMON_ROLE}', '${WORSHIP_DEPARTMENT}', 'Sermon',
       'sermon_test', 'wrol_sermon_test', 'Sermon', 1, FALSE, 1, '${ADMIN_ID}');

    INSERT INTO worship_services
      (id, service_date, service_slot, name, local_start_time, timezone, state,
       source, created_by_user_id, published_at, published_by_user_id)
    VALUES ('${SERVICE_ID}', DATE '2026-08-08', 'saturday_morning', 'Sabbath Day',
            TIME '09:00', 'America/Los_Angeles', 'published', 'sheet',
            '${ADMIN_ID}', CURRENT_TIMESTAMP, '${ADMIN_ID}');
  `);

  setPartnerDbForTests(adapter(db));
}, 120_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

describe("Section 2 — roster import", () => {
  it("accepts every department roster file the Sheet generator produced", async () => {
    for (const filename of DEPARTMENT_FILES) {
      const { csv } = await rosterCsv(filename);
      const rows = nameRowCount(csv);
      if (rows === 0) {
        // Media has no members yet. The importer refuses a header-only file,
        // which is why that department is imported as zero rows, not as an
        // empty import.
        expect(previewWorshipRosterCsv(csv).valid).toBe(false);
        continue;
      }
      const preview = previewWorshipRosterCsv(csv);
      expect(preview.errors, `${filename} produced parse errors`).toEqual([]);
      expect(preview.valid, `${filename} was rejected`).toBe(true);
      expect(preview.rows).toHaveLength(rows);
      // The Sheet exports names only; titles and fixed order stay unset.
      expect(preview.rows.every((row) => row.memberTitle === null)).toBe(true);
      expect(preview.rows.every((row) => row.fixedOrder === null)).toBe(true);
    }
  });

  it("commits the import, writes one audit event, and bumps the roster revision", async () => {
    const { csv } = await rosterCsv("roster-worship.csv");
    const expected = nameRowCount(csv);

    const dryRun = await importWorshipRosterCsv(actorFor(ADMIN_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      csv,
    });
    expect(dryRun.committed).toBe(false);
    const stillEmpty = await db.query<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count FROM worship_roster_entries`,
    );
    expect(stillEmpty.rows[0]?.count).toBe(0);

    const committed = await importWorshipRosterCsv(actorFor(ADMIN_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      csv,
      commit: true,
    });
    expect(committed.committed).toBe(true);
    expect("insertedCount" in committed && committed.insertedCount).toBe(expected);

    const roster = await listWorshipRoster(actorFor(ADMIN_ID), WORSHIP_DEPARTMENT);
    expect(roster).toHaveLength(expected);
    expect(roster.every((entry) => entry.active)).toBe(true);
    expect(roster.every((entry) => entry.userId === null)).toBe(true);

    const audits = await db.query<{ count: number }>(
      `SELECT COUNT(*)::INTEGER AS count FROM worship_audit_events
        WHERE action = 'roster_csv_imported' AND department_id = $1`,
      [WORSHIP_DEPARTMENT],
    );
    expect(audits.rows[0]?.count).toBe(1);

    // The database trigger invalidates any coordinator roster confirmation.
    const department = await db.query<{ roster_revision: number }>(
      `SELECT roster_revision FROM worship_departments WHERE id = $1`,
      [WORSHIP_DEPARTMENT],
    );
    expect(Number(department.rows[0]?.roster_revision)).toBe(1 + expected);
  });

  it("refuses to import the same roster twice", async () => {
    const { csv } = await rosterCsv("roster-worship.csv");
    await expect(
      importWorshipRosterCsv(actorFor(ADMIN_ID), {
        departmentId: WORSHIP_DEPARTMENT,
        csv,
        commit: true,
      }),
    ).rejects.toMatchObject({ code: "roster_conflict" });
  });
});

describe("Section 2 — member linkage and the change-request round trip", () => {
  let rosterEntryId = "";
  let spareEntryId = "";
  let assignmentId = "";

  it("links a signed-in account to an imported roster entry", async () => {
    const roster = await listWorshipRoster(actorFor(ADMIN_ID), WORSHIP_DEPARTMENT);
    rosterEntryId = roster[0]!.id;
    spareEntryId = roster[1]!.id;

    const { invitation } = await createWorshipInvitation(actorFor(ADMIN_ID), {
      departmentId: WORSHIP_DEPARTMENT,
      role: "member",
      rosterEntryId,
    });
    const token = invitation.path.split("#").pop()!;

    const result = await acceptWorshipInvitation(token, actorFor(MEMBER_ID), {});
    expect(result.authenticated).toBe(true);

    const linked = await db.query<{ user_id: string | null }>(
      `SELECT user_id FROM worship_roster_entries WHERE id = $1`,
      [rosterEntryId],
    );
    expect(linked.rows[0]?.user_id).toBe(MEMBER_ID);

    const membership = await db.query<{ roster_entry_id: string; membership_role: string }>(
      `SELECT roster_entry_id, membership_role
         FROM worship_department_memberships
        WHERE user_id = $1 AND ended_at IS NULL`,
      [MEMBER_ID],
    );
    expect(membership.rows[0]?.roster_entry_id).toBe(rosterEntryId);
    expect(membership.rows[0]?.membership_role).toBe("member");
  });

  it("shows the linked member their own published duty", async () => {
    const batch = "wpub_6666666666666666666666666666ffff";
    assignmentId = "wasg_7777777777777777777777777777aaaa";
    await db.query(
      `INSERT INTO worship_publish_batches
         (id, department_id, expected_sheet_revision, requested_by_user_id, state)
       VALUES ($1, $2, 'sha256:section-two-test', $3, 'verified')`,
      [batch, WORSHIP_DEPARTMENT, ADMIN_ID],
    );
    await db.query(
      `INSERT INTO worship_assignments
         (id, service_id, duty_role_id, roster_entry_id, position, state,
          publish_batch_id, created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $4, 1, 'published', $5, $6, $6)`,
      [assignmentId, SERVICE_ID, PRESIDER_ROLE, rosterEntryId, batch, ADMIN_ID],
    );

    const snapshot = await getWorshipSnapshot(MEMBER_ID, {
      fromDate: "2026-08-01",
      throughDate: "2026-08-31",
    });
    const mine = snapshot.services
      .flatMap((service) => service.assignments)
      .filter((assignment) => assignment.isOwnDuty);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.roleName).toBe("Presider");
  });

  it("carries a member change request through to an approved replacement", async () => {
    const seen = await markWorshipAssignmentSeen(
      actorFor(MEMBER_ID),
      assignmentId,
    );
    expect(seen.assignmentVersion).toBe(1);
    const confirmed = await confirmWorshipAssignment(
      actorFor(MEMBER_ID),
      assignmentId,
    );
    expect(confirmed.assignmentVersion).toBe(1);
    const response = await db.query<{
      seen_version: number;
      confirmed_version: number;
      acknowledged_at: string | null;
    }>(
      `SELECT seen_version, confirmed_version, acknowledged_at
         FROM worship_assignments WHERE id = $1`,
      [assignmentId],
    );
    expect(response.rows[0]).toMatchObject({
      seen_version: 1,
      confirmed_version: 1,
    });
    expect(response.rows[0]?.acknowledged_at).not.toBeNull();

    const request = await submitWorshipChangeRequest(
      actorFor(MEMBER_ID),
      assignmentId,
      { reason: "Travelling that Sabbath." },
    );

    const pending = await listWorshipChangeRequests(
      actorFor(ADMIN_ID),
      WORSHIP_DEPARTMENT,
    );
    expect(
      pending.filter((entry) => entry.state === "pending").map((entry) => entry.id),
    ).toContain(request.id);

    const replacementId = "wasg_8888888888888888888888888888bbbb";
    await db.query(
      `INSERT INTO worship_assignments
         (id, service_id, duty_role_id, roster_entry_id, position, state,
          created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $4, 1, 'draft', $5, $5)`,
      [replacementId, SERVICE_ID, PRESIDER_ROLE, spareEntryId, ADMIN_ID],
    );

    await approveWorshipChangeRequest(actorFor(ADMIN_ID), request.id, {
      replacementAssignmentId: replacementId,
    });

    const resolved = await db.query<{ state: string; replacement_assignment_id: string }>(
      `SELECT state, replacement_assignment_id
         FROM worship_change_requests WHERE id = $1`,
      [request.id],
    );
    expect(resolved.rows[0]?.state).toBe("approved");
    expect(resolved.rows[0]?.replacement_assignment_id).toBe(replacementId);
  });
});
