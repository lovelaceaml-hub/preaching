/**
 * Section 7B integration tests: Administrator reconciliation of the Firebase
 * sync queue, against real migrations on a real Postgres instance (PGlite).
 *
 * Every fixture name here is fictional. Never use a real member name.
 *
 * Connection discipline:
 * The test adapter enforces that while a transaction is active, no secondary
 * connection can be acquired from the root pool.
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { newId } from "@/lib/partner/crypto";
import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "@/lib/partner/db";
import { PARTNER_SESSION_COOKIE } from "@/lib/partner/http";
import { createSession } from "@/lib/partner/service";
import type { PartnerActor } from "@/lib/partner/types";

import {
  getWorshipFirebaseSyncStatus,
  WORSHIP_SYNC_SOURCE,
} from "./firebase-sync";
import {
  getWorshipFirebaseReconciliation,
  matchWorshipFirebaseNamesToRoster,
  matchWorshipFirebaseNamesToRosterAsSystem,
  resolveWorshipFirebaseMapping,
  revokeWorshipFirebaseMapping,
} from "./reconciliation";
import { runLvZionMaintenance } from "./retention-worker";
import { archiveWorshipDepartment } from "./service";

// ---------------------------------------------------------------------------
// Fictional fixtures
// ---------------------------------------------------------------------------

const ADMIN_ID = "usr_reconcile_admin_fixture";
const MEMBER_ID = "usr_reconcile_member_fixture";

const DEPT_AUDIO_ID = "dept_reconcile_audio";
const DEPT_HOSP_ID = "dept_reconcile_hospitality";

const ROSTER_AUDIO_1 = "ros_audio_fixture_1";
const ROSTER_AUDIO_2 = "ros_audio_fixture_2";
const ROSTER_HOSP_1 = "ros_hosp_fixture_1";
const ROSTER_HOSP_2 = "ros_hosp_fixture_2";

const LABEL_ALPHA = "Fictional Alpha";
const LABEL_BETA = "Fictional Beta";

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

let db: PGlite;
let inTransaction = false;

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

function adapter(target: PGlite | { query: PGlite["query"] }): PartnerSql {
  const isRoot = target instanceof PGlite;
  const sql: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(
      query: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      if (isRoot && inTransaction) throw new Error("nested pool acquisition");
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
      if (isRoot && inTransaction) throw new Error("nested pool acquisition");
      const result = await target.query(pgQuery(query), params);
      return { changes: result.affectedRows ?? 0 };
    },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
      if (!isRoot) return work(sql);
      if (inTransaction) throw new Error("nested pool acquisition");
      inTransaction = true;
      try {
        return (await target.transaction(async (tx) =>
          work(adapter(tx as unknown as { query: PGlite["query"] })),
        )) as T;
      } finally {
        inTransaction = false;
      }
    },
  };
  return sql;
}

function actorFor(userId: string): PartnerActor {
  return { user: { id: userId } } as unknown as PartnerActor;
}

const admin = () => actorFor(ADMIN_ID);
const member = () => actorFor(MEMBER_ID);

async function seedProfilesAndDepartments(): Promise<void> {
  await db.exec(`
    INSERT INTO partner_profiles (id, display_name, created_at, updated_at)
    VALUES ('${ADMIN_ID}', 'Administrator Fixture', '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
           ('${MEMBER_ID}', 'Member Fixture', '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO partner_global_role_appointments (id, user_id, role, started_at)
    VALUES ('rol_reconcile_admin', '${ADMIN_ID}', 'app_admin', '2026-09-01T00:00:00.000Z')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO worship_departments (id, name, slug, sort_order, created_by_user_id)
    VALUES ('${DEPT_AUDIO_ID}', 'Audio Visual Department', 'audio-visual', 1, '${ADMIN_ID}'),
           ('${DEPT_HOSP_ID}', 'Hospitality Department', 'hospitality', 2, '${ADMIN_ID}')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO worship_roster_entries (id, department_id, display_name, active, created_by_user_id)
    VALUES ('${ROSTER_AUDIO_1}', '${DEPT_AUDIO_ID}', 'Audio Operator Alpha', TRUE, '${ADMIN_ID}'),
           ('${ROSTER_AUDIO_2}', '${DEPT_AUDIO_ID}', 'Sound Tech Beta', TRUE, '${ADMIN_ID}'),
           ('${ROSTER_HOSP_1}', '${DEPT_HOSP_ID}', 'Greeter Alpha', TRUE, '${ADMIN_ID}'),
           ('${ROSTER_HOSP_2}', '${DEPT_HOSP_ID}', 'Host Beta', TRUE, '${ADMIN_ID}')
    ON CONFLICT (id) DO NOTHING;
  `);
}

async function seedQueueRow(
  memberLabel: string,
  options: {
    source?: string;
    occurrenceCount?: number;
    firstSourceSequence?: number;
    lastSourceSequence?: number;
    firstSeenAtMs?: number;
    lastSeenAtMs?: number;
  } = {},
): Promise<string> {
  const id = newId("wfu");
  const source = options.source ?? WORSHIP_SYNC_SOURCE;
  const occurrenceCount = options.occurrenceCount ?? 1;
  const firstSourceSequence = options.firstSourceSequence ?? 10;
  const lastSourceSequence = options.lastSourceSequence ?? 12;
  const firstSeenAtMs = options.firstSeenAtMs ?? 1788172800000;
  const lastSeenAtMs = options.lastSeenAtMs ?? 1788172805000;

  await db.query(
    `INSERT INTO worship_firebase_sync_unresolved_names
       (id, source, member_label, first_source_sequence, last_source_sequence,
        occurrence_count, first_seen_at_ms, last_seen_at_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      source,
      memberLabel,
      firstSourceSequence,
      lastSourceSequence,
      occurrenceCount,
      firstSeenAtMs,
      lastSeenAtMs,
    ],
  );
  return id;
}

beforeAll(async () => {
  db = new PGlite();
  const legacyPath = join(process.cwd(), "migrations", "legacy");
  for (const filename of (await readdir(legacyPath))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort()) {
    await db.exec(await readFile(join(legacyPath, filename), "utf8"));
  }
  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END
    $$;
  `);
  const partnerPath = join(process.cwd(), "migrations", "partner");
  for (const filename of (await readdir(partnerPath))
    .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
    .sort()) {
    await db.exec(await readFile(join(partnerPath, filename), "utf8"));
  }
  await seedProfilesAndDepartments();
  setPartnerDbForTests(adapter(db));
}, 300_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

beforeEach(async () => {
  inTransaction = false;
  await db.exec(`
    TRUNCATE worship_firebase_sync_assignments, worship_firebase_sync_services,
             worship_firebase_sync_snapshot_parts, worship_firebase_sync_unresolved_names,
             worship_firebase_sync_member_mappings, worship_firebase_sync_runs,
             worship_firebase_sync_state;
    TRUNCATE worship_authority_transitions, worship_authority_state;
    INSERT INTO worship_authority_state (scope, authoritative_source)
    VALUES ('lv_zion_worship', 'firebase');
  `);
});

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe("worship firebase reconciliation", () => {
  it("1. returns open names with counts and seen times, and departments with only their own roster entries", async () => {
    await seedQueueRow(LABEL_ALPHA, {
      occurrenceCount: 3,
      firstSourceSequence: 10,
      lastSourceSequence: 15,
      firstSeenAtMs: 1788172800000,
      lastSeenAtMs: 1788172810000,
    });
    await seedQueueRow(LABEL_BETA, {
      occurrenceCount: 1,
      firstSourceSequence: 16,
      lastSourceSequence: 16,
      firstSeenAtMs: 1788172812000,
      lastSeenAtMs: 1788172812000,
    });

    const reconciliation = await getWorshipFirebaseReconciliation(admin());

    expect(reconciliation.source).toBe(WORSHIP_SYNC_SOURCE);
    expect(reconciliation.openUnresolvedCount).toBe(2);
    expect(reconciliation.unresolved).toHaveLength(2);

    // Ordered last_seen_at_ms DESC, member_label ASC
    expect(reconciliation.unresolved[0]?.memberLabel).toBe(LABEL_BETA);
    expect(reconciliation.unresolved[0]?.occurrenceCount).toBe(1);
    expect(reconciliation.unresolved[0]?.firstSourceSequence).toBe(16);
    expect(reconciliation.unresolved[0]?.lastSourceSequence).toBe(16);
    expect(reconciliation.unresolved[0]?.firstSeenAtMs).toBe(1788172812000);
    expect(reconciliation.unresolved[0]?.lastSeenAtMs).toBe(1788172812000);

    expect(reconciliation.unresolved[1]?.memberLabel).toBe(LABEL_ALPHA);
    expect(reconciliation.unresolved[1]?.occurrenceCount).toBe(3);

    expect(reconciliation.departments).toHaveLength(2);

    const audioDept = reconciliation.departments.find((d) => d.id === DEPT_AUDIO_ID);
    expect(audioDept).toBeDefined();
    expect(audioDept?.rosterEntries).toHaveLength(2);
    expect(audioDept?.rosterEntries.map((r) => r.id)).toEqual([ROSTER_AUDIO_1, ROSTER_AUDIO_2]);

    const hospDept = reconciliation.departments.find((d) => d.id === DEPT_HOSP_ID);
    expect(hospDept).toBeDefined();
    expect(hospDept?.rosterEntries).toHaveLength(2);
    expect(hospDept?.rosterEntries.map((r) => r.id)).toEqual([ROSTER_HOSP_1, ROSTER_HOSP_2]);

    expect(reconciliation.mappings).toEqual([]);
  });

  it("2. creates exactly one mapping, marks queue row resolved with mapping id, and writes one audit row", async () => {
    await seedQueueRow(LABEL_ALPHA);

    const result = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
      reason: "Initial mapping test",
    });

    expect(result.created).toBe(true);
    expect(result.openUnresolvedCount).toBe(0);
    expect(result.mapping.id).toMatch(/^wfm_[0-9a-f]{32}$/);
    expect(result.mapping.memberLabel).toBe(LABEL_ALPHA);
    expect(result.mapping.departmentId).toBe(DEPT_AUDIO_ID);
    expect(result.mapping.departmentName).toBe("Audio Visual Department");
    expect(result.mapping.rosterEntryId).toBe(ROSTER_AUDIO_1);
    expect(result.mapping.rosterDisplayName).toBe("Audio Operator Alpha");
    expect(result.mapping.createdAt).toBeDefined();

    const mappingRows = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM worship_firebase_sync_member_mappings WHERE id = $1`,
      [result.mapping.id],
    );
    expect(mappingRows.rows[0]?.count).toBe(1);

    const queueRows = await db.query<{ resolved_at: string | null; resolved_mapping_id: string | null }>(
      `SELECT resolved_at, resolved_mapping_id FROM worship_firebase_sync_unresolved_names
        WHERE member_label = $1`,
      [LABEL_ALPHA],
    );
    expect(queueRows.rows[0]?.resolved_at).toBeTruthy();
    expect(queueRows.rows[0]?.resolved_mapping_id).toBe(result.mapping.id);

    const auditRows = await db.query<{
      actor_user_id: string;
      department_id: string;
      action: string;
      resource_type: string;
      resource_id: string;
      before_json: unknown;
      after_json: { source: string; memberLabel: string; departmentId: string; rosterEntryId: string };
      reason: string;
    }>(
      `SELECT * FROM worship_audit_events WHERE resource_id = $1`,
      [result.mapping.id],
    );
    expect(auditRows.rows).toHaveLength(1);
    const audit = auditRows.rows[0]!;
    expect(audit.actor_user_id).toBe(ADMIN_ID);
    expect(audit.department_id).toBe(DEPT_AUDIO_ID);
    expect(audit.action).toBe("worship_firebase_mapping_resolved");
    expect(audit.resource_type).toBe("worship_firebase_sync_member_mapping");
    expect(audit.resource_id).toBe(result.mapping.id);
    expect(audit.before_json).toBeNull();
    expect(audit.after_json).toEqual({
      source: WORSHIP_SYNC_SOURCE,
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
    });
    expect(audit.reason).toBe("Initial mapping test");
  });

  it("3. returns created: false and leaves mapping and audit count unchanged on repeat resolve", async () => {
    await seedQueueRow(LABEL_ALPHA);

    const first = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
    });
    expect(first.created).toBe(true);

    const second = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
    });
    expect(second.created).toBe(false);
    expect(second.mapping.id).toBe(first.mapping.id);

    const mappingCount = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM worship_firebase_sync_member_mappings WHERE source = $1`,
      [WORSHIP_SYNC_SOURCE],
    );
    expect(mappingCount.rows[0]?.count).toBe(1);

    const auditCount = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM worship_audit_events WHERE resource_id = $1`,
      [first.mapping.id],
    );
    expect(auditCount.rows[0]?.count).toBe(1);
  });

  it("4. refuses cross-department resolve at service layer and rejects cross-department direct INSERT", async () => {
    await seedQueueRow(LABEL_ALPHA);

    // ROSTER_HOSP_1 belongs to DEPT_HOSP_ID, but DEPT_AUDIO_ID is requested.
    await expect(
      resolveWorshipFirebaseMapping(admin(), {
        memberLabel: LABEL_ALPHA,
        departmentId: DEPT_AUDIO_ID,
        rosterEntryId: ROSTER_HOSP_1,
      }),
    ).rejects.toMatchObject({
      code: "roster_entry_not_in_department",
      status: 409,
    });

    // Database composite foreign key constraint rejects direct INSERT as well.
    await expect(
      db.query(
        `INSERT INTO worship_firebase_sync_member_mappings
           (id, source, department_id, member_label, roster_entry_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [newId("wfm"), WORSHIP_SYNC_SOURCE, DEPT_AUDIO_ID, LABEL_ALPHA, ROSTER_HOSP_1],
      ),
    ).rejects.toThrow();
  });

  it("5. refuses resolve with unresolved_name_not_open when no open queue row exists", async () => {
    // Label not present in queue at all.
    await expect(
      resolveWorshipFirebaseMapping(admin(), {
        memberLabel: "Unseen Label",
        departmentId: DEPT_AUDIO_ID,
        rosterEntryId: ROSTER_AUDIO_1,
      }),
    ).rejects.toMatchObject({
      code: "unresolved_name_not_open",
      status: 409,
    });

    // Queue row already resolved with no live mapping matching request.
    await seedQueueRow(LABEL_BETA);
    const resolved = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_BETA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
    });
    // Revoke mapping directly in database so the queue row remains resolved.
    await db.query(
      `UPDATE worship_firebase_sync_member_mappings
          SET revoked_at = CURRENT_TIMESTAMP
        WHERE id = $1`,
      [resolved.mapping.id],
    );

    await expect(
      resolveWorshipFirebaseMapping(admin(), {
        memberLabel: LABEL_BETA,
        departmentId: DEPT_AUDIO_ID,
        rosterEntryId: ROSTER_AUDIO_1,
      }),
    ).rejects.toMatchObject({
      code: "unresolved_name_not_open",
      status: 409,
    });
  });

  it("6. refuses a second resolve of the same label to a different roster entry with mapping_exists", async () => {
    await seedQueueRow(LABEL_ALPHA);

    await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
    });

    await expect(
      resolveWorshipFirebaseMapping(admin(), {
        memberLabel: LABEL_ALPHA,
        departmentId: DEPT_AUDIO_ID,
        rosterEntryId: ROSTER_AUDIO_2,
      }),
    ).rejects.toMatchObject({
      code: "mapping_exists",
      status: 409,
    });
  });

  it("7. revoke sets revoked_at, reopens queue row, writes audit row, and allows fresh resolve", async () => {
    await seedQueueRow(LABEL_ALPHA);

    const first = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
      reason: "Initial assignment",
    });

    const revokeResult = await revokeWorshipFirebaseMapping(admin(), {
      mappingId: first.mapping.id,
      reason: "Roster member transfer",
    });

    expect(revokeResult.mappingId).toBe(first.mapping.id);
    expect(revokeResult.openUnresolvedCount).toBe(1);

    const mappingRow = await db.query<{ revoked_at: string | null }>(
      `SELECT revoked_at FROM worship_firebase_sync_member_mappings WHERE id = $1`,
      [first.mapping.id],
    );
    expect(mappingRow.rows[0]?.revoked_at).toBeTruthy();

    const queueRow = await db.query<{ resolved_at: string | null; resolved_mapping_id: string | null }>(
      `SELECT resolved_at, resolved_mapping_id FROM worship_firebase_sync_unresolved_names
        WHERE member_label = $1`,
      [LABEL_ALPHA],
    );
    expect(queueRow.rows[0]?.resolved_at).toBeNull();
    expect(queueRow.rows[0]?.resolved_mapping_id).toBeNull();

    const revokeAuditRows = await db.query<{
      action: string;
      before_json: { memberLabel: string };
      after_json: unknown;
      reason: string;
    }>(
      `SELECT * FROM worship_audit_events
        WHERE resource_id = $1 AND action = 'worship_firebase_mapping_revoked'`,
      [first.mapping.id],
    );
    expect(revokeAuditRows.rows).toHaveLength(1);
    expect(revokeAuditRows.rows[0]?.before_json.memberLabel).toBe(LABEL_ALPHA);
    expect(revokeAuditRows.rows[0]?.after_json).toBeNull();
    expect(revokeAuditRows.rows[0]?.reason).toBe("Roster member transfer");

    // Fresh resolve succeeds and produces a second row.
    const fresh = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_2,
      reason: "Reassigned to audio 2",
    });

    expect(fresh.created).toBe(true);
    expect(fresh.mapping.id).not.toBe(first.mapping.id);

    const totalMappings = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM worship_firebase_sync_member_mappings
        WHERE member_label = $1`,
      [LABEL_ALPHA],
    );
    expect(totalMappings.rows[0]?.count).toBe(2);
  });

  it("8. refuses revoke without a valid reason with invalid_request 400", async () => {
    await seedQueueRow(LABEL_ALPHA);
    const resolved = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
    });

    await expect(
      revokeWorshipFirebaseMapping(admin(), {
        mappingId: resolved.mapping.id,
        reason: "",
      }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
    });

    await expect(
      revokeWorshipFirebaseMapping(admin(), {
        mappingId: resolved.mapping.id,
        reason: "   ",
      }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
    });

    await expect(
      revokeWorshipFirebaseMapping(admin(), {
        mappingId: resolved.mapping.id,
      } as unknown as { mappingId: string; reason: string }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
    });
  });

  it("9. openUnresolvedCount falls to 0 when all names are resolved, and sync status agrees", async () => {
    await seedQueueRow(LABEL_ALPHA);
    await seedQueueRow(LABEL_BETA);

    const initialStatus = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, adapter(db));
    expect(initialStatus.openUnresolvedCount).toBe(2);

    const res1 = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
    });
    expect(res1.openUnresolvedCount).toBe(1);

    const res2 = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_BETA,
      departmentId: DEPT_HOSP_ID,
      rosterEntryId: ROSTER_HOSP_1,
    });
    expect(res2.openUnresolvedCount).toBe(0);

    const finalStatus = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, adapter(db));
    expect(finalStatus.openUnresolvedCount).toBe(0);
  });

  it("10. requireWorshipAdmin refuses an ordinary member actor with forbidden 403 on all three functions", async () => {
    await seedQueueRow(LABEL_ALPHA);

    await expect(
      getWorshipFirebaseReconciliation(member()),
    ).rejects.toMatchObject({
      code: "forbidden",
      status: 403,
    });

    await expect(
      resolveWorshipFirebaseMapping(member(), {
        memberLabel: LABEL_ALPHA,
        departmentId: DEPT_AUDIO_ID,
        rosterEntryId: ROSTER_AUDIO_1,
      }),
    ).rejects.toMatchObject({
      code: "forbidden",
      status: 403,
    });

    await expect(
      revokeWorshipFirebaseMapping(member(), {
        mappingId: "wfm_dummy_id_placeholder",
        reason: "Valid reason text",
      }),
    ).rejects.toMatchObject({
      code: "forbidden",
      status: 403,
    });
  });

  it("11. route returns 401 and private, no-store Cache-Control on unauthenticated GET and POST", async () => {
    const route = await import(
      "@/app/api/worship/administration/firebase-mappings/route"
    );

    const getRes = await route.GET(
      new NextRequest("https://lvzion.vercel.app/api/worship/administration/firebase-mappings"),
    );
    expect(getRes.status).toBe(401);
    expect(getRes.headers.get("Cache-Control")).toBe("private, no-store");

    const postRes = await route.POST(
      new NextRequest("https://lvzion.vercel.app/api/worship/administration/firebase-mappings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "resolve" }),
      }),
    );
    expect(postRes.status).toBe(401);
    expect(postRes.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("12. contains no signature, token, passcode hash, or secret in returned objects and audit rows", async () => {
    await seedQueueRow(LABEL_ALPHA);
    const resolved = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
      reason: "Audit privacy check",
    });
    await revokeWorshipFirebaseMapping(admin(), {
      mappingId: resolved.mapping.id,
      reason: "Revoke privacy check",
    });

    const reconciliation = await getWorshipFirebaseReconciliation(admin());
    const auditRows = await db.query(
      `SELECT * FROM worship_audit_events
        WHERE resource_type = 'worship_firebase_sync_member_mapping'`,
    );

    const serializedReconciliation = JSON.stringify(reconciliation);
    const serializedAudit = JSON.stringify(auditRows.rows);

    const sensitiveTerms = [
      '"signature"',
      '"token"',
      '"passcode"',
      '"passcode_hash"',
      '"secret"',
    ];

    for (const term of sensitiveTerms) {
      expect(serializedReconciliation).not.toContain(term);
      expect(serializedAudit).not.toContain(term);
    }
  });

  it("13. proves the resolve path writes inside one transaction client without nested pool acquisition", async () => {
    await seedQueueRow(LABEL_ALPHA);

    // If resolveWorshipFirebaseMapping or any helper tried to acquire the root pool
    // while the transaction is active, our adapter throws "nested pool acquisition".
    const result = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
      reason: "Transaction guard test",
    });

    expect(result.created).toBe(true);
  });

  it("14. refuses a resolve naming an archived department even though its roster entry stays active", async () => {
    // archiveWorshipDepartment validates its department id against the app's
    // internal prefix+hex id shape, so these fixtures cannot use the plain
    // readable ids the rest of this suite uses.
    const archivedDeptId = newId("dept");
    const archivedRosterId = newId("ros");

    await db.exec(`
      INSERT INTO worship_departments (id, name, slug, sort_order, created_by_user_id)
      VALUES ('${archivedDeptId}', 'Retired Ushering Department', 'retired-ushering', 3, '${ADMIN_ID}');

      INSERT INTO worship_roster_entries (id, department_id, display_name, active, created_by_user_id)
      VALUES ('${archivedRosterId}', '${archivedDeptId}', 'Usher Alpha', TRUE, '${ADMIN_ID}');
    `);

    // archiveWorshipDepartment sets only the department's own archived_at: it
    // does not cascade to worship_roster_entries, so the roster row is still
    // active with no archived_at of its own after this call.
    await archiveWorshipDepartment(admin(), archivedDeptId);

    await seedQueueRow(LABEL_ALPHA);

    await expect(
      resolveWorshipFirebaseMapping(admin(), {
        memberLabel: LABEL_ALPHA,
        departmentId: archivedDeptId,
        rosterEntryId: archivedRosterId,
      }),
    ).rejects.toMatchObject({
      code: "roster_entry_not_in_department",
      status: 409,
    });

    const rosterRow = await db.query<{ active: boolean; archived_at: string | null }>(
      `SELECT active, archived_at FROM worship_roster_entries WHERE id = $1`,
      [archivedRosterId],
    );
    expect(rosterRow.rows[0]?.active).toBe(true);
    expect(rosterRow.rows[0]?.archived_at).toBeNull();
  });

  it("15. refuses GET and POST through the route with 403 and private, no-store for a signed-in member who is not an Administrator", async () => {
    // A worship department membership, not an app_admin appointment, is what
    // gives MEMBER_ID a real route-reachable session: it earns worship module
    // access through requireWorshipModule so the request gets past the route
    // boundary, then requireWorshipAdmin refuses it for lacking admin rights.
    const membershipId = newId("wdm");
    await db.exec(`
      INSERT INTO worship_department_memberships (id, department_id, user_id, membership_role)
      VALUES ('${membershipId}', '${DEPT_AUDIO_ID}', '${MEMBER_ID}', 'member');
    `);

    const session = await createSession(adapter(db), MEMBER_ID);
    const cookieHeader = `${PARTNER_SESSION_COOKIE}=${session.token}`;

    const route = await import(
      "@/app/api/worship/administration/firebase-mappings/route"
    );

    const getRes = await route.GET(
      new NextRequest(
        "https://lvzion.vercel.app/api/worship/administration/firebase-mappings",
        { headers: { cookie: cookieHeader } },
      ),
    );
    expect(getRes.status).toBe(403);
    expect(getRes.headers.get("Cache-Control")).toBe("private, no-store");
    const getBody = await getRes.json();
    expect(getBody.error.code).toBe("forbidden");

    // A well-formed body is required here: an admin check only runs after the
    // route's own field validation, so a sparse body would surface a 400
    // instead of the 403 this test is proving.
    const postRes = await route.POST(
      new NextRequest(
        "https://lvzion.vercel.app/api/worship/administration/firebase-mappings",
        {
          method: "POST",
          headers: { "content-type": "application/json", cookie: cookieHeader },
          body: JSON.stringify({
            action: "resolve",
            memberLabel: "Fictional Non Admin Check",
            departmentId: DEPT_AUDIO_ID,
            rosterEntryId: ROSTER_AUDIO_1,
          }),
        },
      ),
    );
    expect(postRes.status).toBe(403);
    expect(postRes.headers.get("Cache-Control")).toBe("private, no-store");
    const postBody = await postRes.json();
    expect(postBody.error.code).toBe("forbidden");
  });

  it("16. matches a queued label to an active roster entry, creating one mapping, one audit row, and marking the queue row resolved", async () => {
    await seedQueueRow("Audio Operator Alpha");

    const result = await matchWorshipFirebaseNamesToRoster(admin());

    expect(result.matched).toBe(1);
    expect(result.alreadyMapped).toBe(0);
    expect(result.unmatched).toBe(0);
    expect(result.unmatchedLabels).toEqual([]);
    expect(result.openUnresolvedCount).toBe(0);

    const mappingRows = await db.query<{
      id: string;
      department_id: string;
      roster_entry_id: string;
    }>(
      `SELECT id, department_id, roster_entry_id FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE, "Audio Operator Alpha"],
    );
    expect(mappingRows.rows).toHaveLength(1);
    const mapping = mappingRows.rows[0]!;
    expect(mapping.department_id).toBe(DEPT_AUDIO_ID);
    expect(mapping.roster_entry_id).toBe(ROSTER_AUDIO_1);

    const queueRow = await db.query<{
      resolved_at: string | null;
      resolved_mapping_id: string | null;
    }>(
      `SELECT resolved_at, resolved_mapping_id FROM worship_firebase_sync_unresolved_names
        WHERE member_label = $1`,
      ["Audio Operator Alpha"],
    );
    expect(queueRow.rows[0]?.resolved_at).toBeTruthy();
    expect(queueRow.rows[0]?.resolved_mapping_id).toBe(mapping.id);

    const auditRows = await db.query<{
      actor_user_id: string;
      department_id: string;
      action: string;
      resource_type: string;
      reason: string;
    }>(`SELECT * FROM worship_audit_events WHERE resource_id = $1`, [mapping.id]);
    expect(auditRows.rows).toHaveLength(1);
    expect(auditRows.rows[0]?.actor_user_id).toBe(ADMIN_ID);
    expect(auditRows.rows[0]?.department_id).toBe(DEPT_AUDIO_ID);
    expect(auditRows.rows[0]?.action).toBe("worship_firebase_mapping_resolved");
    expect(auditRows.rows[0]?.resource_type).toBe("worship_firebase_sync_member_mapping");
    expect(auditRows.rows[0]?.reason).toMatch(/matched automatically/i);
  });

  it("17. matches deterministically when the same name is on two departments' rosters, and proves it by running the batch twice against the same fixtures", async () => {
    const dupAudioId = newId("ros");
    const dupHospId = newId("ros");
    await db.exec(`
      INSERT INTO worship_roster_entries (id, department_id, display_name, active, created_by_user_id)
      VALUES ('${dupAudioId}', '${DEPT_AUDIO_ID}', 'Fictional Duplicate Name', TRUE, '${ADMIN_ID}'),
             ('${dupHospId}', '${DEPT_HOSP_ID}', 'Fictional Duplicate Name', TRUE, '${ADMIN_ID}');
    `);

    await seedQueueRow("Fictional Duplicate Name");
    const first = await matchWorshipFirebaseNamesToRoster(admin());
    expect(first.matched).toBe(1);
    expect(first.unmatched).toBe(0);

    const firstLive = await db.query<{ id: string; department_id: string; roster_entry_id: string }>(
      `SELECT id, department_id, roster_entry_id FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE, "Fictional Duplicate Name"],
    );
    expect(firstLive.rows).toHaveLength(1);
    // DEPT_AUDIO_ID has the lower sort_order, so it wins the tie over DEPT_HOSP_ID.
    expect(firstLive.rows[0]?.department_id).toBe(DEPT_AUDIO_ID);
    expect(firstLive.rows[0]?.roster_entry_id).toBe(dupAudioId);

    // Revoke and reopen the queue row, then rerun the batch against the exact
    // same department and roster fixtures.
    await revokeWorshipFirebaseMapping(admin(), {
      mappingId: firstLive.rows[0]!.id,
      reason: "Rerun determinism check",
    });

    const second = await matchWorshipFirebaseNamesToRoster(admin());
    expect(second.matched).toBe(1);

    const secondLive = await db.query<{ department_id: string; roster_entry_id: string }>(
      `SELECT department_id, roster_entry_id FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE, "Fictional Duplicate Name"],
    );
    expect(secondLive.rows).toHaveLength(1);
    expect(secondLive.rows[0]?.department_id).toBe(DEPT_AUDIO_ID);
    expect(secondLive.rows[0]?.roster_entry_id).toBe(dupAudioId);
  });

  it("18. matches case-insensitively and ignores surrounding whitespace", async () => {
    await seedQueueRow("  AUDIO OPERATOR ALPHA  ");

    const result = await matchWorshipFirebaseNamesToRoster(admin());

    expect(result.matched).toBe(1);
    expect(result.unmatched).toBe(0);

    const mappingRows = await db.query<{
      department_id: string;
      roster_entry_id: string;
      member_label: string;
    }>(
      `SELECT department_id, roster_entry_id, member_label FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE],
    );
    expect(mappingRows.rows).toHaveLength(1);
    expect(mappingRows.rows[0]?.department_id).toBe(DEPT_AUDIO_ID);
    expect(mappingRows.rows[0]?.roster_entry_id).toBe(ROSTER_AUDIO_1);
    // The mapping keeps the label exactly as Firebase sent it; only the
    // roster lookup itself folds case and trims.
    expect(mappingRows.rows[0]?.member_label).toBe("  AUDIO OPERATOR ALPHA  ");
  });

  it("19. leaves a label with no roster match open and returns it in unmatchedLabels", async () => {
    await seedQueueRow("Fictional No Match");

    const result = await matchWorshipFirebaseNamesToRoster(admin());

    expect(result.matched).toBe(0);
    expect(result.alreadyMapped).toBe(0);
    expect(result.unmatched).toBe(1);
    expect(result.unmatchedLabels).toEqual(["Fictional No Match"]);
    expect(result.openUnresolvedCount).toBe(1);

    const queueRow = await db.query<{ resolved_at: string | null }>(
      `SELECT resolved_at FROM worship_firebase_sync_unresolved_names WHERE member_label = $1`,
      ["Fictional No Match"],
    );
    expect(queueRow.rows[0]?.resolved_at).toBeNull();
  });

  it("20. skips a label that already has a live mapping, writing no second mapping and no second audit row", async () => {
    await seedQueueRow(LABEL_ALPHA);
    const existing = await resolveWorshipFirebaseMapping(admin(), {
      memberLabel: LABEL_ALPHA,
      departmentId: DEPT_AUDIO_ID,
      rosterEntryId: ROSTER_AUDIO_1,
      reason: "Existing live mapping before an automatic batch",
    });

    // Reopen the queue row directly: this is the edge case the live-mapping
    // check exists to guard, an open queue row for a label that already has
    // a live mapping.
    await db.query(
      `UPDATE worship_firebase_sync_unresolved_names
          SET resolved_at = NULL, resolved_mapping_id = NULL
        WHERE member_label = $1`,
      [LABEL_ALPHA],
    );

    const result = await matchWorshipFirebaseNamesToRoster(admin());

    expect(result.matched).toBe(0);
    expect(result.alreadyMapped).toBe(1);
    expect(result.unmatched).toBe(0);
    expect(result.unmatchedLabels).toEqual([]);

    const mappingCount = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2`,
      [WORSHIP_SYNC_SOURCE, LABEL_ALPHA],
    );
    expect(mappingCount.rows[0]?.count).toBe(1);

    const auditCount = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM worship_audit_events WHERE resource_id = $1`,
      [existing.mapping.id],
    );
    expect(auditCount.rows[0]?.count).toBe(1);
  });

  it("21. does not match an inactive roster entry, an archived roster entry, or an active roster entry in an archived department", async () => {
    const inactiveId = newId("ros");
    const archivedRosterId = newId("ros");
    const archivedDeptId = newId("dept");
    const activeInArchivedDeptId = newId("ros");

    await db.exec(`
      INSERT INTO worship_roster_entries (id, department_id, display_name, active, created_by_user_id)
      VALUES ('${inactiveId}', '${DEPT_AUDIO_ID}', 'Fictional Inactive Entry', FALSE, '${ADMIN_ID}'),
             ('${archivedRosterId}', '${DEPT_AUDIO_ID}', 'Fictional Archived Entry', FALSE, '${ADMIN_ID}');

      UPDATE worship_roster_entries
         SET archived_at = CURRENT_TIMESTAMP, archived_by_user_id = '${ADMIN_ID}'
       WHERE id = '${archivedRosterId}';

      INSERT INTO worship_departments (id, name, slug, sort_order, created_by_user_id)
      VALUES ('${archivedDeptId}', 'Fictional Archived Department', 'fictional-archived-department', 9, '${ADMIN_ID}');

      INSERT INTO worship_roster_entries (id, department_id, display_name, active, created_by_user_id)
      VALUES ('${activeInArchivedDeptId}', '${archivedDeptId}', 'Fictional Entry In Archived Department', TRUE, '${ADMIN_ID}');
    `);
    await archiveWorshipDepartment(admin(), archivedDeptId);

    await seedQueueRow("Fictional Inactive Entry");
    await seedQueueRow("Fictional Archived Entry");
    await seedQueueRow("Fictional Entry In Archived Department");

    const result = await matchWorshipFirebaseNamesToRoster(admin());

    expect(result.matched).toBe(0);
    expect(result.alreadyMapped).toBe(0);
    expect(result.unmatched).toBe(3);
    expect([...result.unmatchedLabels].sort()).toEqual([
      "Fictional Archived Entry",
      "Fictional Entry In Archived Department",
      "Fictional Inactive Entry",
    ]);
  });

  it("22. refuses a non-administrator actor with forbidden 403", async () => {
    await seedQueueRow(LABEL_ALPHA);

    await expect(
      matchWorshipFirebaseNamesToRoster(member()),
    ).rejects.toMatchObject({
      code: "forbidden",
      status: 403,
    });
  });

  it("23. drives openUnresolvedCount to zero when every queued label matches", async () => {
    await seedQueueRow("Audio Operator Alpha");
    await seedQueueRow("Sound Tech Beta");
    await seedQueueRow("Greeter Alpha");
    await seedQueueRow("Host Beta");

    const result = await matchWorshipFirebaseNamesToRoster(admin());

    expect(result.matched).toBe(4);
    expect(result.alreadyMapped).toBe(0);
    expect(result.unmatched).toBe(0);
    expect(result.unmatchedLabels).toEqual([]);
    expect(result.openUnresolvedCount).toBe(0);

    const status = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, adapter(db));
    expect(status.openUnresolvedCount).toBe(0);
  });

  it("24. system variant matches a queued label with no actor, writing an audit row whose actor_user_id is null", async () => {
    await seedQueueRow("Audio Operator Alpha");

    const result = await matchWorshipFirebaseNamesToRosterAsSystem(
      WORSHIP_SYNC_SOURCE,
      adapter(db),
    );

    expect(result.matched).toBe(1);
    expect(result.alreadyMapped).toBe(0);
    expect(result.unmatched).toBe(0);
    expect(result.openUnresolvedCount).toBe(0);

    const mappingRows = await db.query<{ id: string; department_id: string; roster_entry_id: string }>(
      `SELECT id, department_id, roster_entry_id FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE, "Audio Operator Alpha"],
    );
    expect(mappingRows.rows).toHaveLength(1);
    const mapping = mappingRows.rows[0]!;
    expect(mapping.department_id).toBe(DEPT_AUDIO_ID);
    expect(mapping.roster_entry_id).toBe(ROSTER_AUDIO_1);

    const auditRows = await db.query<{
      actor_user_id: string | null;
      action: string;
      reason: string;
    }>(`SELECT * FROM worship_audit_events WHERE resource_id = $1`, [mapping.id]);
    expect(auditRows.rows).toHaveLength(1);
    expect(auditRows.rows[0]?.actor_user_id).toBeNull();
    expect(auditRows.rows[0]?.action).toBe("worship_firebase_mapping_resolved");
    expect(auditRows.rows[0]?.reason).toMatch(/scheduled maintenance job/i);
  });

  it("25. system variant refuses nothing on capability grounds, that is, it works without an actor at all", async () => {
    // No admin(), no member(), no PartnerActor of any kind: the call below
    // only ever names a source string and a db handle, which is the whole
    // point of a variant the cron route can call while authorized only by
    // CRON_SECRET.
    await seedQueueRow("Greeter Alpha");

    const result = await matchWorshipFirebaseNamesToRosterAsSystem(WORSHIP_SYNC_SOURCE);

    expect(result.matched).toBe(1);
    expect(result.unmatched).toBe(0);
    expect(result.openUnresolvedCount).toBe(0);
  });

  it("26. administrator and system variants produce the same mapping for the same fixture, proving the shared helper really is shared", async () => {
    await seedQueueRow("Sound Tech Beta");

    const adminResult = await matchWorshipFirebaseNamesToRoster(admin());
    expect(adminResult.matched).toBe(1);

    const adminMapping = await db.query<{ id: string; department_id: string; roster_entry_id: string }>(
      `SELECT id, department_id, roster_entry_id FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE, "Sound Tech Beta"],
    );
    expect(adminMapping.rows).toHaveLength(1);

    // Revoke and reopen the queue row, then resolve the same label through
    // the system variant instead.
    await revokeWorshipFirebaseMapping(admin(), {
      mappingId: adminMapping.rows[0]!.id,
      reason: "Comparing administrator and system matching for the same fixture",
    });

    const systemResult = await matchWorshipFirebaseNamesToRosterAsSystem(
      WORSHIP_SYNC_SOURCE,
      adapter(db),
    );
    expect(systemResult.matched).toBe(1);

    const systemMapping = await db.query<{ department_id: string; roster_entry_id: string }>(
      `SELECT department_id, roster_entry_id FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE, "Sound Tech Beta"],
    );
    expect(systemMapping.rows).toHaveLength(1);
    expect(systemMapping.rows[0]?.department_id).toBe(adminMapping.rows[0]?.department_id);
    expect(systemMapping.rows[0]?.roster_entry_id).toBe(adminMapping.rows[0]?.roster_entry_id);
  });

  it("27. runLvZionMaintenance() reports the matched count and leaves the rest of its result intact", async () => {
    await seedQueueRow("Host Beta");

    const result = await runLvZionMaintenance();

    expect(result.skipped).toBe(false);
    expect(result.worshipFirebaseNamesMatched).toBe(1);
    expect(result.worshipFirebaseNamesAlreadyMapped).toBe(0);
    expect(result.worshipFirebaseNamesUnmatched).toBe(0);

    // The rest of the maintenance result is untouched by the new step: every
    // other counter still resolves to a plain number and the snapshot and
    // cleanup fields keep their existing shape.
    expect(typeof result.worshipServicesPurged).toBe("number");
    expect(typeof result.worshipUsageRowsPurged).toBe("number");
    expect(typeof result.worshipUsageVisitorRowsPurged).toBe("number");
    expect(typeof result.contactWarningsCreated).toBe("number");
    expect(typeof result.contactJobsClaimed).toBe("number");
    expect(typeof result.contactJobsPrepared).toBe("number");
    expect(typeof result.contactJobsFailed).toBe("number");
    expect(typeof result.contactsErased).toBe("number");
    expect(result.usageSnapshotId === null || typeof result.usageSnapshotId === "number").toBe(true);
    expect(typeof result.cleanup).toBe("object");

    const mappingRows = await db.query<{ department_id: string; roster_entry_id: string }>(
      `SELECT department_id, roster_entry_id FROM worship_firebase_sync_member_mappings
        WHERE source = $1 AND member_label = $2 AND revoked_at IS NULL`,
      [WORSHIP_SYNC_SOURCE, "Host Beta"],
    );
    expect(mappingRows.rows).toHaveLength(1);
    expect(mappingRows.rows[0]?.department_id).toBe(DEPT_HOSP_ID);
    expect(mappingRows.rows[0]?.roster_entry_id).toBe(ROSTER_HOSP_2);
  });
});
