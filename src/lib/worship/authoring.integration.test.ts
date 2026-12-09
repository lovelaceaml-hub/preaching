/**
 * Section 8B: Vercel Worship authoring and the authority transition, against
 * the real ordered migration set on a real Postgres (PGlite).
 *
 * Every fixture here is fictional. The two accounts are invented ids with
 * invented display names, the service labels are invented, and no member name
 * appears anywhere: this module never reads or writes one.
 *
 * Time never passes in this file. The database clock is a variable the tests
 * move by hand, so the parity-evidence freshness window is examined at exactly
 * its boundary and one millisecond past it without a single sleep.
 *
 * The adapter below refuses a root-handle call made while a transaction is
 * open, which is how the `max: 1` pool rule is enforced structurally: a helper
 * that reached for a second connection instead of using its transaction client
 * fails loudly here rather than deadlocking in production.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "@/lib/partner/db";
import type { PartnerActor } from "@/lib/partner/types";

import {
  WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS,
  cancelWorshipAuthoredService,
  createWorshipAuthoredService,
  editWorshipAuthoredService,
  getWorshipAuthoredService,
  getWorshipAuthorityStatus,
  listWorshipAuthoredServices,
  publishWorshipAuthoredService,
  rollbackWorshipAuthoredService,
  rollbackWorshipAuthority,
  transitionWorshipAuthority,
} from "./authoring";
import { resetWorshipSchemaCacheForTests } from "./db";
import { WORSHIP_SYNC_SOURCE } from "./firebase-sync";
import { WORSHIP_AUTHORITY_SCOPE } from "./types";

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

let db: PGlite;
let virtualDbNowMs = 1788172800123;
let inTransaction = false;

const ADMIN_ID = "usr_authoring_admin_fixture";
const OTHER_ADMIN_ID = "usr_authoring_admin_two_fixture";
const MEMBER_ID = "usr_authoring_member_fixture";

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
  // Only `user.id` is read by this module; authorization is re-derived from
  // the database rather than trusted from the actor object.
  return { user: { id: userId } } as unknown as PartnerActor;
}

const admin = () => actorFor(ADMIN_ID);
const otherAdmin = () => actorFor(OTHER_ADMIN_ID);
const member = () => actorFor(MEMBER_ID);

function options() {
  return { db: adapter(db), databaseClockMs: async () => virtualDbNowMs };
}

let keySerial = 0;
function key(prefix = "fixture"): string {
  keySerial += 1;
  return `${prefix}-key-${String(keySerial).padStart(6, "0")}`;
}

const BASE_SERVICE = {
  serviceDate: "2026-09-05",
  serviceSlot: "saturday_morning",
  name: "Morning Worship",
  localStartTime: "09:00",
  durationMinutes: 120,
  choirSong: "Morning Light",
};

async function createFixtureService(
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; version: number }> {
  const result = await createWorshipAuthoredService(
    admin(),
    { ...BASE_SERVICE, expectedRevision: 0, ...overrides },
    key("create"),
    options(),
  );
  return { id: result.body.service.id, version: result.body.service.version };
}

async function authorityRow(): Promise<{
  authoritative_source: string;
  authority_revision: number;
  vercel_write_count: number;
  first_vercel_write_at_ms: string | null;
}> {
  const result = await db.query<{
    authoritative_source: string;
    authority_revision: number;
    vercel_write_count: number;
    first_vercel_write_at_ms: string | null;
  }>(`SELECT authoritative_source, authority_revision, vercel_write_count,
             first_vercel_write_at_ms
        FROM worship_authority_state WHERE scope = $1`, [WORSHIP_AUTHORITY_SCOPE]);
  return result.rows[0];
}

async function transitionRows(): Promise<
  Array<{ outcome: string; succeeded: boolean; from_source: string; to_source: string }>
> {
  const result = await db.query<{
    outcome: string;
    succeeded: boolean;
    from_source: string;
    to_source: string;
  }>(
    `SELECT outcome, succeeded, from_source, to_source
       FROM worship_authority_transitions ORDER BY decided_at_ms, id`,
  );
  return result.rows;
}

/**
 * Sets up the exact evidence a transition is granted on: one adopted snapshot,
 * no staged parts, no unresolved names.
 */
const PARITY_SHA = "e7324a2ac7ded131b4d502dff6841ea4ebd022f753c284c709a2950119a24da3";

async function seedParityEvidence(
  overrides: { sequence?: number; fullSha256?: string; adoptedAtMs?: number } = {},
): Promise<void> {
  await db.query(
    `INSERT INTO worship_firebase_sync_state
       (source, last_adopted_sequence, last_adopted_mode, last_snapshot_id,
        last_full_sha256, last_adopted_at_ms, service_count)
     VALUES ($1, $2, 'snapshot_part', 'snap-fixture', $3, $4, 2)
     ON CONFLICT (source) DO UPDATE
       SET last_adopted_sequence = EXCLUDED.last_adopted_sequence,
           last_adopted_mode = EXCLUDED.last_adopted_mode,
           last_snapshot_id = EXCLUDED.last_snapshot_id,
           last_full_sha256 = EXCLUDED.last_full_sha256,
           last_adopted_at_ms = EXCLUDED.last_adopted_at_ms,
           service_count = EXCLUDED.service_count`,
    [
      WORSHIP_SYNC_SOURCE,
      overrides.sequence ?? 43,
      overrides.fullSha256 ?? PARITY_SHA,
      overrides.adoptedAtMs ?? virtualDbNowMs - 1000,
    ],
  );
}

function currentParity(overrides: Record<string, unknown> = {}) {
  return {
    reason: "Final parity confirmed with the coordinator.",
    expectedAuthorityRevision: 0,
    expectedLastAdoptedSequence: 43,
    expectedFullSha256: PARITY_SHA,
    ...overrides,
  };
}

/** Moves the authority to Vercel through the real transition path. */
async function transitionToVercel(): Promise<void> {
  await seedParityEvidence();
  await transitionWorshipAuthority(admin(), currentParity(), options());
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
  await db.exec(`
    INSERT INTO partner_profiles (id, display_name, created_at, updated_at)
    VALUES ('${ADMIN_ID}', 'Administrator Fixture', '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
           ('${OTHER_ADMIN_ID}', 'Second Administrator Fixture', '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
           ('${MEMBER_ID}', 'Member Fixture', '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO partner_global_role_appointments (id, user_id, role)
    VALUES ('rol_authoring_admin_fixture', '${ADMIN_ID}', 'app_admin'),
           ('rol_authoring_admin_two_fixture', '${OTHER_ADMIN_ID}', 'app_admin')
    ON CONFLICT (id) DO NOTHING;
  `);
  resetWorshipSchemaCacheForTests();
  setPartnerDbForTests(adapter(db));
}, 300_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

beforeEach(async () => {
  virtualDbNowMs = 1788172800123;
  inTransaction = false;
  // TRUNCATE fires no row triggers, so every append-only guard stays armed
  // through the reset.
  // worship_audit_events is deliberately NOT reset: migration 042's backup
  // receipts reference it, so truncating it alone is refused and cascading
  // would reach a table this suite has no business clearing. Every audit
  // assertion here filters by a freshly generated service id instead.
  await db.exec(`
    TRUNCATE worship_service_revisions, worship_authority_transitions,
             worship_authority_state, partner_mutation_requests;
    DELETE FROM worship_assignments;
    DELETE FROM worship_services;
    TRUNCATE worship_firebase_sync_assignments, worship_firebase_sync_services,
             worship_firebase_sync_snapshot_parts, worship_firebase_sync_unresolved_names,
             worship_firebase_sync_state;
    INSERT INTO worship_authority_state (scope, authoritative_source)
    VALUES ('${WORSHIP_AUTHORITY_SCOPE}', 'firebase');
  `);
});

// ---------------------------------------------------------------------------

describe("authored service lifecycle", () => {
  it("reports a validation error for a nonexistent service date before writing", async () => {
    await expect(createWorshipAuthoredService(
      admin(),
      { ...BASE_SERVICE, serviceDate: "2026-02-30", expectedRevision: 0 },
      key(),
      options(),
    )).rejects.toMatchObject({
      code: "invalid_request",
      message: "The service date must be a real date.",
    });
  });

  it("creates a regular service at version 1 with a revision and an audit row", async () => {
    const result = await createWorshipAuthoredService(
      admin(),
      { ...BASE_SERVICE, expectedRevision: 0, reason: "New Sabbath morning service." },
      key(),
      options(),
    );
    expect(result.status).toBe(201);
    expect(result.replay).toBe(false);
    expect(result.body.service).toMatchObject({
      serviceDate: "2026-09-05",
      serviceSlot: "saturday_morning",
      name: "Morning Worship",
      localStartTime: "09:00",
      durationMinutes: 120,
      choirSong: "Morning Light",
      state: "draft",
      source: "generated",
      version: 1,
      bridgeOwned: false,
    });

    const detail = await getWorshipAuthoredService(admin(), result.body.service.id, options());
    expect(detail.history).toHaveLength(1);
    expect(detail.history[0]).toMatchObject({ version: 1, action: "create" });
    expect(detail.history[0]?.fields).toMatchObject({ choirSong: "Morning Light", state: "draft" });
    expect(detail.auditEvents.map((entry) => entry.action)).toEqual(["worship_service_created"]);
  });

  it("creates an extra service on a date that already carries a regular one", async () => {
    await createFixtureService();
    const extra = await createFixtureService({
      serviceSlot: "special",
      name: "Special Prayer Service",
      localStartTime: "19:00",
    });
    expect(extra.version).toBe(1);
    // A second extra service on the same date is allowed; a second regular one
    // in the same slot is not.
    const secondExtra = await createFixtureService({
      serviceSlot: "special",
      name: "Second Special Service",
      localStartTime: "21:00",
    });
    expect(secondExtra.id).not.toBe(extra.id);
    await expect(createFixtureService()).rejects.toThrow();
  });

  it("edits, publishes, and cancels, stepping the version each time", async () => {
    const created = await createFixtureService();

    const edited = await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1, name: "Morning Worship, revised", choirSong: "New Song" },
      key(),
      options(),
    );
    expect(edited.body.service).toMatchObject({
      name: "Morning Worship, revised",
      choirSong: "New Song",
      state: "draft",
      version: 2,
    });

    const published = await publishWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 2 },
      key(),
      options(),
    );
    expect(published.body.service).toMatchObject({ state: "published", version: 3 });
    expect(published.body.service.publishedAt).not.toBeNull();

    // Editing a published service marks it changed rather than silently
    // leaving it labelled as published.
    const changed = await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 3, localStartTime: "10:00" },
      key(),
      options(),
    );
    expect(changed.body.service).toMatchObject({ state: "changed", version: 4 });

    const cancelled = await cancelWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 4, reason: "The building is unavailable that morning." },
      key(),
      options(),
    );
    expect(cancelled.body.service).toMatchObject({ state: "cancelled", version: 5 });

    const detail = await getWorshipAuthoredService(admin(), created.id, options());
    expect(detail.history.map((entry) => entry.version)).toEqual([5, 4, 3, 2, 1]);
    expect(detail.history.map((entry) => entry.action)).toEqual([
      "cancel",
      "edit",
      "publish",
      "edit",
      "create",
    ]);
    expect(detail.auditEvents).toHaveLength(5);
  });

  it("refuses a duplicate regular service for the same date and slot", async () => {
    await createFixtureService();
    await expect(createFixtureService()).rejects.toMatchObject({
      code: "service_slot_taken",
      status: 409,
    });
    // A different slot on the same date is fine, and an extra service may be
    // repeated as often as the day needs.
    await expect(
      createFixtureService({ serviceSlot: "saturday_evening", localStartTime: "18:00" }),
    ).resolves.toBeTruthy();
    await expect(
      createFixtureService({ serviceSlot: "special", name: "Special One", localStartTime: "19:00" }),
    ).resolves.toBeTruthy();
    await expect(
      createFixtureService({ serviceSlot: "special", name: "Special Two", localStartTime: "20:00" }),
    ).resolves.toBeTruthy();
  });

  it("treats publishing an already published service with no changes as a no-op", async () => {
    const created = await createFixtureService();
    const published = await publishWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1 },
      key(),
      options(),
    );
    expect(published.body.service.version).toBe(2);
    const countAfterPublish = (await authorityRow()).vercel_write_count;

    // A second publish, under a fresh retry key, changes nothing at all.
    const again = await publishWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 2 },
      key(),
      options(),
    );
    expect(again.status).toBe(200);
    expect(again.body.service).toMatchObject({ state: "published", version: 2 });

    const detail = await getWorshipAuthoredService(admin(), created.id, options());
    expect(detail.history.map((entry) => entry.version)).toEqual([2, 1]);
    expect(detail.auditEvents).toHaveLength(2);
    expect((await authorityRow()).vercel_write_count).toBe(countAfterPublish);

    // An edit in between makes the next publish a real one again.
    await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 2, name: "Changed after publication" },
      key(),
      options(),
    );
    const republished = await publishWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 3 },
      key(),
      options(),
    );
    expect(republished.body.service).toMatchObject({ state: "published", version: 4 });
  });

  it("rolls a cancelled service's fields back and leaves it cancelled", async () => {
    const created = await createFixtureService();
    await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1, name: "Wrong Label", choirSong: null },
      key(),
      options(),
    );
    await cancelWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 2, reason: "The service is off." },
      key(),
      options(),
    );

    const rolledBack = await rollbackWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 3, targetRevision: 1, reason: "Restore the label for the record." },
      key(),
      options(),
    );
    // The authored fields come back; the cancellation does NOT get undone.
    expect(rolledBack.body.service).toMatchObject({
      name: "Morning Worship",
      choirSong: "Morning Light",
      state: "cancelled",
      version: 4,
    });
  });

  it("refuses every further mutation on a cancelled service", async () => {
    const created = await createFixtureService();
    await cancelWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1, reason: "Cancelled for the fixture." },
      key(),
      options(),
    );
    await expect(
      editWorshipAuthoredService(admin(), created.id, { expectedRevision: 2 }, key(), options()),
    ).rejects.toMatchObject({ code: "service_cancelled", status: 409 });
    await expect(
      publishWorshipAuthoredService(admin(), created.id, { expectedRevision: 2 }, key(), options()),
    ).rejects.toMatchObject({ code: "service_cancelled", status: 409 });
  });

  it("rolls back to a prior revision by writing a new version, never a delete", async () => {
    const created = await createFixtureService();
    await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1, name: "Wrong Label", choirSong: null, localStartTime: "07:00" },
      key(),
      options(),
    );
    const rolledBack = await rollbackWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 2, targetRevision: 1, reason: "The label edit was a mistake." },
      key(),
      options(),
    );
    expect(rolledBack.body.service).toMatchObject({
      name: "Morning Worship",
      choirSong: "Morning Light",
      localStartTime: "09:00",
      version: 3,
    });

    const detail = await getWorshipAuthoredService(admin(), created.id, options());
    // Nothing was removed: all three versions are still in the history.
    expect(detail.history.map((entry) => entry.version)).toEqual([3, 2, 1]);
    expect(detail.history[0]).toMatchObject({ action: "rollback", rolledBackFromVersion: 1 });
  });

  it("refuses a rollback target that is missing or not earlier than the current version", async () => {
    const created = await createFixtureService();
    await expect(
      rollbackWorshipAuthoredService(
        admin(),
        created.id,
        { expectedRevision: 1, targetRevision: 1, reason: "Not earlier." },
        key(),
        options(),
      ),
    ).rejects.toMatchObject({ code: "invalid_rollback_target", status: 400 });

    // The history is append-only, so a gap can only come from outside this
    // module. Move the live row's version forward directly and ask for a
    // revision that was never written: the answer is a 404, not a silent no-op.
    await db.query(`UPDATE worship_services SET version = 5 WHERE id = $1`, [created.id]);
    await expect(
      rollbackWorshipAuthoredService(
        admin(),
        created.id,
        { expectedRevision: 5, targetRevision: 3, reason: "Never written." },
        key(),
        options(),
      ),
    ).rejects.toMatchObject({ code: "revision_not_found", status: 404 });
  });

  it("lists authored and bridge-owned services with revision, source, and authority", async () => {
    const created = await createFixtureService();
    await db.query(
      `INSERT INTO worship_firebase_sync_services
         (source, service_id, service_date, service_time, service_label, worship_label,
          choir_song, source_updated_at, ordinal, adopted_sequence, adopted_at_ms)
       VALUES ($1, 'svc-bridge-fixture', '2026-09-12', '09:00', 'Sabbath Service',
               'Morning Worship', 'Bridge Song', '1788172799000', 0, 43, 1788172700000)`,
      [WORSHIP_SYNC_SOURCE],
    );

    const listing = await listWorshipAuthoredServices(admin(), options());
    expect(listing.authority.authoritativeSource).toBe("firebase");
    expect(listing.services.map((row) => row.id)).toContain(created.id);
    expect(listing.services.find((row) => row.id === created.id)).toMatchObject({
      version: 1,
      source: "generated",
      bridgeOwned: false,
    });
    expect(listing.bridgeServices.map((row) => row.serviceId)).toEqual(["svc-bridge-fixture"]);
    // No member name reaches either list.
    expect(JSON.stringify(listing)).not.toContain("Avery");
  });
});

// ---------------------------------------------------------------------------

describe("concurrency and retry contracts", () => {
  it("refuses a stale expected revision with 409 revision_mismatch", async () => {
    const created = await createFixtureService();
    await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1, name: "First edit" },
      key(),
      options(),
    );
    await expect(
      editWorshipAuthoredService(
        admin(),
        created.id,
        { expectedRevision: 1, name: "Second edit from a stale screen" },
        key(),
        options(),
      ),
    ).rejects.toMatchObject({ code: "revision_mismatch", status: 409 });
    const detail = await getWorshipAuthoredService(admin(), created.id, options());
    expect(detail.service.name).toBe("First edit");
    expect(detail.service.version).toBe(2);
  });

  it("refuses a create that presents a revision other than zero", async () => {
    await expect(
      createWorshipAuthoredService(admin(), { ...BASE_SERVICE, expectedRevision: 3 }, key(), options()),
    ).rejects.toMatchObject({ code: "revision_mismatch", status: 409 });
  });

  it("requires an Idempotency-Key on every mutation", async () => {
    const created = await createFixtureService();
    for (const call of [
      () => createWorshipAuthoredService(admin(), { ...BASE_SERVICE, expectedRevision: 0 }, null, options()),
      () => editWorshipAuthoredService(admin(), created.id, { expectedRevision: 1 }, "", options()),
      () =>
        publishWorshipAuthoredService(admin(), created.id, { expectedRevision: 1 }, undefined, options()),
      () =>
        cancelWorshipAuthoredService(
          admin(),
          created.id,
          { expectedRevision: 1, reason: "No key." },
          null,
          options(),
        ),
      () =>
        rollbackWorshipAuthoredService(
          admin(),
          created.id,
          { expectedRevision: 1, targetRevision: 1, reason: "No key." },
          null,
          options(),
        ),
    ]) {
      await expect(call()).rejects.toMatchObject({
        code: "idempotency_key_required",
        status: 400,
      });
    }
  });

  it("replays an exact repeat and refuses a mismatched replay", async () => {
    const retryKey = key("replay");
    const first = await createWorshipAuthoredService(
      admin(),
      { ...BASE_SERVICE, expectedRevision: 0 },
      retryKey,
      options(),
    );
    expect(first.replay).toBe(false);

    const repeat = await createWorshipAuthoredService(
      admin(),
      { ...BASE_SERVICE, expectedRevision: 0 },
      retryKey,
      options(),
    );
    expect(repeat.replay).toBe(true);
    expect(repeat.status).toBe(201);
    expect(repeat.body.service.id).toBe(first.body.service.id);

    // One service, one revision, one write. The replay created nothing.
    const services = await db.query<{ total: number }>(
      `SELECT COUNT(*)::INT AS total FROM worship_services`,
    );
    expect(services.rows[0]?.total).toBe(1);
    expect((await authorityRow()).vercel_write_count).toBe(1);

    await expect(
      createWorshipAuthoredService(
        admin(),
        { ...BASE_SERVICE, expectedRevision: 0, name: "A different service" },
        retryKey,
        options(),
      ),
    ).rejects.toMatchObject({ code: "idempotency_conflict", status: 409 });
  });

  it("leaves no reservation behind when a mutation is refused", async () => {
    const created = await createFixtureService();
    const retryKey = key("refused");
    await expect(
      editWorshipAuthoredService(
        admin(),
        created.id,
        { expectedRevision: 99, name: "Stale" },
        retryKey,
        options(),
      ),
    ).rejects.toMatchObject({ code: "revision_mismatch" });
    // The same key now works, because the refused attempt rolled its
    // reservation back with everything else it touched.
    const retried = await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1, name: "Correct" },
      retryKey,
      options(),
    );
    expect(retried.body.service.name).toBe("Correct");
  });

  it("never acquires a second connection while a transaction is open", async () => {
    // The adapter throws "nested pool acquisition" on a root-handle call made
    // during a transaction, so a clean run of the whole lifecycle is the proof.
    const created = await createFixtureService();
    await editWorshipAuthoredService(admin(), created.id, { expectedRevision: 1 }, key(), options());
    await publishWorshipAuthoredService(admin(), created.id, { expectedRevision: 2 }, key(), options());
    await getWorshipAuthoredService(admin(), created.id, options());
    await listWorshipAuthoredServices(admin(), options());
    await getWorshipAuthorityStatus(admin(), options());
    expect(inTransaction).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe("bridge ownership and the write counter", () => {
  it("refuses a mutation on a bridge-owned service while Firebase is authoritative", async () => {
    const created = await createFixtureService();
    // Give the bridge projection the same service id the authored row uses.
    await db.query(
      `INSERT INTO worship_firebase_sync_services
         (source, service_id, service_date, service_time, service_label, worship_label,
          source_updated_at, ordinal, adopted_sequence, adopted_at_ms)
       VALUES ($1, $2, '2026-09-05', '09:00', 'Sabbath Service', 'Morning Worship',
               '1788172799000', 0, 43, 1788172700000)`,
      [WORSHIP_SYNC_SOURCE, created.id],
    );

    await expect(
      editWorshipAuthoredService(
        admin(),
        created.id,
        { expectedRevision: 1, name: "Edited over the bridge" },
        key(),
        options(),
      ),
    ).rejects.toMatchObject({ code: "bridge_owned", status: 409 });

    const detail = await getWorshipAuthoredService(admin(), created.id, options());
    expect(detail.service).toMatchObject({ name: "Morning Worship", version: 1, bridgeOwned: true });
  });

  it("allows the same mutation once Vercel is authoritative", async () => {
    const created = await createFixtureService();
    await db.query(
      `INSERT INTO worship_firebase_sync_services
         (source, service_id, service_date, service_time, service_label, worship_label,
          source_updated_at, ordinal, adopted_sequence, adopted_at_ms)
       VALUES ($1, $2, '2026-09-05', '09:00', 'Sabbath Service', 'Morning Worship',
               '1788172799000', 0, 43, 1788172700000)`,
      [WORSHIP_SYNC_SOURCE, created.id],
    );
    await seedParityEvidence();
    await transitionWorshipAuthority(admin(), currentParity(), options());

    const edited = await editWorshipAuthoredService(
      admin(),
      created.id,
      { expectedRevision: 1, name: "Edited after cutover" },
      key(),
      options(),
    );
    expect(edited.body.service.name).toBe("Edited after cutover");
  });

  it("counts every successful authored write and stamps the first one once", async () => {
    expect(await authorityRow()).toMatchObject({
      vercel_write_count: 0,
      first_vercel_write_at_ms: null,
    });

    const created = await createFixtureService();
    const afterCreate = await authorityRow();
    expect(afterCreate.vercel_write_count).toBe(1);
    expect(Number(afterCreate.first_vercel_write_at_ms)).toBe(virtualDbNowMs);

    const firstStamp = afterCreate.first_vercel_write_at_ms;
    virtualDbNowMs += 60_000;
    await editWorshipAuthoredService(admin(), created.id, { expectedRevision: 1 }, key(), options());
    const afterEdit = await authorityRow();
    expect(afterEdit.vercel_write_count).toBe(2);
    // The stamp is the FIRST write, not the latest.
    expect(afterEdit.first_vercel_write_at_ms).toBe(firstStamp);

    // A refused mutation moves neither.
    await expect(
      editWorshipAuthoredService(admin(), created.id, { expectedRevision: 1 }, key(), options()),
    ).rejects.toMatchObject({ code: "revision_mismatch" });
    expect((await authorityRow()).vercel_write_count).toBe(2);
  });
});

// ---------------------------------------------------------------------------

describe("authority transition", () => {
  it("moves to Vercel on current evidence and records the accepted ledger row", async () => {
    await seedParityEvidence();
    const result = await transitionWorshipAuthority(admin(), currentParity(), options());
    expect(result.authority).toMatchObject({
      authoritativeSource: "vercel",
      authorityRevision: 1,
      evidenceSequence: 43,
      evidenceFullSha256: PARITY_SHA,
    });
    expect(result.transition).toMatchObject({
      outcome: "transitioned",
      succeeded: true,
      fromSource: "firebase",
      toSource: "vercel",
      fromAuthorityRevision: 0,
      toAuthorityRevision: 1,
    });
    expect(await transitionRows()).toEqual([
      { outcome: "transitioned", succeeded: true, from_source: "firebase", to_source: "vercel" },
    ]);

    const status = await getWorshipAuthorityStatus(admin(), options());
    expect(status.authority.authoritativeSource).toBe("vercel");
    expect(status.sync.authoritativeSource).toBe("vercel");
    expect(status.maxEvidenceAgeMs).toBe(WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS);
    expect(status.transitions).toHaveLength(1);
  });

  it("records the outgoing epoch's write count and resets the fuse", async () => {
    // A routine authored write while Firebase is still authoritative.
    await createFixtureService();
    expect((await authorityRow()).vercel_write_count).toBe(1);

    await seedParityEvidence();
    const result = await transitionWorshipAuthority(admin(), currentParity(), options());

    // The ledger keeps the pre-transition count as evidence, so resetting the
    // live counter loses no history.
    expect(result.transition.vercelWriteCount).toBe(1);
    const ledger = await db.query<{ vercel_write_count: number }>(
      `SELECT vercel_write_count FROM worship_authority_transitions WHERE succeeded`,
    );
    expect(ledger.rows[0]?.vercel_write_count).toBe(1);

    // The live fuse starts the new epoch at zero.
    const state = await authorityRow();
    expect(state.vercel_write_count).toBe(0);
    expect(state.first_vercel_write_at_ms).toBeNull();
    expect(result.authority.vercelWriteCount).toBe(0);
    expect(result.authority.firstVercelWriteAtMs).toBeNull();
  });

  it("refuses stale evidence at exactly one millisecond past the window", async () => {
    await seedParityEvidence({
      adoptedAtMs: virtualDbNowMs - WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS,
    });
    // Exactly at the boundary is still current.
    await expect(transitionWorshipAuthority(admin(), currentParity(), options())).resolves.toMatchObject({
      transition: { outcome: "transitioned" },
    });

    // Reset and try one millisecond older.
    await db.exec(`
      TRUNCATE worship_authority_transitions, worship_authority_state;
      INSERT INTO worship_authority_state (scope, authoritative_source)
      VALUES ('${WORSHIP_AUTHORITY_SCOPE}', 'firebase');
    `);
    await seedParityEvidence({
      adoptedAtMs: virtualDbNowMs - WORSHIP_AUTHORITY_MAX_EVIDENCE_AGE_MS - 1,
    });
    await expect(
      transitionWorshipAuthority(admin(), currentParity(), options()),
    ).rejects.toMatchObject({ code: "parity_evidence_stale", status: 409 });
    expect(await transitionRows()).toEqual([
      { outcome: "parity_evidence_stale", succeeded: false, from_source: "firebase", to_source: "firebase" },
    ]);
    expect((await authorityRow()).authoritative_source).toBe("firebase");
  });

  it("refuses a mismatched sequence or hash", async () => {
    await seedParityEvidence();
    await expect(
      transitionWorshipAuthority(
        admin(),
        currentParity({ expectedLastAdoptedSequence: 42 }),
        options(),
      ),
    ).rejects.toMatchObject({ code: "parity_evidence_mismatch", status: 409 });
    await expect(
      transitionWorshipAuthority(
        admin(),
        currentParity({ expectedFullSha256: "a".repeat(64) }),
        options(),
      ),
    ).rejects.toMatchObject({ code: "parity_evidence_mismatch", status: 409 });
    expect((await transitionRows()).map((row) => row.outcome)).toEqual([
      "parity_evidence_mismatch",
      "parity_evidence_mismatch",
    ]);
  });

  it("refuses while a snapshot part is still staged", async () => {
    await seedParityEvidence();
    await db.query(
      `INSERT INTO worship_firebase_sync_snapshot_parts
         (source, source_sequence, snapshot_id, part_index, part_count, generated_at,
          full_sha256, part_sha256, body_sha256, is_final, service_count,
          services_canonical_json, staged_at_ms, expires_at_ms)
       VALUES ($1, 44, 'snap-open', 0, 2, '1788172801000', $2, $3, $3, FALSE, 1, '[]',
               $4, $5)`,
      [WORSHIP_SYNC_SOURCE, PARITY_SHA, "b".repeat(64), virtualDbNowMs, virtualDbNowMs + 1_500_000],
    );
    await expect(
      transitionWorshipAuthority(admin(), currentParity(), options()),
    ).rejects.toMatchObject({ code: "staged_parts_open", status: 409 });
    expect((await transitionRows())[0]?.outcome).toBe("staged_parts_open");
  });

  it("refuses while an unresolved name is open", async () => {
    await seedParityEvidence();
    await db.query(
      `INSERT INTO worship_firebase_sync_unresolved_names
         (id, source, member_label, first_source_sequence, last_source_sequence,
          first_seen_at_ms, last_seen_at_ms)
       VALUES ($1, $2, 'Unmatched Fixture Name', 43, 43, $3, $3)`,
      [`wfu_${"0".repeat(32)}`, WORSHIP_SYNC_SOURCE, virtualDbNowMs],
    );
    await expect(
      transitionWorshipAuthority(admin(), currentParity(), options()),
    ).rejects.toMatchObject({ code: "unresolved_names_open", status: 409 });
    expect((await transitionRows())[0]?.outcome).toBe("unresolved_names_open");
  });

  it("refuses a stale authority revision", async () => {
    await seedParityEvidence();
    await expect(
      transitionWorshipAuthority(
        admin(),
        currentParity({ expectedAuthorityRevision: 5 }),
        options(),
      ),
    ).rejects.toMatchObject({ code: "authority_revision_mismatch", status: 409 });
    expect((await transitionRows())[0]?.outcome).toBe("authority_revision_mismatch");
  });

  it("refuses a second transition once Vercel already owns the schedule", async () => {
    await transitionToVercel();
    await expect(
      transitionWorshipAuthority(
        admin(),
        currentParity({ expectedAuthorityRevision: 1 }),
        options(),
      ),
    ).rejects.toMatchObject({ code: "authority_already_vercel", status: 409 });
  });

  it("requires a reason on both directions", async () => {
    await seedParityEvidence();
    await expect(
      transitionWorshipAuthority(admin(), currentParity({ reason: "  " }), options()),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    await expect(
      rollbackWorshipAuthority(admin(), { expectedAuthorityRevision: 0 }, options()),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
  });
});

// ---------------------------------------------------------------------------

describe("authority rollback", () => {
  it("rolls back to Firebase while no Vercel write has landed", async () => {
    await transitionToVercel();
    // The ledger is ordered by its decision stamp, so the clock has to move
    // between two decisions for the order to mean anything.
    virtualDbNowMs += 1000;
    const result = await rollbackWorshipAuthority(
      admin(),
      { reason: "Cutover called off before any change.", expectedAuthorityRevision: 1 },
      options(),
    );
    expect(result.authority).toMatchObject({
      authoritativeSource: "firebase",
      authorityRevision: 2,
    });
    expect((await transitionRows()).map((row) => row.outcome)).toEqual([
      "transitioned",
      "rolled_back",
    ]);
  });

  it("stays available when the only authored write happened before the transition", async () => {
    // The exact case a lifetime counter got wrong: an ordinary edit made weeks
    // before the cutover, against a service the bridge never owned, must not
    // freeze a rollback that has nothing to reconcile.
    await createFixtureService();
    expect((await authorityRow()).vercel_write_count).toBe(1);
    await transitionToVercel();
    virtualDbNowMs += 1000;

    const result = await rollbackWorshipAuthority(
      admin(),
      { reason: "Cutover called off; nothing was authored since.", expectedAuthorityRevision: 1 },
      options(),
    );
    expect(result.authority).toMatchObject({
      authoritativeSource: "firebase",
      authorityRevision: 2,
      vercelWriteCount: 0,
    });
    expect((await transitionRows()).map((row) => row.outcome)).toEqual([
      "transitioned",
      "rolled_back",
    ]);
  });

  it("freezes instead of rolling back once a Vercel-authored write has landed", async () => {
    await transitionToVercel();
    // The counter starts this epoch at zero, so the write below is
    // unambiguously a write made AFTER the transition.
    expect((await authorityRow()).vercel_write_count).toBe(0);
    await createFixtureService();
    expect((await authorityRow()).vercel_write_count).toBe(1);
    virtualDbNowMs += 1000;

    await expect(
      rollbackWorshipAuthority(
        admin(),
        { reason: "Trying to revert after a change.", expectedAuthorityRevision: 1 },
        options(),
      ),
    ).rejects.toMatchObject({ code: "authority_frozen_reconcile_required", status: 409 });

    expect((await authorityRow()).authoritative_source).toBe("vercel");
    expect((await transitionRows()).at(-1)).toMatchObject({
      outcome: "authority_frozen_reconcile_required",
      succeeded: false,
    });
  });

  it("refuses a rollback while Firebase already owns the schedule", async () => {
    await expect(
      rollbackWorshipAuthority(
        admin(),
        { reason: "Nothing to roll back.", expectedAuthorityRevision: 0 },
        options(),
      ),
    ).rejects.toMatchObject({ code: "authority_already_firebase", status: 409 });
  });

  it("refuses a rollback presenting a stale authority revision", async () => {
    await transitionToVercel();
    await expect(
      rollbackWorshipAuthority(
        admin(),
        { reason: "Stale screen.", expectedAuthorityRevision: 0 },
        options(),
      ),
    ).rejects.toMatchObject({ code: "authority_revision_mismatch", status: 409 });
    expect((await authorityRow()).authoritative_source).toBe("vercel");
  });
});

// ---------------------------------------------------------------------------

describe("authorization", () => {
  it("refuses every authoring call from an account that is not an Administrator", async () => {
    const created = await createFixtureService();
    for (const call of [
      () => createWorshipAuthoredService(member(), { ...BASE_SERVICE, expectedRevision: 0 }, key(), options()),
      () => editWorshipAuthoredService(member(), created.id, { expectedRevision: 1 }, key(), options()),
      () => publishWorshipAuthoredService(member(), created.id, { expectedRevision: 1 }, key(), options()),
      () =>
        cancelWorshipAuthoredService(
          member(),
          created.id,
          { expectedRevision: 1, reason: "Not allowed." },
          key(),
          options(),
        ),
      () => listWorshipAuthoredServices(member(), options()),
      () => getWorshipAuthoredService(member(), created.id, options()),
      () => getWorshipAuthorityStatus(member(), options()),
      () =>
        transitionWorshipAuthority(member(), currentParity(), options()),
      () =>
        rollbackWorshipAuthority(
          member(),
          { reason: "Not allowed.", expectedAuthorityRevision: 0 },
          options(),
        ),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: "forbidden", status: 403 });
    }
    expect((await authorityRow()).vercel_write_count).toBe(1);
  });

  it("lets a second Administrator continue the same service", async () => {
    const created = await createFixtureService();
    const edited = await editWorshipAuthoredService(
      otherAdmin(),
      created.id,
      { expectedRevision: 1, name: "Handed over" },
      key(),
      options(),
    );
    expect(edited.body.service.name).toBe("Handed over");
    const detail = await getWorshipAuthoredService(admin(), created.id, options());
    expect(detail.history[0]?.actorUserId).toBe(OTHER_ADMIN_ID);
  });
});

// ---------------------------------------------------------------------------

describe("route feature flag", () => {
  const FLAG = "LV_ZION_WORSHIP_AUTHORING_ENABLED";

  async function queryCount(): Promise<number> {
    const result = await db.query<{ total: number }>(
      `SELECT COUNT(*)::INT AS total FROM worship_services`,
    );
    return result.rows[0]?.total ?? 0;
  }

  it("returns 404 with private, no-store before any domain call while the flag is off", async () => {
    delete process.env[FLAG];
    // A poisoned database proves nothing was read: any query at all throws.
    const poisoned: PartnerSql = {
      dialect: "postgres",
      async all() {
        throw new Error("the flag gate let a read through");
      },
      async get() {
        throw new Error("the flag gate let a read through");
      },
      async run() {
        throw new Error("the flag gate let a read through");
      },
      async transaction() {
        throw new Error("the flag gate let a transaction through");
      },
    };
    setPartnerDbForTests(poisoned);
    try {
      const routes = await import("@/app/api/worship/services/manage/route");
      const authorityRoutes = await import(
        "@/app/api/worship/services/manage/authority/route"
      );
      const listResponse = await routes.GET(
        new NextRequest("https://lvzion.vercel.app/api/worship/services/manage"),
      );
      expect(listResponse.status).toBe(404);
      expect(listResponse.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await listResponse.json()).toEqual({
        error: { code: "not_found", message: "Resource not found." },
      });

      const createResponse = await routes.POST(
        new NextRequest("https://lvzion.vercel.app/api/worship/services/manage", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": "flag-off-key-1" },
          body: JSON.stringify({ ...BASE_SERVICE, expectedRevision: 0 }),
        }),
      );
      expect(createResponse.status).toBe(404);
      expect(createResponse.headers.get("Cache-Control")).toBe("private, no-store");

      const statusResponse = await authorityRoutes.GET(
        new NextRequest("https://lvzion.vercel.app/api/worship/services/manage/authority"),
      );
      expect(statusResponse.status).toBe(404);
      expect(statusResponse.headers.get("Cache-Control")).toBe("private, no-store");
    } finally {
      setPartnerDbForTests(adapter(db));
    }
    expect(await queryCount()).toBe(0);
  });

  it("stops refusing once the flag is on, and still requires a signed-in actor", async () => {
    process.env[FLAG] = "true";
    try {
      const routes = await import("@/app/api/worship/services/manage/route");
      const response = await routes.GET(
        new NextRequest("https://lvzion.vercel.app/api/worship/services/manage"),
      );
      // Past the flag gate, so the answer is now about the missing session
      // rather than a missing resource.
      expect(response.status).not.toBe(404);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    } finally {
      delete process.env[FLAG];
    }
  });
});

// ---------------------------------------------------------------------------

describe("migration 049 database guards", () => {
  it("refuses an update or a delete on the transition ledger", async () => {
    await transitionToVercel();
    await expect(
      db.query(`UPDATE worship_authority_transitions SET reason = 'rewritten'`),
    ).rejects.toThrow(/append-only/i);
    await expect(db.query(`DELETE FROM worship_authority_transitions`)).rejects.toThrow(
      /append-only/i,
    );
  });

  it("refuses an update or a delete on a service revision", async () => {
    await createFixtureService();
    await expect(
      db.query(`UPDATE worship_service_revisions SET reason = 'rewritten'`),
    ).rejects.toThrow(/append-only/i);
    await expect(db.query(`DELETE FROM worship_service_revisions`)).rejects.toThrow(/append-only/i);
  });

  it("keeps the authority row single, forward-only, and fuse-safe", async () => {
    await expect(
      db.query(
        `INSERT INTO worship_authority_state (scope, authoritative_source)
         VALUES ('another_scope', 'vercel')`,
      ),
    ).rejects.toThrow();
    await expect(
      db.query(`DELETE FROM worship_authority_state WHERE scope = $1`, [WORSHIP_AUTHORITY_SCOPE]),
    ).rejects.toThrow(/never deleted/i);
    await db.query(
      `UPDATE worship_authority_state SET authority_revision = 4 WHERE scope = $1`,
      [WORSHIP_AUTHORITY_SCOPE],
    );
    await expect(
      db.query(`UPDATE worship_authority_state SET authority_revision = 1 WHERE scope = $1`, [
        WORSHIP_AUTHORITY_SCOPE,
      ]),
    ).rejects.toThrow(/never moves backward/i);
    await expect(
      db.query(
        `UPDATE worship_authority_state SET authoritative_source = 'vercel' WHERE scope = $1`,
        [WORSHIP_AUTHORITY_SCOPE],
      ),
    ).rejects.toThrow(/exactly one/i);
    await expect(
      db.query(`UPDATE worship_authority_state SET vercel_write_count = 0 WHERE scope = $1`, [
        WORSHIP_AUTHORITY_SCOPE,
      ]),
    ).resolves.toBeTruthy();
    await db.query(
      `UPDATE worship_authority_state
          SET vercel_write_count = 1, first_vercel_write_at_ms = 1788172800000
        WHERE scope = $1`,
      [WORSHIP_AUTHORITY_SCOPE],
    );
    await expect(
      db.query(
        `UPDATE worship_authority_state SET first_vercel_write_at_ms = 1 WHERE scope = $1`,
        [WORSHIP_AUTHORITY_SCOPE],
      ),
    ).rejects.toThrow(/written once/i);
  });

  it("carries row-level security, the transfer freeze trigger, and no role grants", async () => {
    const tables = [
      "worship_authority_state",
      "worship_authority_transitions",
      "worship_service_revisions",
    ];
    const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class
        WHERE relname = ANY($1::TEXT[]) AND relkind = 'r'`,
      [tables],
    );
    expect(rls.rows).toHaveLength(3);
    expect(rls.rows.every((row) => row.relrowsecurity)).toBe(true);

    const triggers = await db.query<{ relname: string; tgname: string }>(
      `SELECT c.relname, t.tgname FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = ANY($1::TEXT[])
          AND t.tgname = 'trg_partner_transfer_source_freeze'
          AND NOT t.tgisinternal`,
      [tables],
    );
    expect(triggers.rows.map((row) => row.relname).sort()).toEqual([...tables].sort());

    // Nothing was granted to PUBLIC or to any Supabase role.
    for (const table of tables) {
      for (const grantee of ["public", "anon", "authenticated", "service_role"]) {
        const acl = await db.query<{ allowed: boolean }>(
          `SELECT has_table_privilege($1, $2, 'SELECT') AS allowed`,
          [grantee, table],
        );
        expect(acl.rows[0]?.allowed, `${grantee} on ${table}`).toBe(false);
      }
    }
  });

  it("lets the write counter reset only at an authority move", async () => {
    await db.query(
      `UPDATE worship_authority_state
          SET vercel_write_count = 3, first_vercel_write_at_ms = 1788172800000
        WHERE scope = $1`,
      [WORSHIP_AUTHORITY_SCOPE],
    );
    // Inside one epoch the counter is forward-only.
    await expect(
      db.query(`UPDATE worship_authority_state SET vercel_write_count = 1 WHERE scope = $1`, [
        WORSHIP_AUTHORITY_SCOPE,
      ]),
    ).rejects.toThrow(/never decreases within an authority epoch/i);
    // A move that tried to carry the old count forward is refused outright.
    await expect(
      db.query(
        `UPDATE worship_authority_state
            SET authoritative_source = 'vercel', authority_revision = authority_revision + 1
          WHERE scope = $1`,
        [WORSHIP_AUTHORITY_SCOPE],
      ),
    ).rejects.toThrow(/resets the write counter to zero/i);
    // A move that resets it is accepted.
    await expect(
      db.query(
        `UPDATE worship_authority_state
            SET authoritative_source = 'vercel', authority_revision = authority_revision + 1,
                vercel_write_count = 0, first_vercel_write_at_ms = NULL
          WHERE scope = $1`,
        [WORSHIP_AUTHORITY_SCOPE],
      ),
    ).resolves.toBeTruthy();
  });

  it("refuses a choir song line longer than the bounded limit", async () => {
    await expect(
      createFixtureService({ choirSong: "x".repeat(129) }),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    // The database carries the same bound independently of the validator.
    const created = await createFixtureService();
    await expect(
      db.query(`UPDATE worship_services SET choir_song = $1 WHERE id = $2`, [
        "y".repeat(129),
        created.id,
      ]),
    ).rejects.toThrow();
  });
});
