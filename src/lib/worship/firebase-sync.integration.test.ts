/**
 * Section 7: the Firebase to Vercel Worship receiver, against the real
 * migrations on a real Postgres (PGlite) and through the same function the
 * route calls.
 *
 * The frozen contract at docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md carries four
 * byte-exact vectors, and the first suite below validates all four: the byte
 * count, the body SHA-256, and the `v1=` HMAC. Nothing else in this file is
 * worth trusting if those four disagree, because everything else is built from
 * the same canonicalization.
 *
 * Every fixture here is fictional. The member labels are the contract's own
 * invented names, and the signing key is the contract's documented test-only
 * key, which `loadWorshipSyncKeyring` refuses outright in a deployed receiver.
 *
 * Time never passes in this file. The receiver's clock is a constant and the
 * database clock is a variable the tests move by hand, so the staging TTL is
 * examined at exactly one millisecond before expiry and exactly at it without
 * a single sleep.
 */
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "@/lib/partner/db";

import { POST } from "@/app/api/internal/worship-firebase-sync/route";

import {
  WORSHIP_SYNC_SOURCE,
  WORSHIP_SYNC_STAGING_TTL_MS,
  getWorshipFirebaseSyncStatus,
  loadWorshipSyncKeyring,
  receiveWorshipFirebaseSync,
  worshipSyncSignature,
  type WorshipSyncKey,
  type WorshipSyncResult,
} from "./firebase-sync";

// ---------------------------------------------------------------------------
// The contract's own fixture values
// ---------------------------------------------------------------------------

const TEST_KEY_ID = "test-fixture";
const TEST_KEY_SECRET = "lv-zion-sync-test-key-only-20260831";
const RECEIVER_NOW_MS = 1788172800123;
const SIGNED_TIMESTAMP = "1788172800123";

const EVENT_UPSERT_VECTOR =
  '{"version":1,"mode":"event","source":"lv-zion-duties","sourceSequence":42,"generatedAt":"1788172800000","operation":"upsert","service":{"id":"svc-2026-09-05-am","date":"2026-09-05","time":"09:00","serviceLabel":"Sabbath Service","worshipLabel":"Morning Worship","choirSong":"Morning Light","sourceUpdatedAt":"1788172799000","assignments":[{"dutyLabel":"Presider","memberLabel":"Avery Sample"},{"dutyLabel":"Reader","memberLabel":"Jordan Example"}]}}';

const EVENT_DELETE_VECTOR =
  '{"version":1,"mode":"event","source":"lv-zion-duties","sourceSequence":44,"generatedAt":"1788172802000","operation":"delete","service":{"id":"svc-2026-09-05-am"}}';

const SNAPSHOT_PART_0_VECTOR =
  '{"version":1,"mode":"snapshot_part","source":"lv-zion-duties","sourceSequence":43,"generatedAt":"1788172801000","snapshotId":"snap-2026-09-05-weekend","partIndex":0,"partCount":2,"partSha256":"f7fa1e9d39d88a70e57bf61e81e3421637dac5079f7161a5a42c2d4e6f6f3587","fullSha256":"e7324a2ac7ded131b4d502dff6841ea4ebd022f753c284c709a2950119a24da3","final":false,"services":[{"id":"svc-2026-09-05-am","date":"2026-09-05","time":"09:00","serviceLabel":"Sabbath Service","worshipLabel":"Morning Worship","choirSong":"Morning Light","sourceUpdatedAt":"1788172799000","assignments":[{"dutyLabel":"Presider","memberLabel":"Avery Sample"},{"dutyLabel":"Reader","memberLabel":"Jordan Example"}]}]}';

const SNAPSHOT_PART_1_VECTOR =
  '{"version":1,"mode":"snapshot_part","source":"lv-zion-duties","sourceSequence":43,"generatedAt":"1788172801000","snapshotId":"snap-2026-09-05-weekend","partIndex":1,"partCount":2,"partSha256":"44fe5c1bbc170e71cf1a0c666046502f351b787375e0eb124caa6b55a49a682e","fullSha256":"e7324a2ac7ded131b4d502dff6841ea4ebd022f753c284c709a2950119a24da3","final":true,"services":[{"id":"svc-2026-09-06-pm","date":"2026-09-06","time":"18:00","serviceLabel":"Sunday Service","worshipLabel":"Evening Worship","sourceUpdatedAt":"1788259199000","assignments":[{"dutyLabel":"Presider","memberLabel":"Riley Fiction"}]}]}';

const CONTRACT_VECTORS = [
  {
    name: "Event upsert",
    body: EVENT_UPSERT_VECTOR,
    contentLength: 449,
    bodySha256: "f03f578dd9402ee4c01e48ed31d4b7359c361fc0fd39bd570f1b5a9140a4ecb5",
    signature: "v1=d60123ee993bf4870f3d285da3ea7ffb78f9198e9d85aa97a4bcc34fce40acd3",
  },
  {
    name: "Event delete",
    body: EVENT_DELETE_VECTOR,
    contentLength: 162,
    bodySha256: "3030238b4cc3daa54bf7ab9fe55c96703756694bce8621ef66db4d869299d4b8",
    signature: "v1=1e6c062f1783fc33f01e3b0fd02d858dce217f322930585bd09b13976d56b192",
  },
  {
    name: "Snapshot part 0",
    body: SNAPSHOT_PART_0_VECTOR,
    contentLength: 680,
    bodySha256: "4def391913ccf03d779e16d9a09147a3b7fe2f1be792801f47fbbe3ba6c5f8d3",
    signature: "v1=33b6397a4e3fbd0a7445b82f0e42afe4510eb808f7f08be057b665496f18dd78",
  },
  {
    name: "Snapshot part 1",
    body: SNAPSHOT_PART_1_VECTOR,
    contentLength: 597,
    bodySha256: "0aa63c4b7ef1631b3639b89b7837a7ecc7e92b9f111a01e1547973c3947d6e50",
    signature: "v1=65194603a03086f3b7228a8aa11318a188c85edbc93ddf855fb2e8b58e9539d9",
  },
] as const;

const MEMBER_LABELS = ["Avery Sample", "Jordan Example", "Riley Fiction"] as const;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

let db: PGlite;
let virtualDbNowMs = 1788172800123;

/**
 * The pool is `max: 1`. This adapter proves the receiver honors that: the root
 * handle refuses every call made while a transaction is open, so a helper that
 * reached for a second connection instead of using its `tx` would fail loudly
 * rather than deadlocking in production.
 */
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

const KEYRING: WorshipSyncKey[] = [
  { keyId: TEST_KEY_ID, secret: TEST_KEY_SECRET, retiredAtMs: null },
];

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

interface SendOverrides {
  timestamp?: string | null;
  keyId?: string | null;
  signature?: string | null;
  contentLength?: string | null;
  nowMs?: number;
  keyring?: readonly WorshipSyncKey[];
  rotationOverlapMs?: number;
  secret?: string;
  onBeforeAdoptionCommit?: (tx: PartnerSql) => Promise<void>;
}

async function send(body: string, overrides: SendOverrides = {}): Promise<WorshipSyncResult> {
  const raw = bytesOf(body);
  const timestamp = overrides.timestamp === undefined ? SIGNED_TIMESTAMP : overrides.timestamp;
  const secret = overrides.secret ?? TEST_KEY_SECRET;
  const signature =
    overrides.signature === undefined
      ? worshipSyncSignature(raw, timestamp ?? SIGNED_TIMESTAMP, secret)
      : overrides.signature;
  return receiveWorshipFirebaseSync(
    {
      rawBody: raw,
      contentLength:
        overrides.contentLength === undefined ? String(raw.byteLength) : overrides.contentLength,
      timestamp,
      keyId: overrides.keyId === undefined ? TEST_KEY_ID : overrides.keyId,
      signature,
    },
    {
      db: adapter(db),
      nowMs: overrides.nowMs ?? RECEIVER_NOW_MS,
      keyring: overrides.keyring ?? KEYRING,
      rotationOverlapMs: overrides.rotationOverlapMs,
      databaseClockMs: async () => virtualDbNowMs,
      onBeforeAdoptionCommit: overrides.onBeforeAdoptionCommit,
    },
  );
}

// --- Fixture builders for everything the contract does not spell out ---------

interface ServiceInput {
  id: string;
  date?: string;
  time?: string;
  serviceLabel?: string;
  worshipLabel?: string;
  choirSong?: string;
  sourceUpdatedAt?: string;
  assignments?: Array<{ dutyLabel: string; memberLabel: string }>;
}

function service(input: ServiceInput): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: input.id,
    date: input.date ?? "2026-09-05",
    time: input.time ?? "09:00",
    serviceLabel: input.serviceLabel ?? "Sabbath Service",
    worshipLabel: input.worshipLabel ?? "Morning Worship",
  };
  if (input.choirSong !== undefined) base.choirSong = input.choirSong;
  base.sourceUpdatedAt = input.sourceUpdatedAt ?? "1788172799000";
  base.assignments = input.assignments ?? [
    { dutyLabel: "Presider", memberLabel: "Avery Sample" },
  ];
  return base;
}

function eventBody(input: {
  sequence: number;
  operation: "upsert" | "delete";
  service: Record<string, unknown>;
  generatedAt?: string;
}): string {
  return JSON.stringify({
    version: 1,
    mode: "event",
    source: WORSHIP_SYNC_SOURCE,
    sourceSequence: input.sequence,
    generatedAt: input.generatedAt ?? "1788172800000",
    operation: input.operation,
    service: input.service,
  });
}

function snapshotBodies(input: {
  sequence: number;
  snapshotId: string;
  generatedAt?: string;
  parts: Array<Array<Record<string, unknown>>>;
}): string[] {
  const generatedAt = input.generatedAt ?? "1788172801000";
  const all = input.parts.flat();
  const fullSha256 = sha256Hex(JSON.stringify(all));
  return input.parts.map((services, partIndex) =>
    JSON.stringify({
      version: 1,
      mode: "snapshot_part",
      source: WORSHIP_SYNC_SOURCE,
      sourceSequence: input.sequence,
      generatedAt,
      snapshotId: input.snapshotId,
      partIndex,
      partCount: input.parts.length,
      partSha256: sha256Hex(JSON.stringify(services)),
      fullSha256,
      final: partIndex === input.parts.length - 1,
      services,
    }),
  );
}

// --- Database inspection ----------------------------------------------------

async function projection(): Promise<
  Array<{ service_id: string; ordinal: number; service_label: string }>
> {
  const result = await db.query<{ service_id: string; ordinal: number; service_label: string }>(
    `SELECT service_id, ordinal, service_label FROM worship_firebase_sync_services
      WHERE source = $1 ORDER BY ordinal`,
    [WORSHIP_SYNC_SOURCE],
  );
  return result.rows;
}

async function assignmentsOf(serviceId: string): Promise<string[]> {
  const result = await db.query<{ member_label: string }>(
    `SELECT member_label FROM worship_firebase_sync_assignments
      WHERE source = $1 AND service_id = $2 ORDER BY position`,
    [WORSHIP_SYNC_SOURCE, serviceId],
  );
  return result.rows.map((row) => row.member_label);
}

async function stagedParts(): Promise<number[]> {
  const result = await db.query<{ part_index: number }>(
    `SELECT part_index FROM worship_firebase_sync_snapshot_parts
      WHERE source = $1 ORDER BY part_index`,
    [WORSHIP_SYNC_SOURCE],
  );
  return result.rows.map((row) => row.part_index);
}

async function ledgerRows(): Promise<
  Array<{ status: number; outcome: string; accepted: boolean; repeated: boolean; tombstone: boolean }>
> {
  const result = await db.query<{
    status: number;
    outcome: string;
    accepted: boolean;
    repeated: boolean;
    tombstone: boolean;
  }>(
    `SELECT status, outcome, accepted, repeated, tombstone
       FROM worship_firebase_sync_runs WHERE source = $1 ORDER BY created_at, id`,
    [WORSHIP_SYNC_SOURCE],
  );
  return result.rows;
}

async function countOf(table: string): Promise<number> {
  const result = await db.query<{ total: number }>(`SELECT COUNT(*)::INT AS total FROM ${table}`);
  return result.rows[0]?.total ?? 0;
}

async function lastAdoptedSequence(): Promise<number> {
  const status = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, adapter(db));
  return status.lastAdoptedSequence;
}

// --- Seeding ----------------------------------------------------------------

async function seedRosterAndMappings(): Promise<void> {
  await db.exec(`
    INSERT INTO partner_profiles (id, display_name, created_at, updated_at)
    VALUES ('usr_coordinator_fixture', 'Coordinator Fixture', '2026-09-01T00:00:00.000Z',
            '2026-09-01T00:00:00.000Z')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO worship_departments (id, name, slug, created_by_user_id)
    VALUES ('dept_fixture', 'Fixture Department', 'fixture-department', 'usr_coordinator_fixture')
    ON CONFLICT (id) DO NOTHING;
  `);
  for (let index = 0; index < MEMBER_LABELS.length; index += 1) {
    await db.query(
      `INSERT INTO worship_roster_entries (id, department_id, display_name, created_by_user_id)
       VALUES ($1, 'dept_fixture', $2, 'usr_coordinator_fixture')
       ON CONFLICT (id) DO NOTHING`,
      [`ros_fixture_${index}`, MEMBER_LABELS[index]],
    );
  }
}

/**
 * Explicit, Administrator-created mappings. The receiver never writes these,
 * and a revoked mapping is superseded by a new row rather than edited, so each
 * insert gets its own id.
 */
let mappingSerial = 0;
async function mapLabels(labels: readonly string[]): Promise<void> {
  for (const label of labels) {
    const rosterIndex = MEMBER_LABELS.indexOf(label as (typeof MEMBER_LABELS)[number]);
    mappingSerial += 1;
    await db.query(
      `INSERT INTO worship_firebase_sync_member_mappings
         (id, source, department_id, member_label, roster_entry_id)
       VALUES ($1, $2, 'dept_fixture', $3, $4)`,
      [
        `wfm_${String(mappingSerial).padStart(32, "0")}`,
        WORSHIP_SYNC_SOURCE,
        label,
        `ros_fixture_${rosterIndex}`,
      ],
    );
  }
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
  await seedRosterAndMappings();
  setPartnerDbForTests(adapter(db));
}, 300_000);

afterAll(async () => {
  setPartnerDbForTests(null);
  await db.close();
});

beforeEach(async () => {
  virtualDbNowMs = 1788172800123;
  inTransaction = false;
  // TRUNCATE fires no row triggers, so the append-only ledger guard and the
  // mapping immutability guard stay armed through the reset.
  await db.exec(`
    TRUNCATE worship_firebase_sync_assignments, worship_firebase_sync_services,
             worship_firebase_sync_snapshot_parts, worship_firebase_sync_unresolved_names,
             worship_firebase_sync_member_mappings, worship_firebase_sync_runs,
             worship_firebase_sync_state;
    TRUNCATE worship_authority_transitions, worship_authority_state;
    INSERT INTO worship_authority_state (scope, authoritative_source)
    VALUES ('lv_zion_worship', 'firebase');
  `);
  await mapLabels(MEMBER_LABELS);
});

/**
 * Section 8B: move the authority row without going through the service layer.
 * The database guard insists a source change steps the revision by exactly
 * one, so the current revision is read rather than assumed.
 */
async function setAuthoritativeSource(source: "firebase" | "vercel"): Promise<void> {
  // A source change starts a new authority epoch, so the guard insists the
  // revision steps by exactly one and the write fuse goes back to zero.
  await db.query(
    `UPDATE worship_authority_state
        SET authoritative_source = $1,
            authority_revision = authority_revision
              + CASE WHEN authoritative_source = $1 THEN 0 ELSE 1 END,
            vercel_write_count = 0,
            first_vercel_write_at_ms = NULL
      WHERE scope = 'lv_zion_worship'`,
    [source],
  );
}

// ---------------------------------------------------------------------------

describe("the frozen contract's four vectors", () => {
  for (const vector of CONTRACT_VECTORS) {
    it(`reproduces ${vector.name} byte for byte`, () => {
      const raw = bytesOf(vector.body);
      expect(raw.byteLength).toBe(vector.contentLength);
      expect(sha256Hex(raw)).toBe(vector.bodySha256);
      expect(worshipSyncSignature(raw, SIGNED_TIMESTAMP, TEST_KEY_SECRET)).toBe(vector.signature);
    });
  }

  it("signs the raw bytes rather than a reserialized replacement", async () => {
    // The same JSON value, pretty printed. Its signature over its own bytes is
    // honest, so authentication passes and the canonical check is what refuses
    // it: the receiver never accepts a body it would have had to rewrite.
    const pretty = JSON.stringify(JSON.parse(EVENT_UPSERT_VECTOR), null, 2);
    expect(pretty).not.toBe(EVENT_UPSERT_VECTOR);
    const result = await send(pretty);
    expect(result.status).toBe(400);
    expect(result.code).toBe("non_canonical_body");
    expect(await projection()).toHaveLength(0);
  });

  it("adopts the contract's event upsert vector", async () => {
    const result = await send(EVENT_UPSERT_VECTOR);
    expect(result.status).toBe(200);
    expect(result.code).toBe("event_adopted");
    expect(await projection()).toEqual([
      { service_id: "svc-2026-09-05-am", ordinal: 0, service_label: "Sabbath Service" },
    ]);
    expect(await assignmentsOf("svc-2026-09-05-am")).toEqual(["Avery Sample", "Jordan Example"]);
    expect(await lastAdoptedSequence()).toBe(42);
  });
});

describe("authentication", () => {
  it("refuses a missing, malformed, or unknown key id", async () => {
    expect((await send(EVENT_UPSERT_VECTOR, { keyId: null })).status).toBe(401);
    expect((await send(EVENT_UPSERT_VECTOR, { keyId: "not a key id" })).status).toBe(401);
    expect((await send(EVENT_UPSERT_VECTOR, { keyId: "unknown-key" })).status).toBe(401);
    expect(await projection()).toHaveLength(0);
  });

  it("refuses a missing or malformed signature and a wrong secret", async () => {
    expect((await send(EVENT_UPSERT_VECTOR, { signature: null })).status).toBe(401);
    expect((await send(EVENT_UPSERT_VECTOR, { signature: "v1=short" })).status).toBe(401);
    expect((await send(EVENT_UPSERT_VECTOR, { signature: `${"a".repeat(64)}` })).status).toBe(401);
    expect((await send(EVENT_UPSERT_VECTOR, { secret: "another-fictional-key" })).status).toBe(401);
    expect(await projection()).toHaveLength(0);
  });

  it("refuses a body whose bytes changed after signing", async () => {
    const raw = bytesOf(EVENT_UPSERT_VECTOR);
    const signature = worshipSyncSignature(raw, SIGNED_TIMESTAMP, TEST_KEY_SECRET);
    const tampered = EVENT_UPSERT_VECTOR.replace('"sourceSequence":42', '"sourceSequence":43');
    const result = await send(tampered, { signature });
    expect(result.status).toBe(401);
  });

  it("accepts the five-minute window at its edges and refuses one millisecond past it", async () => {
    const early = String(RECEIVER_NOW_MS - 300_000);
    const late = String(RECEIVER_NOW_MS + 300_000);
    expect((await send(EVENT_UPSERT_VECTOR, { timestamp: early })).status).toBe(200);
    expect(
      (await send(eventBody({ sequence: 50, operation: "upsert", service: service({ id: "svc-a" }) }), {
        timestamp: late,
      })).status,
    ).toBe(200);
    expect(
      (await send(EVENT_UPSERT_VECTOR, { timestamp: String(RECEIVER_NOW_MS - 300_001) })).status,
    ).toBe(401);
    expect(
      (await send(EVENT_UPSERT_VECTOR, { timestamp: String(RECEIVER_NOW_MS + 300_001) })).status,
    ).toBe(401);
  });

  it("refuses a timestamp that is not exactly thirteen digits", async () => {
    expect((await send(EVENT_UPSERT_VECTOR, { timestamp: null })).status).toBe(401);
    expect((await send(EVENT_UPSERT_VECTOR, { timestamp: " 1788172800123" })).status).toBe(401);
    expect((await send(EVENT_UPSERT_VECTOR, { timestamp: "+788172800123" })).status).toBe(401);
  });

  it("keeps both keys valid through the rotation overlap and drops the old one at its boundary", async () => {
    const retiredAtMs = RECEIVER_NOW_MS - 1000;
    const overlapMs = 1000;
    const keyring: WorshipSyncKey[] = [
      { keyId: "old-key", secret: "fictional-old-secret", retiredAtMs },
      { keyId: "new-key", secret: "fictional-new-secret", retiredAtMs: null },
    ];
    // One millisecond before the overlap ends, the old key still verifies.
    const beforeBoundary = await send(EVENT_UPSERT_VECTOR, {
      keyId: "old-key",
      secret: "fictional-old-secret",
      timestamp: String(retiredAtMs + overlapMs - 1),
      keyring,
      rotationOverlapMs: overlapMs,
    });
    expect(beforeBoundary.status).toBe(200);
    // Exactly at retiredAtMs + overlapMs it does not.
    const atBoundary = await send(
      eventBody({ sequence: 60, operation: "upsert", service: service({ id: "svc-b" }) }),
      {
        keyId: "old-key",
        secret: "fictional-old-secret",
        timestamp: String(retiredAtMs + overlapMs),
        keyring,
        rotationOverlapMs: overlapMs,
      },
    );
    expect(atBoundary.status).toBe(401);
    // The new key is unaffected in both directions.
    const newKey = await send(
      eventBody({ sequence: 61, operation: "upsert", service: service({ id: "svc-c" }) }),
      {
        keyId: "new-key",
        secret: "fictional-new-secret",
        timestamp: String(retiredAtMs + overlapMs),
        keyring,
        rotationOverlapMs: overlapMs,
      },
    );
    expect(newKey.status).toBe(200);
  });

  it("refuses the contract's fictional test key in a deployed receiver", () => {
    const env = {
      NODE_ENV: "production",
      LV_ZION_WORSHIP_SYNC_KEYS: JSON.stringify({ [TEST_KEY_ID]: TEST_KEY_SECRET }),
    };
    expect(() => loadWorshipSyncKeyring(env)).toThrow(/fictional test-only sync key/i);
    expect(
      loadWorshipSyncKeyring({
        LV_ZION_WORSHIP_SYNC_KEYS: JSON.stringify({ [TEST_KEY_ID]: TEST_KEY_SECRET }),
      }),
    ).toEqual([{ keyId: TEST_KEY_ID, secret: TEST_KEY_SECRET, retiredAtMs: null }]);
  });

  it("reads a rotating key entry with its retirement stamp", () => {
    const keys = loadWorshipSyncKeyring({
      LV_ZION_WORSHIP_SYNC_KEYS: JSON.stringify({
        "old-key": { secret: "fictional-old", retiredAtMs: 1788172800000 },
        "new-key": "fictional-new",
      }),
    });
    expect(keys).toEqual([
      { keyId: "old-key", secret: "fictional-old", retiredAtMs: 1788172800000 },
      { keyId: "new-key", secret: "fictional-new", retiredAtMs: null },
    ]);
  });
});

describe("framing and size", () => {
  it("refuses a declared length over one MiB with 413 before parsing", async () => {
    const result = await send(EVENT_UPSERT_VECTOR, { contentLength: String(1_048_577) });
    expect(result.status).toBe(413);
    expect(result.code).toBe("body_too_large");
  });

  it("refuses an actual body over one MiB with 413", async () => {
    const oversized = `{"padding":"${"x".repeat(1_048_600)}"}`;
    const result = await send(oversized, { contentLength: String(bytesOf(oversized).byteLength) });
    expect(result.status).toBe(413);
  });

  it("refuses a missing, non-decimal, or mismatched Content-Length with 400", async () => {
    expect((await send(EVENT_UPSERT_VECTOR, { contentLength: null })).code).toBe(
      "invalid_content_length",
    );
    expect((await send(EVENT_UPSERT_VECTOR, { contentLength: "4a9" })).code).toBe(
      "invalid_content_length",
    );
    expect((await send(EVENT_UPSERT_VECTOR, { contentLength: "448" })).code).toBe(
      "content_length_mismatch",
    );
    expect(await projection()).toHaveLength(0);
  });
});

describe("schema, canonical form, and identifier grammar", () => {
  it("refuses an unknown top-level or nested key", async () => {
    const extra = JSON.stringify({
      version: 1,
      mode: "event",
      source: WORSHIP_SYNC_SOURCE,
      sourceSequence: 70,
      generatedAt: "1788172800000",
      operation: "upsert",
      service: service({ id: "svc-x" }),
      extra: true,
    });
    expect((await send(extra)).code).toBe("unknown_or_missing_key");
  });

  it("refuses a reordered body even though the value is right", async () => {
    const reordered = JSON.stringify({
      mode: "event",
      version: 1,
      source: WORSHIP_SYNC_SOURCE,
      sourceSequence: 71,
      generatedAt: "1788172800000",
      operation: "upsert",
      service: service({ id: "svc-y" }),
    });
    expect((await send(reordered)).code).toBe("non_canonical_body");
  });

  it("refuses a number written in a non-canonical spelling", async () => {
    const exponent = eventBody({
      sequence: 72,
      operation: "upsert",
      service: service({ id: "svc-z" }),
    }).replace('"sourceSequence":72', '"sourceSequence":7.2e1');
    expect((await send(exponent)).code).toBe("non_canonical_body");
  });

  it("accepts one-character and 128-character identifiers", async () => {
    const short = await send(
      eventBody({ sequence: 80, operation: "upsert", service: service({ id: "a" }) }),
    );
    expect(short.status).toBe(200);
    const long = "b".repeat(128);
    const wide = await send(
      eventBody({ sequence: 81, operation: "upsert", service: service({ id: long }) }),
    );
    expect(wide.status).toBe(200);
    expect((await projection()).map((row) => row.service_id)).toEqual(["a", long]);
  });

  it("refuses empty, 129-character, control, whitespace, and non-ASCII identifiers", async () => {
    for (const id of ["", "c".repeat(129), "svcid", "svc id", "servicio-año"]) {
      const result = await send(
        eventBody({ sequence: 82, operation: "upsert", service: service({ id }) }),
      );
      expect(result.status, `id ${JSON.stringify(id)}`).toBe(400);
    }
    expect(await projection()).toHaveLength(0);
  });

  it("refuses a service id that is a member label or its lowercase ASCII slug", async () => {
    const asLabel = await send(
      eventBody({
        sequence: 83,
        operation: "upsert",
        service: service({
          id: "Avery.Sample",
          assignments: [{ dutyLabel: "Presider", memberLabel: "Avery.Sample" }],
        }),
      }),
    );
    expect(asLabel.code).toBe("id_derived_from_member_label");
    const asSlug = await send(
      eventBody({
        sequence: 84,
        operation: "upsert",
        service: service({
          id: "avery-sample",
          assignments: [{ dutyLabel: "Presider", memberLabel: "Avery Sample" }],
        }),
      }),
    );
    expect(asSlug.code).toBe("id_derived_from_member_label");
  });

  it("refuses a label over 128 scalar values, a control character, and a bad date or time", async () => {
    const longLabel = await send(
      eventBody({
        sequence: 85,
        operation: "upsert",
        service: service({ id: "svc-long", serviceLabel: "d".repeat(129) }),
      }),
    );
    expect(longLabel.code).toBe("invalid_service_label");
    const control = await send(
      eventBody({
        sequence: 86,
        operation: "upsert",
        service: service({ id: "svc-ctl", worshipLabel: "MorningWorship" }),
      }),
    );
    expect(control.code).toBe("invalid_worship_label");
    expect(
      (await send(
        eventBody({
          sequence: 87,
          operation: "upsert",
          service: service({ id: "svc-date", date: "2026-02-30" }),
        }),
      )).code,
    ).toBe("invalid_date");
    expect(
      (await send(
        eventBody({
          sequence: 88,
          operation: "upsert",
          service: service({ id: "svc-time", time: "24:01" }),
        }),
      )).code,
    ).toBe("invalid_time");
  });

  it("refuses more than forty assignments on one service", async () => {
    const assignments = Array.from({ length: 41 }, (_, index) => ({
      dutyLabel: `Duty ${index}`,
      memberLabel: "Avery Sample",
    }));
    const result = await send(
      eventBody({
        sequence: 89,
        operation: "upsert",
        service: service({ id: "svc-many", assignments }),
      }),
    );
    expect(result.code).toBe("too_many_assignments");
  });

  it("refuses more than fifty services in one snapshot part", async () => {
    const services = Array.from({ length: 51 }, (_, index) => service({ id: `svc-${index}` }));
    const [body] = snapshotBodies({ sequence: 90, snapshotId: "snap-wide", parts: [services] });
    expect((await send(body)).code).toBe("too_many_services");
  });

  it("refuses a part whose part hash does not cover its own services", async () => {
    const [body] = snapshotBodies({
      sequence: 91,
      snapshotId: "snap-badhash",
      parts: [[service({ id: "svc-h" })]],
    });
    const broken = body.replace(/"partSha256":"[a-f0-9]{64}"/, `"partSha256":"${"0".repeat(64)}"`);
    expect((await send(broken)).code).toBe("part_hash_mismatch");
    expect(await stagedParts()).toEqual([]);
  });
});

describe("event mode", () => {
  it("recognizes an exact repeat from the ledger and changes nothing", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const before = await projection();
    const repeat = await send(EVENT_UPSERT_VECTOR);
    expect(repeat.status).toBe(200);
    expect(repeat.code).toBe("exact_repeat");
    expect(repeat.receipt.repeated).toBe(true);
    expect(await projection()).toEqual(before);
    const accepted = (await ledgerRows()).filter((row) => row.accepted);
    expect(accepted).toHaveLength(1);
  });

  it("refuses the same sequence carrying a different body", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const changed = await send(
      eventBody({ sequence: 42, operation: "upsert", service: service({ id: "svc-other" }) }),
    );
    expect(changed.status).toBe(409);
    expect(changed.code).toBe("sequence_reuse");
    expect((await projection()).map((row) => row.service_id)).toEqual(["svc-2026-09-05-am"]);
  });

  it("refuses a snapshot part that reuses an adopted event sequence", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const [part] = snapshotBodies({
      sequence: 42,
      snapshotId: "snap-reuse",
      parts: [[service({ id: "svc-reuse" })]],
    });
    const result = await send(part);
    expect(result.status).toBe(409);
    expect(result.code).toBe("sequence_reuse");
  });

  it("refuses a validly signed, in-window request whose sequence is not strictly greater", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const stale = await send(
      eventBody({ sequence: 41, operation: "upsert", service: service({ id: "svc-stale" }) }),
    );
    expect(stale.status).toBe(409);
    expect(stale.code).toBe("stale_sequence");
    expect((await projection()).map((row) => row.service_id)).toEqual(["svc-2026-09-05-am"]);
    expect(await lastAdoptedSequence()).toBe(42);
  });

  it("deletes one service and leaves the rest of the projection alone", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    expect(
      (await send(
        eventBody({ sequence: 43, operation: "upsert", service: service({ id: "svc-keep" }) }),
      )).status,
    ).toBe(200);
    const removed = await send(EVENT_DELETE_VECTOR);
    expect(removed.status).toBe(200);
    expect((await projection()).map((row) => row.service_id)).toEqual(["svc-keep"]);
    expect(await lastAdoptedSequence()).toBe(44);
  });

  it("treats an unresolved member label on an upsert as an authority conflict", async () => {
    await db.exec(`DELETE FROM worship_firebase_sync_unresolved_names;`);
    const profilesBefore = await countOf("partner_profiles");
    const rosterBefore = await countOf("worship_roster_entries");
    const result = await send(
      eventBody({
        sequence: 92,
        operation: "upsert",
        service: service({
          id: "svc-unknown",
          assignments: [{ dutyLabel: "Presider", memberLabel: "Unmapped Person" }],
        }),
      }),
    );
    expect(result.status).toBe(409);
    expect(result.code).toBe("authority_conflict");
    expect(await projection()).toHaveLength(0);
    // No account, roster entry, grant, or mapping is created by an unknown name.
    expect(await countOf("partner_profiles")).toBe(profilesBefore);
    expect(await countOf("worship_roster_entries")).toBe(rosterBefore);
    expect(await countOf("worship_firebase_sync_member_mappings")).toBe(MEMBER_LABELS.length);
    expect(await countOf("worship_firebase_sync_unresolved_names")).toBe(1);
  });
});

describe("ordered multipart snapshots", () => {
  it("adopts the contract's two parts delivered in index order", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    expect(await projection()).toHaveLength(0);
    const final = await send(SNAPSHOT_PART_1_VECTOR);
    expect(final.status).toBe(200);
    expect(final.code).toBe("snapshot_adopted");
    expect((await projection()).map((row) => row.service_id)).toEqual([
      "svc-2026-09-05-am",
      "svc-2026-09-06-pm",
    ]);
    expect(await stagedParts()).toEqual([]);
    expect(await lastAdoptedSequence()).toBe(43);
  });

  it("adopts the same two parts delivered in reverse order", async () => {
    expect((await send(SNAPSHOT_PART_1_VECTOR)).code).toBe("part_staged");
    expect(await projection()).toHaveLength(0);
    const final = await send(SNAPSHOT_PART_0_VECTOR);
    expect(final.code).toBe("snapshot_adopted");
    // Assembly is by partIndex, so the order received is irrelevant.
    expect((await projection()).map((row) => row.service_id)).toEqual([
      "svc-2026-09-05-am",
      "svc-2026-09-06-pm",
    ]);
  });

  it("acknowledges an exact same-part repeat while staged and again after adoption", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    const whileStaged = await send(SNAPSHOT_PART_0_VECTOR);
    expect(whileStaged.status).toBe(200);
    expect(whileStaged.code).toBe("exact_repeat");
    expect(await stagedParts()).toEqual([0]);
    expect((await send(SNAPSHOT_PART_1_VECTOR)).code).toBe("snapshot_adopted");
    const afterAdoption = await send(SNAPSHOT_PART_1_VECTOR);
    expect(afterAdoption.status).toBe(200);
    expect(afterAdoption.code).toBe("exact_repeat");
    // A retry does not adopt twice.
    expect((await projection()).map((row) => row.service_id)).toEqual([
      "svc-2026-09-05-am",
      "svc-2026-09-06-pm",
    ]);
    const adopted = (await ledgerRows()).filter((row) => row.outcome === "snapshot_adopted");
    expect(adopted).toHaveLength(1);
  });

  it("refuses a changed body for an existing part index and deletes the whole stage", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    const [changed] = snapshotBodies({
      sequence: 43,
      snapshotId: "snap-2026-09-05-weekend",
      generatedAt: "1788172801000",
      parts: [[service({ id: "svc-changed" })], [service({ id: "svc-2026-09-06-pm" })]],
    });
    const result = await send(changed);
    expect(result.status).toBe(409);
    expect(result.code).toBe("conflicting_part");
    expect(await stagedParts()).toEqual([]);
    expect((await ledgerRows()).some((row) => row.tombstone)).toBe(true);
    // Every later part for the cleaned-up identity is refused.
    const later = await send(SNAPSHOT_PART_1_VECTOR);
    expect(later.status).toBe(409);
    expect(later.code).toBe("stage_cleaned_up");
    expect(await projection()).toHaveLength(0);
  });

  it("refuses a part whose shared generatedAt disagrees with the staged manifest", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    const drifted = SNAPSHOT_PART_1_VECTOR.replace(
      '"generatedAt":"1788172801000"',
      '"generatedAt":"1788172801001"',
    );
    const result = await send(drifted);
    expect(result.status).toBe(409);
    expect(result.code).toBe("manifest_mismatch");
    expect(await stagedParts()).toEqual([]);
    expect(await projection()).toHaveLength(0);
  });

  it("refuses a second snapshot identity reusing a staged sequence", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    const [other] = snapshotBodies({
      sequence: 43,
      snapshotId: "snap-different",
      parts: [[service({ id: "svc-other" })]],
    });
    const result = await send(other);
    expect(result.status).toBe(409);
    expect(result.code).toBe("sequence_reuse");
    expect(await stagedParts()).toEqual([]);
  });

  it("leaves the projection untouched while a snapshot is missing a part", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const parts = snapshotBodies({
      sequence: 100,
      snapshotId: "snap-partial",
      parts: [[service({ id: "svc-p0" })], [service({ id: "svc-p1" })]],
    });
    expect((await send(parts[0])).code).toBe("part_staged");
    expect((await projection()).map((row) => row.service_id)).toEqual(["svc-2026-09-05-am"]);
    expect(await lastAdoptedSequence()).toBe(42);
  });

  it("refuses a duplicate service id across the assembled snapshot", async () => {
    const parts = snapshotBodies({
      sequence: 101,
      snapshotId: "snap-dupe",
      parts: [[service({ id: "svc-dupe" })], [service({ id: "svc-dupe", time: "18:00" })]],
    });
    expect((await send(parts[0])).code).toBe("part_staged");
    const result = await send(parts[1]);
    expect(result.status).toBe(400);
    expect(result.code).toBe("duplicate_service_id");
    expect(await stagedParts()).toEqual([]);
    expect(await projection()).toHaveLength(0);
  });

  it("removes a service that the new full snapshot does not carry", async () => {
    const first = snapshotBodies({
      sequence: 110,
      snapshotId: "snap-first",
      parts: [[service({ id: "svc-old" }), service({ id: "svc-kept" })]],
    });
    expect((await send(first[0])).code).toBe("snapshot_adopted");
    expect((await projection()).map((row) => row.service_id)).toEqual(["svc-old", "svc-kept"]);
    const second = snapshotBodies({
      sequence: 111,
      snapshotId: "snap-second",
      parts: [[service({ id: "svc-kept" })]],
    });
    expect((await send(second[0])).code).toBe("snapshot_adopted");
    expect((await projection()).map((row) => row.service_id)).toEqual(["svc-kept"]);
    expect(await assignmentsOf("svc-old")).toEqual([]);
  });

  it("clears the projection on a valid empty snapshot", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    expect(await projection()).toHaveLength(1);
    const [empty] = snapshotBodies({ sequence: 120, snapshotId: "snap-empty", parts: [[]] });
    const result = await send(empty);
    expect(result.status).toBe(200);
    expect(result.code).toBe("snapshot_adopted");
    expect(await projection()).toHaveLength(0);
    expect(await lastAdoptedSequence()).toBe(120);
  });
});

describe("staging expiry on the numeric database clock", () => {
  it("still accepts a part one millisecond before expiresAtMs", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    virtualDbNowMs = 1788172800123 + WORSHIP_SYNC_STAGING_TTL_MS - 1;
    const result = await send(SNAPSHOT_PART_1_VECTOR);
    expect(result.status).toBe(200);
    expect(result.code).toBe("snapshot_adopted");
  });

  it("treats exactly expiresAtMs as expired and deletes the complete stage", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    virtualDbNowMs = 1788172800123 + WORSHIP_SYNC_STAGING_TTL_MS;
    const result = await send(SNAPSHOT_PART_1_VECTOR);
    expect(result.status).toBe(409);
    expect(result.code).toBe("stage_expired");
    expect(await stagedParts()).toEqual([]);
    expect(await projection()).toHaveLength(0);
    // The evidence survives the stage.
    const tombstones = (await ledgerRows()).filter((row) => row.tombstone);
    expect(tombstones).toHaveLength(1);
  });

  it("refuses every later part for an expired identity and requires a fresh one", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    virtualDbNowMs = 1788172800123 + WORSHIP_SYNC_STAGING_TTL_MS;
    expect((await send(SNAPSHOT_PART_1_VECTOR)).code).toBe("stage_expired");
    const later = await send(SNAPSHOT_PART_0_VECTOR);
    expect(later.status).toBe(409);
    expect(later.code).toBe("stage_cleaned_up");
    // A fresh sequence and snapshot id succeed.
    const fresh = snapshotBodies({
      sequence: 130,
      snapshotId: "snap-fresh",
      parts: [[service({ id: "svc-fresh" })]],
    });
    expect((await send(fresh[0])).code).toBe("snapshot_adopted");
  });
});

describe("mapping and reconciliation", () => {
  it("records a complete snapshot with unresolved names as 202 and adopts nothing", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const lastGood = await projection();
    const [body] = snapshotBodies({
      sequence: 140,
      snapshotId: "snap-unresolved",
      parts: [
        [
          service({
            id: "svc-new",
            assignments: [
              { dutyLabel: "Presider", memberLabel: "Avery Sample" },
              { dutyLabel: "Reader", memberLabel: "Unmapped Person" },
            ],
          }),
        ],
      ],
    });
    const result = await send(body);
    expect(result.status).toBe(202);
    expect(result.code).toBe("unresolved_mappings");
    expect(result.receipt.unresolvedCount).toBe(1);
    expect(await projection()).toEqual(lastGood);
    expect(await lastAdoptedSequence()).toBe(42);
    const queue = await db.query<{ member_label: string; occurrence_count: number }>(
      `SELECT member_label, occurrence_count FROM worship_firebase_sync_unresolved_names
        WHERE source = $1 AND resolved_at IS NULL`,
      [WORSHIP_SYNC_SOURCE],
    );
    expect(queue.rows).toEqual([{ member_label: "Unmapped Person", occurrence_count: 1 }]);
  });

  it("never creates a mapping, an account, or a grant for an unknown name", async () => {
    const mappingsBefore = await countOf("worship_firebase_sync_member_mappings");
    const profilesBefore = await countOf("partner_profiles");
    const grantsBefore = await countOf("partner_module_grants");
    const [body] = snapshotBodies({
      sequence: 141,
      snapshotId: "snap-unknown",
      parts: [
        [
          service({
            id: "svc-unknown",
            assignments: [{ dutyLabel: "Presider", memberLabel: "Another Unmapped" }],
          }),
        ],
      ],
    });
    expect((await send(body)).status).toBe(202);
    expect(await countOf("worship_firebase_sync_member_mappings")).toBe(mappingsBefore);
    expect(await countOf("partner_profiles")).toBe(profilesBefore);
    expect(await countOf("partner_module_grants")).toBe(grantsBefore);
  });

  it("refuses a mapping that points outside its own department", async () => {
    await expect(
      db.query(
        `INSERT INTO worship_firebase_sync_member_mappings
           (id, source, department_id, member_label, roster_entry_id)
         VALUES ($1, $2, 'dept_fixture', 'Cross Department', 'ros_missing')`,
        [`wfm_${"a".repeat(32)}`, WORSHIP_SYNC_SOURCE],
      ),
    ).rejects.toThrow();
  });

  it("adopts once the Administrator adds the missing mapping", async () => {
    const [body] = snapshotBodies({
      sequence: 142,
      snapshotId: "snap-pending",
      parts: [
        [
          service({
            id: "svc-pending",
            assignments: [{ dutyLabel: "Presider", memberLabel: "Jordan Example" }],
          }),
        ],
      ],
    });
    await db.exec(
      `UPDATE worship_firebase_sync_member_mappings SET revoked_at = CURRENT_TIMESTAMP
        WHERE member_label = 'Jordan Example'`,
    );
    expect((await send(body)).status).toBe(202);
    await mapLabels(["Jordan Example"]);
    const [next] = snapshotBodies({
      sequence: 143,
      snapshotId: "snap-resolved",
      parts: [
        [
          service({
            id: "svc-pending",
            assignments: [{ dutyLabel: "Presider", memberLabel: "Jordan Example" }],
          }),
        ],
      ],
    });
    expect((await send(next)).code).toBe("snapshot_adopted");
    expect(await assignmentsOf("svc-pending")).toEqual(["Jordan Example"]);
  });
});

describe("failure safety", () => {
  it("rolls the projection, the stage, and the sequence back together on an injected failure", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const lastGood = await projection();
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    await expect(
      send(SNAPSHOT_PART_1_VECTOR, {
        onBeforeAdoptionCommit: async () => {
          throw new Error("injected adoption failure");
        },
      }),
    ).rejects.toThrow(/injected adoption failure/);
    expect(await projection()).toEqual(lastGood);
    expect(await lastAdoptedSequence()).toBe(42);
    // Part 0 is still staged: only this transaction's work rolled back.
    expect(await stagedParts()).toEqual([0]);
    // And the retry that follows adopts normally.
    expect((await send(SNAPSHOT_PART_1_VECTOR)).code).toBe("snapshot_adopted");
    expect(await lastAdoptedSequence()).toBe(43);
  });

  it("preserves the last-good projection across every refusal status", async () => {
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    const lastGood = await projection();
    // One at a time. The pool is max 1, so these never overlap.
    const refusals: Array<[string, () => Promise<WorshipSyncResult>]> = [
      ["413", () => send(EVENT_UPSERT_VECTOR, { contentLength: String(1_048_577) })],
      ["400", () => send("{not json")],
      ["401", () => send(EVENT_UPSERT_VECTOR, { secret: "wrong-fictional-key" })],
      [
        "409",
        () =>
          send(eventBody({ sequence: 1, operation: "upsert", service: service({ id: "svc-old" }) })),
      ],
    ];
    for (const [label, run] of refusals) {
      const result = await run();
      expect(result.status, label).toBeGreaterThanOrEqual(400);
      expect(await projection()).toEqual(lastGood);
    }
    expect(await lastAdoptedSequence()).toBe(42);
  });

  it("never acquires a second connection inside a transaction", async () => {
    // The adapter throws on any root-handle call made while a transaction is
    // open, so a clean run is the proof.
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    expect((await send(SNAPSHOT_PART_1_VECTOR)).code).toBe("snapshot_adopted");
    expect(inTransaction).toBe(false);
  });

  it("keeps member labels out of the run ledger", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    expect((await send(SNAPSHOT_PART_1_VECTOR)).code).toBe("snapshot_adopted");
    const rows = await db.query<Record<string, unknown>>(
      `SELECT * FROM worship_firebase_sync_runs WHERE source = $1`,
      [WORSHIP_SYNC_SOURCE],
    );
    const serialized = JSON.stringify(rows.rows);
    for (const label of MEMBER_LABELS) {
      expect(serialized).not.toContain(label);
    }
    expect(serialized).not.toContain(TEST_KEY_SECRET);
    expect(serialized).not.toContain("v1=");
  });

  it("returns a privacy-safe status snapshot", async () => {
    expect((await send(SNAPSHOT_PART_0_VECTOR)).code).toBe("part_staged");
    expect((await send(SNAPSHOT_PART_1_VECTOR)).code).toBe("snapshot_adopted");
    const status = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, adapter(db));
    expect(status).toEqual({
      source: WORSHIP_SYNC_SOURCE,
      lastAdoptedSequence: 43,
      lastAdoptedMode: "snapshot_part",
      lastSnapshotId: "snap-2026-09-05-weekend",
      lastFullSha256: "e7324a2ac7ded131b4d502dff6841ea4ebd022f753c284c709a2950119a24da3",
      lastAdoptedAtMs: 1788172800123,
      serviceCount: 2,
      stagedPartCount: 0,
      openUnresolvedCount: 0,
      // Section 8B added these two. Firebase still owns the schedule.
      authoritativeSource: "firebase",
      authorityRevision: 0,
    });
    expect(JSON.stringify(status)).not.toContain("Avery");
  });
});

describe("the internal route", () => {
  /**
   * The route reads its own clock and its own key ring, so the header timestamp
   * here is the real one rather than the contract's fixture stamp.
   */
  function requestFor(
    body: string,
    init: { cookie?: string; signature?: string } = {},
  ): NextRequest {
    const raw = bytesOf(body);
    const timestamp = String(Date.now());
    const headers = new Headers({
      "content-type": "application/json",
      "content-length": String(raw.byteLength),
      "x-lv-zion-sync-timestamp": timestamp,
      "x-lv-zion-sync-key-id": TEST_KEY_ID,
      "x-lv-zion-sync-signature":
        init.signature ?? worshipSyncSignature(raw, timestamp, TEST_KEY_SECRET),
    });
    if (init.cookie) headers.set("cookie", init.cookie);
    // The body goes in as the JSON text. Every fixture here is ASCII, so its
    // UTF-8 bytes are the exact bytes `raw` signed.
    return new NextRequest("https://lvzion.vercel.app/api/internal/worship-firebase-sync", {
      method: "POST",
      headers,
      body,
    });
  }

  it("refuses an ordinary member session with 401 and no-store", async () => {
    const response = await POST(
      requestFor(EVENT_UPSERT_VECTOR, {
        cookie: "__Host-lv_zion_session=fictional-session-token",
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(await projection()).toHaveLength(0);
  });

  it("refuses an invalid signature with 401 and no-store", async () => {
    const response = await POST(
      requestFor(EVENT_UPSERT_VECTOR, { signature: `v1=${"0".repeat(64)}` }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await projection()).toHaveLength(0);
  });

  it("sets no-store on a successful run and returns only a log-safe body", async () => {
    process.env.LV_ZION_WORSHIP_SYNC_KEYS = JSON.stringify({ [TEST_KEY_ID]: TEST_KEY_SECRET });
    try {
      const response = await POST(requestFor(EVENT_UPSERT_VECTOR));
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toEqual({ ok: true, code: "event_adopted" });
      expect((await projection()).map((row) => row.service_id)).toEqual(["svc-2026-09-05-am"]);
    } finally {
      delete process.env.LV_ZION_WORSHIP_SYNC_KEYS;
    }
  });
});

// ---------------------------------------------------------------------------
// Section 8B: the receiver after the authority moves to Vercel
// ---------------------------------------------------------------------------

describe("post-transition authority", () => {
  it("refuses an event once Vercel owns the schedule, and touches nothing", async () => {
    // Adopt one event while Firebase is still authoritative, so there is a
    // projection and a sequence for the refusal to leave alone.
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    expect(await lastAdoptedSequence()).toBe(42);
    const projectionBefore = await projection();
    const ledgerBefore = await ledgerRows();

    await setAuthoritativeSource("vercel");

    const result = await send(
      eventBody({ sequence: 43, operation: "upsert", service: service({ id: "svc-after-cutover" }) }),
    );
    expect(result.status).toBe(409);
    expect(result.code).toBe("authority_transferred");

    // The projection and the sequence state are exactly as they were.
    expect(await projection()).toEqual(projectionBefore);
    expect(await lastAdoptedSequence()).toBe(42);

    // The ledger gained exactly one row, and it names the refusal.
    const ledgerAfter = await ledgerRows();
    expect(ledgerAfter).toHaveLength(ledgerBefore.length + 1);
    const refusal = ledgerAfter.at(-1);
    expect(refusal?.status).toBe(409);
    expect(refusal?.outcome).toBe("rejected_authority");
    expect(refusal?.accepted).toBe(false);
    expect(refusal?.repeated).toBe(false);
    expect(refusal?.tombstone).toBe(false);
  });

  it("refuses a snapshot part without staging it", async () => {
    await setAuthoritativeSource("vercel");
    const [first] = snapshotBodies({
      sequence: 60,
      snapshotId: "snap-after-cutover",
      parts: [[service({ id: "svc-p0" })], [service({ id: "svc-p1" })]],
    });
    const result = await send(first);
    expect(result.status).toBe(409);
    expect(result.code).toBe("authority_transferred");
    expect(await stagedParts()).toEqual([]);
    expect(await projection()).toHaveLength(0);
    expect((await ledgerRows()).at(-1)?.outcome).toBe("rejected_authority");
  });

  it("resumes normally if the authority is rolled back to Firebase", async () => {
    await setAuthoritativeSource("vercel");
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(409);
    await setAuthoritativeSource("firebase");
    expect((await send(EVENT_UPSERT_VECTOR)).status).toBe(200);
    expect(await lastAdoptedSequence()).toBe(42);
  });

  it("reports the authoritative source and revision in the status snapshot", async () => {
    const before = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, adapter(db));
    expect(before.authoritativeSource).toBe("firebase");
    expect(before.authorityRevision).toBe(0);

    await setAuthoritativeSource("vercel");
    const after = await getWorshipFirebaseSyncStatus(WORSHIP_SYNC_SOURCE, adapter(db));
    expect(after.authoritativeSource).toBe("vercel");
    expect(after.authorityRevision).toBe(1);
    // The rest of the snapshot is unchanged by the authority move.
    expect(after.lastAdoptedSequence).toBe(before.lastAdoptedSequence);
    expect(after.stagedPartCount).toBe(before.stagedPartCount);
    expect(after.openUnresolvedCount).toBe(before.openUnresolvedCount);
  });
});
