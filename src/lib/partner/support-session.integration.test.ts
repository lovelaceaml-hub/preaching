import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { hashPartnerToken } from "./account-contracts";
import {
  mutateAdminAccountLifecycle,
  setAdminLifecycleNoticeBoundaryForTests,
} from "./admin-accounts";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import {
  isSupportModeEnabled,
  SUPPORT_MODE_FLAG,
  SUPPORT_SESSION_POLICY,
  SUPPORT_SESSION_SCOPE_KEY,
} from "./support-session-policy";
import {
  ensureSupportModeEnabled,
  exitSupportSession,
  getSupportSessionContext,
  startSupportSession,
  supportMemberActivity,
  supportMemberHome,
  supportModuleAccessExplanation,
  supportRoomsMemberView,
  supportWorshipMemberView,
} from "./support-session";
import type { PartnerActor } from "./types";

// Fictional fixtures only. No real member ids, names, or contact data appear
// in this file.

const adminId = "usr_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
const admin2Id = "usr_a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2";
const admin3Id = "usr_a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3";
const memberId = "usr_b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1";
const member2Id = "usr_b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2";
const member3Id = "usr_b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3";
const member4Id = "usr_b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4b4";
const coordinatorId = "usr_c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1";
const adminSessionId = "ses_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
const admin2SessionId = "ses_a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2";
const admin3SessionId = "ses_a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3";
const adminRoleId = "gra_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
const admin2RoleId = "gra_a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2";
const admin3RoleId = "gra_a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3";
const overseerRoleId = "gra_c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1";
const ageGroupId = "agp_d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1";
const groupId = "grp_d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2";
const membershipId = "mem_d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3";

type QueryClient = Pick<PGlite, "query"> | Transaction;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGlitePartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(private readonly client: QueryClient, private readonly root: PGlite) {}

  async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.query<T>(numbered(query), params)).rows;
  }

  async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    const result = await this.client.query(numbered(query), params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGlitePartnerSql(tx, this.root)));
  }
}

type RecordedCall = Readonly<{ method: "all" | "get" | "run"; query: string; params: unknown[] }>;

/**
 * Records the exact query order while delegating to the real handle, and counts
 * how many times a transaction is opened. A nested pool acquisition would show
 * here as a second transaction opened before the first returned.
 */
class RecordingPartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly inner: PartnerSql,
    private readonly calls: RecordedCall[],
    private readonly state: { opened: number; concurrent: number; maxConcurrent: number },
  ) {}

  async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    this.calls.push({ method: "all", query, params });
    return this.inner.all<T>(query, params);
  }

  async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    this.calls.push({ method: "get", query, params });
    return this.inner.get<T>(query, params);
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.calls.push({ method: "run", query, params });
    return this.inner.run(query, params);
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    this.state.opened += 1;
    this.state.concurrent += 1;
    this.state.maxConcurrent = Math.max(this.state.maxConcurrent, this.state.concurrent);
    try {
      return await this.inner.transaction((tx) =>
        work(new RecordingPartnerSql(tx, this.calls, this.state)));
    } finally {
      this.state.concurrent -= 1;
    }
  }
}

function adminActor(overrides: Partial<{ sessionId: string; userId: string; isAppAdmin: boolean }> = {}): PartnerActor {
  return {
    sessionId: overrides.sessionId ?? adminSessionId,
    user: {
      id: overrides.userId ?? adminId,
      displayName: "Fictional Administrator",
      username: null,
      memberTitle: null,
      language: "en",
      active: true,
    },
    memberships: [],
    modules: { worship: true, rooms: true },
    isAppAdmin: overrides.isAppAdmin ?? true,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {},
  } as unknown as PartnerActor;
}

describe.sequential("support session security foundation", () => {
  let database: PGlite | undefined;

  async function rows<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    const result = await database?.query<T>(query, params);
    return result?.rows ?? [];
  }

  async function one<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await rows<T>(query, params))[0];
  }

  async function count(query: string, params: unknown[] = []): Promise<number> {
    const row = await one<{ count: string }>(query, params);
    return Number(row?.count ?? -1);
  }

  /** Roll every ledger row for this actor and subject back in time. */
  async function backdateStartAttempts(actorUserId: string, subjectUserId: string, milliseconds: number): Promise<void> {
    await database?.exec(
      "ALTER TABLE partner_support_session_start_attempts DISABLE TRIGGER trg_partner_support_start_attempt_guard;",
    );
    await database?.query(
      `UPDATE partner_support_session_start_attempts
          SET created_at = created_at - ($3::BIGINT * INTERVAL '1 millisecond')
        WHERE actor_user_id = $1 AND subject_user_id = $2`,
      [actorUserId, subjectUserId, milliseconds],
    );
    await database?.exec(
      "ALTER TABLE partner_support_session_start_attempts ENABLE TRIGGER trg_partner_support_start_attempt_guard;",
    );
  }

  async function clearSupportState(): Promise<void> {
    await database?.exec(`
      ALTER TABLE partner_support_session_events DISABLE TRIGGER trg_partner_support_event_guard;
      ALTER TABLE partner_support_session_start_attempts DISABLE TRIGGER trg_partner_support_start_attempt_guard;
      ALTER TABLE partner_support_session_activity DISABLE TRIGGER trg_partner_support_session_activity_guard;
      ALTER TABLE partner_support_sessions DISABLE TRIGGER trg_partner_support_session_guard;
      DELETE FROM partner_support_session_events;
      DELETE FROM partner_support_session_start_attempts;
      DELETE FROM partner_support_session_activity;
      DELETE FROM partner_support_sessions;
      ALTER TABLE partner_support_session_events ENABLE TRIGGER trg_partner_support_event_guard;
      ALTER TABLE partner_support_session_start_attempts ENABLE TRIGGER trg_partner_support_start_attempt_guard;
      ALTER TABLE partner_support_session_activity ENABLE TRIGGER trg_partner_support_session_activity_guard;
      ALTER TABLE partner_support_sessions ENABLE TRIGGER trg_partner_support_session_guard;
      DELETE FROM partner_mutation_requests;
    `);
  }

  let keyCounter = 0;
  function nextKey(prefix: string): string {
    keyCounter += 1;
    return `${prefix}-support-key-${keyCounter}`;
  }

  async function start(
    subjectUserId: string,
    overrides: Partial<{ actor: PartnerActor; reason: string; category: string; revision: number; key: string }> = {},
  ) {
    const actor = overrides.actor ?? adminActor();
    const revision = overrides.revision ?? Number(
      (await one<{ account_revision: string }>(
        "SELECT account_revision FROM partner_profiles WHERE id = $1", [subjectUserId],
      ))?.account_revision ?? 1,
    );
    return startSupportSession(
      actor,
      {
        accountId: subjectUserId,
        expectedTargetRevision: revision,
        reason: overrides.reason ?? "Fictional member cannot open the Worship page",
        reasonCategory: overrides.category ?? "module_access",
      },
      overrides.key ?? nextKey("start"),
    );
  }

  beforeAll(async () => {
    process.env[SUPPORT_MODE_FLAG] = "true";
    database = new PGlite();
    const directory = path.join(process.cwd(), "migrations", "partner");
    const files = (await readdir(directory))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort();
    // All three browser-facing Supabase roles exist, so every REVOKE branch in
    // the migrations actually runs and the access boundary is real, not skipped.
    await database.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
    `);
    await database.exec(`
      CREATE TABLE clusters (
        id INTEGER PRIMARY KEY, region TEXT NOT NULL, name TEXT NOT NULL,
        cross_streets TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
        sort INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE locations (
        id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES clusters(id),
        name TEXT NOT NULL, chain TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'grocery',
        address TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE,
        traffic INTEGER NOT NULL DEFAULT 2
      );
      INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Support test');
      INSERT INTO locations(id, cluster_id, name, address) VALUES (1, 1, 'Support test location', '3 Test Street');
    `);
    for (const file of files) await database.exec(await readFile(path.join(directory, file), "utf8"));
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, active, lifecycle_state, created_at, updated_at)
      VALUES
        ('${adminId}', 'Fictional Administrator', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${admin2Id}', 'Fictional Second Administrator', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${admin3Id}', 'Fictional Third Administrator', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${memberId}', 'Fictional Member One', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${member2Id}', 'Fictional Member Two', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${member3Id}', 'Fictional Member Three', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${member4Id}', 'Fictional Member Four', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${coordinatorId}', 'Fictional Coordinator', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
      VALUES
        ('${adminRoleId}', '${adminId}', 'app_admin', CURRENT_TIMESTAMP, '${adminId}', 'Support test'),
        ('${admin2RoleId}', '${admin2Id}', 'app_admin', CURRENT_TIMESTAMP, '${adminId}', 'Support test'),
        ('${admin3RoleId}', '${admin3Id}', 'app_admin', CURRENT_TIMESTAMP, '${adminId}', 'Support test'),
        ('${overseerRoleId}', '${coordinatorId}', 'overseer', CURRENT_TIMESTAMP, '${adminId}', 'Support test');
      INSERT INTO partner_password_credentials(user_id, password_salt, password_hash, algorithm)
      VALUES
        ('${adminId}', decode(repeat('61', 16), 'hex'), decode(repeat('62', 64), 'hex'), 'scrypt-v1'),
        ('${admin2Id}', decode(repeat('63', 16), 'hex'), decode(repeat('64', 64), 'hex'), 'scrypt-v1'),
        ('${admin3Id}', decode(repeat('65', 16), 'hex'), decode(repeat('66', 64), 'hex'), 'scrypt-v1');
      INSERT INTO partner_age_groups(id, name, created_at, updated_at)
      VALUES ('${ageGroupId}', 'Fictional Age Group', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_groups(id, age_group_id, name, created_at, updated_at)
      VALUES ('${groupId}', '${ageGroupId}', 'Fictional Group', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, unit_id, active, started_at)
      VALUES ('${membershipId}', '${memberId}', 'member', '${ageGroupId}', '${groupId}', NULL, 1, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
      SELECT '${adminSessionId}', decode(repeat('51', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${adminId}';
      INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
      SELECT '${admin2SessionId}', decode(repeat('53', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${admin2Id}';
      INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
      SELECT '${admin3SessionId}', decode(repeat('57', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${admin3Id}';
      INSERT INTO rooms_reservations
        (id, owner_user_id, display_name_snapshot, booking_date, starts_at, ends_at,
         original_ends_at, requested_resource_types, purpose, status, source)
      VALUES
        ('rsv_support_one', '${memberId}', 'Fictional Member One',
         (((CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE + 1)),
         ((((CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE + 1) + TIME '10:00')
            AT TIME ZONE 'America/Los_Angeles'),
         ((((CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE + 1) + TIME '11:00')
            AT TIME ZONE 'America/Los_Angeles'),
         ((((CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE + 1) + TIME '11:00')
            AT TIME ZONE 'America/Los_Angeles'),
         ARRAY['room'], 'study-member', 'confirmed', 'member');
    `);
    setPartnerDbForTests(new PGlitePartnerSql(database, database));
  }, 60_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    delete process.env[SUPPORT_MODE_FLAG];
    await database?.close();
  });

  beforeEach(async () => {
    process.env[SUPPORT_MODE_FLAG] = "true";
    await clearSupportState();
  });

  // -------------------------------------------------------------------------

  it("starts atomically, stores only a token hash, and creates member activity and audit together", async () => {
    const state = { opened: 0, concurrent: 0, maxConcurrent: 0 };
    const calls: RecordedCall[] = [];
    setPartnerDbForTests(new RecordingPartnerSql(
      new PGlitePartnerSql(database as PGlite, database as PGlite), calls, state,
    ));
    const result = await start(memberId);
    setPartnerDbForTests(new PGlitePartnerSql(database as PGlite, database as PGlite));

    expect(result.status).toBe(201);
    expect(result.replay).toBe(false);
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // One transaction, never a nested acquisition, and every statement inside it.
    expect(state.opened).toBe(1);
    expect(state.maxConcurrent).toBe(1);
    expect(calls.some((call) => call.query.includes("pg_advisory_xact_lock"))).toBe(true);

    const session = await one<Record<string, unknown>>(
      "SELECT * FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    );
    expect(session).toBeDefined();
    // Hash only: the plaintext token is nowhere in the row, and the stored hash
    // is the SHA-256 of the token that was handed back.
    expect(JSON.stringify(session)).not.toContain(result.token as string);
    expect(Buffer.from(session?.token_hash as Uint8Array).equals(
      Buffer.from(hashPartnerToken(result.token as string)),
    )).toBe(true);
    expect(session?.scope_key).toBe(SUPPORT_SESSION_SCOPE_KEY);
    expect(session?.terminated_at).toBeNull();
    expect(session?.last_used_at).toBeNull();

    // The absolute expiry is exactly fifteen minutes by the database clock.
    const window = await one<{ seconds: string }>(
      "SELECT EXTRACT(EPOCH FROM (expires_at - started_at)) AS seconds FROM partner_support_sessions WHERE id = $1",
      [session?.id],
    );
    expect(Number(window?.seconds)).toBe(SUPPORT_SESSION_POLICY.absoluteTtlMs / 1000);

    // Member-visible activity exists from the first instant of the session.
    const activity = await one<Record<string, unknown>>(
      "SELECT * FROM partner_support_session_activity WHERE support_session_id = $1", [session?.id],
    );
    expect(activity).toMatchObject({
      actor_user_id: adminId,
      subject_user_id: memberId,
      reason_category: "module_access",
      reason: "Fictional member cannot open the Worship page",
    });

    // The audit carries both identities through the permanent view.
    const audit = await rows<Record<string, unknown>>(
      "SELECT * FROM partner_support_session_audit WHERE support_session_id = $1 ORDER BY event_sequence",
      [session?.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      event_type: "started",
      actor_user_id: adminId,
      subject_user_id: memberId,
      outcome: "allowed",
      route: "/api/partner/admin/support-sessions/start",
      method: "POST",
    });

    // The start ledger records exactly one successful start for the pair.
    expect(await count(
      `SELECT COUNT(*) AS count FROM partner_support_session_start_attempts
        WHERE actor_user_id = $1 AND subject_user_id = $2 AND outcome = 'succeeded'`,
      [adminId, memberId],
    )).toBe(1);
    // The token is not written into any support table anywhere.
    for (const table of [
      "partner_support_sessions", "partner_support_session_activity",
      "partner_support_session_start_attempts", "partner_support_session_events",
    ]) {
      const dump = await rows<Record<string, unknown>>(`SELECT * FROM ${table}`);
      expect(JSON.stringify(dump)).not.toContain(result.token as string);
    }
  });

  it("replays an idempotent start without issuing a second credential", async () => {
    const key = nextKey("replay");
    const first = await start(memberId, { key });
    const second = await start(memberId, { key });
    expect(first.replay).toBe(false);
    expect(second.replay).toBe(true);
    expect(first.token).toBeDefined();
    expect(second.token).toBeUndefined();
    expect(second.body).toEqual(first.body);
    expect(await count("SELECT COUNT(*) AS count FROM partner_support_sessions")).toBe(1);
  });

  it("refuses an Administrator target, rolls the start back, and records a non-consuming failure", async () => {
    await expect(start(admin2Id)).rejects.toMatchObject({
      code: "support_target_administrator",
      status: 403,
    });
    expect(await count("SELECT COUNT(*) AS count FROM partner_support_sessions")).toBe(0);
    expect(await count("SELECT COUNT(*) AS count FROM partner_support_session_activity")).toBe(0);
    expect(await count("SELECT COUNT(*) AS count FROM partner_support_session_events")).toBe(0);
    const attempt = await one<Record<string, unknown>>(
      "SELECT * FROM partner_support_session_start_attempts WHERE subject_user_id = $1", [admin2Id],
    );
    expect(attempt).toMatchObject({
      actor_user_id: adminId,
      outcome: "failed",
      failure_code: "support_target_administrator",
      support_session_id: null,
    });
    // A refusal never spends one of the five successful starts.
    expect(await count(
      `SELECT COUNT(*) AS count FROM partner_support_session_start_attempts
        WHERE actor_user_id = $1 AND subject_user_id = $2 AND outcome = 'succeeded'`,
      [adminId, admin2Id],
    )).toBe(0);
  });

  it("refuses the actor's own account and a stale target revision", async () => {
    await expect(start(adminId)).rejects.toMatchObject({ code: "support_target_self" });
    await expect(start(memberId, { revision: 99 })).rejects.toMatchObject({
      code: "stale_account",
      status: 409,
    });
    expect(await count("SELECT COUNT(*) AS count FROM partner_support_sessions")).toBe(0);
  });

  it("accepts a coordinator subject with coordinator and administrator capability stripped", async () => {
    const result = await start(coordinatorId);
    expect(result.status).toBe(201);
    const body = result.body as { subject: Record<string, unknown> };
    expect(body.subject.coordinatorCapabilityStripped).toBe(true);
    const serialized = JSON.stringify(result.body);
    for (const field of [
      "isAppAdmin", "activeGlobalRoles", "canManageAllOrganization",
      "canViewPhoneNumbers", "canViewFullAudit", "publish",
    ]) {
      expect(serialized, field).not.toContain(field);
    }
  });

  it("allows only one active support session per administrator", async () => {
    await start(memberId);
    await expect(start(member2Id)).rejects.toMatchObject({
      code: "support_session_already_active",
      status: 409,
    });
    // A second administrator is unaffected by the first administrator's session.
    const other = await start(member2Id, {
      actor: adminActor({ userId: admin2Id, sessionId: admin2SessionId }),
    });
    expect(other.status).toBe(201);
    expect(await count("SELECT COUNT(*) AS count FROM partner_support_sessions WHERE terminated_at IS NULL")).toBe(2);
  });

  it("holds a thirty-minute cooldown and five successful starts per rolling day for one pair", async () => {
    const first = await start(member3Id);
    expect(first.status).toBe(201);
    await exitSupportSession(adminActor(), first.token);

    // Inside the cooldown the same pair is refused.
    await expect(start(member3Id)).rejects.toMatchObject({
      code: "support_start_cooldown",
      status: 429,
    });
    // A different member is not affected by the cooldown on this pair.
    const other = await start(member4Id);
    await exitSupportSession(adminActor(), other.token);

    // Step past the cooldown but stay inside the rolling day.
    await backdateStartAttempts(adminId, member3Id, SUPPORT_SESSION_POLICY.cooldownMs + 60_000);
    for (let index = 2; index <= SUPPORT_SESSION_POLICY.maxSuccessfulStartsPerWindow; index += 1) {
      const next = await start(member3Id);
      expect(next.status, `start ${index}`).toBe(201);
      await exitSupportSession(adminActor(), next.token);
      await backdateStartAttempts(adminId, member3Id, SUPPORT_SESSION_POLICY.cooldownMs + 60_000);
    }
    expect(await count(
      `SELECT COUNT(*) AS count FROM partner_support_session_start_attempts
        WHERE actor_user_id = $1 AND subject_user_id = $2 AND outcome = 'succeeded'`,
      [adminId, member3Id],
    )).toBe(SUPPORT_SESSION_POLICY.maxSuccessfulStartsPerWindow);

    await expect(start(member3Id)).rejects.toMatchObject({
      code: "support_start_quota_exhausted",
      status: 429,
    });

    // Once the whole window has rolled past, the pair is available again.
    await backdateStartAttempts(adminId, member3Id, SUPPORT_SESSION_POLICY.successWindowMs + 60_000);
    const renewed = await start(member3Id);
    expect(renewed.status).toBe(201);
  }, 30_000);

  it("rate limits failed starts on their own budget without spending the success quota", async () => {
    for (let index = 0; index < SUPPORT_SESSION_POLICY.maxFailedStartsPerWindow; index += 1) {
      await expect(start(member2Id, { revision: 99 })).rejects.toMatchObject({ code: "stale_account" });
    }
    await expect(start(member2Id)).rejects.toMatchObject({
      code: "support_start_rate_limited",
      status: 429,
    });
    expect(await count(
      `SELECT COUNT(*) AS count FROM partner_support_session_start_attempts
        WHERE actor_user_id = $1 AND subject_user_id = $2 AND outcome = 'succeeded'`,
      [adminId, member2Id],
    )).toBe(0);
    // Every failure is permanently audited with both identities on the row.
    const failures = await rows<Record<string, unknown>>(
      `SELECT actor_user_id, subject_user_id, failure_code FROM partner_support_session_start_attempts
        WHERE outcome = 'failed'`,
    );
    expect(failures).toHaveLength(SUPPORT_SESSION_POLICY.maxFailedStartsPerWindow + 1);
    expect(failures.every((row) => row.actor_user_id === adminId && row.subject_user_id === member2Id)).toBe(true);
    // The ledger is append-only.
    await expect(database?.exec(
      "UPDATE partner_support_session_start_attempts SET failure_code = 'tampered';",
    )).rejects.toThrow(/append-only/);
  }, 30_000);

  it("serves each allowlisted facade with a capability-stripped projection and an audited use", async () => {
    const { token } = await start(memberId);
    const actor = adminActor();
    const responses = [
      await getSupportSessionContext(actor, token),
      await supportMemberHome(actor, token),
      await supportModuleAccessExplanation(actor, token),
      await supportWorshipMemberView(actor, token),
      await supportRoomsMemberView(actor, token),
      await supportMemberActivity(actor, token),
    ];
    for (const response of responses) {
      const serialized = JSON.stringify(response);
      expect(serialized).not.toContain("isAppAdmin");
      expect(serialized).not.toContain("canViewPhoneNumbers");
      expect(serialized).not.toContain("canManageAllOrganization");
    }
    const home = responses[1] as { home: { placements: unknown[] } };
    expect(home.home.placements).toHaveLength(1);
    const rooms = responses[4] as { rooms: { reservations: Array<{ id: string }> } };
    expect(rooms.rooms.reservations.map((entry) => entry.id)).toEqual(["rsv_support_one"]);
    const memberActivity = responses[5] as { memberVisibleActivity: { activity: unknown[] } };
    expect(memberActivity.memberVisibleActivity.activity).toHaveLength(1);

    const events = await rows<{ route: string; outcome: string; event_type: string }>(
      "SELECT route, outcome, event_type FROM partner_support_session_events ORDER BY event_sequence",
    );
    expect(events[0]).toMatchObject({ event_type: "started", outcome: "allowed" });
    expect(events.slice(1).map((event) => event.route)).toEqual([
      "/api/partner/admin/support-sessions/context",
      "/api/partner/admin/support-sessions/home",
      "/api/partner/admin/support-sessions/module-access",
      "/api/partner/admin/support-sessions/worship",
      "/api/partner/admin/support-sessions/rooms",
      "/api/partner/admin/support-sessions/activity",
    ]);
    expect(events.slice(1).every((event) => event.event_type === "used" && event.outcome === "allowed")).toBe(true);
    // Every disclosure is committed audit, and the audit never becomes editable.
    await expect(database?.exec(
      "DELETE FROM partner_support_session_events;",
    )).rejects.toThrow(/append-only/);
  });

  it("does not extend the absolute expiry when the session is used", async () => {
    const { token } = await start(memberId);
    const before = await one<{ expires_at: Date }>(
      "SELECT expires_at FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    );
    await supportMemberHome(adminActor(), token);
    await supportMemberHome(adminActor(), token);
    const after = await one<{ expires_at: Date; last_used_at: Date }>(
      "SELECT expires_at, last_used_at FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    );
    expect(after?.expires_at).toEqual(before?.expires_at);
    expect(after?.last_used_at).not.toBeNull();
    // The lifetime itself is immutable in the database, not just in code.
    await expect(database?.exec(
      "UPDATE partner_support_sessions SET expires_at = expires_at + INTERVAL '1 hour';",
    )).rejects.toThrow(/immutable/);
  });

  it("terminates and audits the session at the fifteen-minute boundary", async () => {
    const { token } = await start(memberId);
    const sessionId = (await one<{ id: string }>(
      "SELECT id FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    ))?.id;
    // Move the whole session back past its own absolute expiry, keeping the
    // database CHECK that ties expiry to start intact.
    await database?.exec(`
      ALTER TABLE partner_support_sessions DISABLE TRIGGER trg_partner_support_session_guard;
      UPDATE partner_support_sessions
         SET started_at = started_at - INTERVAL '20 minutes',
             expires_at = expires_at - INTERVAL '20 minutes';
      ALTER TABLE partner_support_sessions ENABLE TRIGGER trg_partner_support_session_guard;
    `);
    await expect(supportMemberHome(adminActor(), token)).rejects.toMatchObject({
      code: "support_session_invalid",
      status: 401,
    });
    const session = await one<{ terminated_at: Date | null; termination_reason: string }>(
      "SELECT terminated_at, termination_reason FROM partner_support_sessions WHERE id = $1", [sessionId],
    );
    expect(session?.terminated_at).not.toBeNull();
    expect(session?.termination_reason).toBe("absolute_expiry");
    const expiry = await one<{ event_type: string; outcome: string; detail_code: string; subject_user_id: string }>(
      `SELECT event_type, outcome, detail_code, subject_user_id FROM partner_support_session_audit
        WHERE support_session_id = $1 ORDER BY event_sequence DESC LIMIT 1`, [sessionId],
    );
    expect(expiry).toMatchObject({
      event_type: "expired",
      outcome: "terminated",
      detail_code: "absolute_expiry",
      subject_user_id: memberId,
    });
    // An expired session never blocks the actor's next one.
    const next = await start(member2Id);
    expect(next.status).toBe(201);
  });

  it("ends the session when the actor signs out and signs back in on a new session", async () => {
    const { token } = await start(memberId);
    // A different sign-in session, which is what a sign-out and sign-in produce.
    await database?.exec(`
      INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
      SELECT 'ses_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1b1', decode(repeat('55', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${adminId}';
    `);
    await expect(supportMemberHome(
      adminActor({ sessionId: "ses_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1b1" }),
      token,
    )).rejects.toMatchObject({ code: "support_session_invalid" });
    const session = await one<{ termination_reason: string }>(
      "SELECT termination_reason FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    );
    expect(session?.termination_reason).toBe("actor_logout");
  });

  it("ends the session when the actor loses administrator authority", async () => {
    // A disposable third administrator, because ending an appointment advances
    // that account's authentication generation for good.
    const actor = adminActor({ userId: admin3Id, sessionId: admin3SessionId });
    const { token } = await start(memberId, { actor });
    await database?.exec(
      `UPDATE partner_global_role_appointments SET ended_at = CURRENT_TIMESTAMP WHERE id = '${admin3RoleId}';`,
    );
    await expect(supportMemberHome(actor, token)).rejects.toMatchObject({
      code: "support_session_invalid",
    });
    const session = await one<{ termination_reason: string }>(
      "SELECT termination_reason FROM partner_support_sessions WHERE actor_user_id = $1", [admin3Id],
    );
    expect(["actor_authority_lost", "actor_account_lost"]).toContain(session?.termination_reason);
    const audit = await one<{ event_type: string; subject_user_id: string; detail_code: string }>(
      `SELECT event_type, subject_user_id, detail_code FROM partner_support_session_audit
        ORDER BY event_sequence DESC LIMIT 1`,
    );
    expect(audit).toMatchObject({ event_type: "terminated", subject_user_id: memberId });
  });

  it("ends the session when the target account is suspended", async () => {
    setAdminLifecycleNoticeBoundaryForTests({ enqueue: async () => undefined });
    try {
      const { token } = await start(member4Id);
      const revision = Number((await one<{ account_revision: string }>(
        "SELECT account_revision FROM partner_profiles WHERE id = $1", [member4Id],
      ))?.account_revision ?? 1);
      await mutateAdminAccountLifecycle(
        adminActor({ userId: admin2Id, sessionId: admin2SessionId }),
        member4Id,
        {
          action: "suspend",
          reason: "Fictional suspension for the support boundary test",
          expectedAccountRevision: revision,
        },
        nextKey("suspend"),
      );
      await expect(supportMemberHome(adminActor(), token)).rejects.toMatchObject({
        code: "support_target_unavailable",
        status: 409,
      });
      const session = await one<{ termination_reason: string }>(
        "SELECT termination_reason FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
      );
      expect(session?.termination_reason).toBe("target_suspended");
      const audit = await one<{ subject_user_id: string; event_type: string }>(
        `SELECT subject_user_id, event_type FROM partner_support_session_audit
          ORDER BY event_sequence DESC LIMIT 1`,
      );
      expect(audit).toMatchObject({ subject_user_id: member4Id, event_type: "terminated" });
    } finally {
      setAdminLifecycleNoticeBoundaryForTests(null);
    }
  }, 30_000);

  it("ends the session when the target account enters a transfer freeze", async () => {
    const { token } = await start(member2Id);
    // Freezing an account is normally only reachable through
    // partner_internal.freeze_transfer_source inside a real transfer context,
    // and setting the flag directly cascades into a profile write that the 045
    // guard then refuses. The guard is lifted for exactly this fixture move so
    // the test can observe the frozen state the guard is meant to produce.
    await database?.exec(`
      ALTER TABLE partner_profiles DISABLE TRIGGER trg_partner_transfer_source_freeze;
      UPDATE partner_profiles SET transfer_in_progress = TRUE WHERE id = '${member2Id}';
      ALTER TABLE partner_profiles ENABLE TRIGGER trg_partner_transfer_source_freeze;
    `);
    try {
      await expect(supportMemberHome(adminActor(), token)).rejects.toMatchObject({
        code: "support_target_unavailable",
      });
      // The termination and its audit are still writable while the subject is
      // frozen, because neither row repeats the subject profile id.
      const session = await one<{ termination_reason: string }>(
        "SELECT termination_reason FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
      );
      expect(session?.termination_reason).toBe("target_transfer_freeze");
      const audit = await one<{ subject_user_id: string; detail_code: string }>(
        `SELECT subject_user_id, detail_code FROM partner_support_session_audit
          ORDER BY event_sequence DESC LIMIT 1`,
      );
      expect(audit).toMatchObject({
        subject_user_id: member2Id,
        detail_code: "target_transfer_freeze",
      });
      // A frozen member can never become a new support subject either.
      await expect(start(member2Id)).rejects.toMatchObject({ code: "support_target_frozen" });
    } finally {
      // Clearing the flag is itself a write naming a frozen account, which the
      // 045 guard refuses outside a real transfer context, so the guard is
      // lifted for exactly this fixture reset.
      await database?.exec(`
        ALTER TABLE partner_profiles DISABLE TRIGGER trg_partner_transfer_source_freeze;
        UPDATE partner_profiles SET transfer_in_progress = FALSE WHERE id = '${member2Id}';
        ALTER TABLE partner_profiles ENABLE TRIGGER trg_partner_transfer_source_freeze;
      `);
    }
  });

  it("audits and refuses a path outside the allowlist without disclosing anything", async () => {
    const { token } = await start(memberId);
    const { withSupportSession } = await import("./support-session");
    await expect(withSupportSession(
      adminActor(),
      token,
      { path: "/api/partner/admin/accounts", method: "GET" },
      async () => "must not run",
    )).rejects.toMatchObject({ code: "support_path_denied", status: 403 });
    const denial = await one<{ outcome: string; detail_code: string; route: string; subject_user_id: string }>(
      `SELECT outcome, detail_code, route, subject_user_id FROM partner_support_session_audit
        ORDER BY event_sequence DESC LIMIT 1`,
    );
    expect(denial).toMatchObject({
      outcome: "denied",
      detail_code: "path_denied",
      route: "/api/partner/admin/accounts",
      subject_user_id: memberId,
    });
    // A denial never terminates a healthy session, so the administrator can
    // still use the pages that are in scope.
    const session = await one<{ terminated_at: Date | null }>(
      "SELECT terminated_at FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    );
    expect(session?.terminated_at).toBeNull();
  });

  it("refuses a credential presented by a different administrator without touching the session", async () => {
    const { token } = await start(memberId);
    await expect(supportMemberHome(
      adminActor({ userId: admin2Id, sessionId: admin2SessionId }),
      token,
    )).rejects.toMatchObject({ code: "support_session_invalid" });
    const session = await one<{ terminated_at: Date | null }>(
      "SELECT terminated_at FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    );
    expect(session?.terminated_at).toBeNull();
  });

  it("refuses a missing, unknown, or already ended credential", async () => {
    const actor = adminActor();
    await expect(supportMemberHome(actor, undefined)).rejects.toMatchObject({
      code: "support_session_invalid",
      status: 401,
    });
    await expect(supportMemberHome(actor, "not-a-real-support-token")).rejects.toMatchObject({
      code: "support_session_invalid",
    });
    const { token } = await start(memberId);
    await exitSupportSession(actor, token);
    await expect(supportMemberHome(actor, token)).rejects.toMatchObject({
      code: "support_session_invalid",
    });
  });

  it("ends the session on an explicit exit and records it once", async () => {
    const { token } = await start(memberId);
    const body = await exitSupportSession(adminActor(), token) as { ended: boolean };
    expect(body.ended).toBe(true);
    const session = await one<{ terminated_at: Date | null; termination_reason: string }>(
      "SELECT terminated_at, termination_reason FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    );
    expect(session?.terminated_at).not.toBeNull();
    expect(session?.termination_reason).toBe("explicit_exit");
    // A termination is written once and never rewritten.
    await expect(database?.exec(
      "UPDATE partner_support_sessions SET termination_reason = 'superseded';",
    )).rejects.toThrow(/written once/);
    const audit = await rows<{ event_type: string; detail_code: string }>(
      "SELECT event_type, detail_code FROM partner_support_session_events ORDER BY event_sequence",
    );
    expect(audit.at(-1)).toMatchObject({ event_type: "terminated", detail_code: "explicit_exit" });
    // Exiting frees the one active slot immediately.
    expect((await start(member2Id)).status).toBe(201);
  });

  it("returns 404 before any read while support mode is off, and terminates live sessions on disable", async () => {
    const { token } = await start(memberId);
    const sessionId = (await one<{ id: string }>(
      "SELECT id FROM partner_support_sessions WHERE actor_user_id = $1", [adminId],
    ))?.id;
    process.env[SUPPORT_MODE_FLAG] = "false";

    // The gate every support route runs first: it answers "off" and, on the way
    // there, ends the live session before any 404 is returned.
    expect(await ensureSupportModeEnabled()).toBe(false);
    const disabled = await one<{ terminated_at: Date | null; termination_reason: string }>(
      "SELECT terminated_at, termination_reason FROM partner_support_sessions WHERE id = $1", [sessionId],
    );
    expect(disabled?.terminated_at).not.toBeNull();
    expect(disabled?.termination_reason).toBe("support_mode_disabled");
    const disableAudit = await one<{ event_type: string; detail_code: string; subject_user_id: string }>(
      `SELECT event_type, detail_code, subject_user_id FROM partner_support_session_audit
        WHERE support_session_id = $1 ORDER BY event_sequence DESC LIMIT 1`, [sessionId],
    );
    expect(disableAudit).toMatchObject({
      event_type: "terminated",
      detail_code: "support_mode_disabled",
      subject_user_id: memberId,
    });
    // Idempotent and cheap once settled: a second pass changes nothing.
    expect(await ensureSupportModeEnabled()).toBe(false);
    expect(await count(
      `SELECT COUNT(*) AS count FROM partner_support_session_events
        WHERE support_session_id = $1 AND detail_code = 'support_mode_disabled'`, [sessionId],
    )).toBe(1);
    const actor = adminActor();
    for (const call of [
      () => supportMemberHome(actor, token),
      () => supportWorshipMemberView(actor, token),
      () => supportRoomsMemberView(actor, token),
      () => supportModuleAccessExplanation(actor, token),
      () => supportMemberActivity(actor, token),
      () => getSupportSessionContext(actor, token),
      () => exitSupportSession(actor, token),
      () => start(memberId),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: "not_found", status: 404 });
    }
    // Turning the flag back on never resurrects a terminated session.
    process.env[SUPPORT_MODE_FLAG] = "true";
    expect(await ensureSupportModeEnabled()).toBe(true);
    const session = await one<{ termination_reason: string; terminated_at: Date | null }>(
      "SELECT termination_reason, terminated_at FROM partner_support_sessions WHERE id = $1", [sessionId],
    );
    expect(session?.terminated_at).not.toBeNull();
    expect(session?.termination_reason).toBe("support_mode_disabled");
    await expect(supportMemberHome(actor, token)).rejects.toMatchObject({
      code: "support_session_invalid",
    });
    // The freed slot is usable again, with a brand new credential.
    const restarted = await start(member2Id);
    expect(restarted.status).toBe(201);
    expect(restarted.token).not.toBe(token);
  });

  it("locks every support table away from the browser-facing Supabase roles", async () => {
    const supportTables = [
      "partner_support_sessions", "partner_support_session_activity",
      "partner_support_session_start_attempts", "partner_support_session_events",
    ];
    const security = await rows<{ name: string; rls_enabled: boolean }>(
      `SELECT c.relname AS name, c.relrowsecurity AS rls_enabled
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1)`,
      [supportTables],
    );
    expect(security).toHaveLength(4);
    expect(security.every((row) => row.rls_enabled)).toBe(true);
    expect(await count(
      `SELECT COUNT(*) AS count FROM pg_policies
        WHERE schemaname = 'public' AND tablename = ANY($1)`, [supportTables],
    )).toBe(0);

    // No grant survives for PUBLIC or any browser-facing role, on the four
    // tables or on the audit view.
    const named = [...supportTables, "partner_support_session_audit"];
    expect(await count(
      `SELECT COUNT(*) AS count FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND table_name = ANY($1)
          AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')`, [named],
    )).toBe(0);
    const tablePrivileges = await rows<{ role_name: string; privileged: boolean }>(
      `SELECT roles.role_name,
              bool_or(has_table_privilege(roles.role_name, 'public.' || tables.table_name, privilege)) AS privileged
         FROM (VALUES ('anon'::name), ('authenticated'::name), ('service_role'::name)) roles(role_name)
         CROSS JOIN unnest($1::TEXT[]) AS tables(table_name)
         CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p(privilege)
        GROUP BY roles.role_name ORDER BY roles.role_name`,
      [named],
    );
    expect(tablePrivileges.map((row) => row.role_name)).toEqual(["anon", "authenticated", "service_role"]);
    expect(tablePrivileges.every((row) => row.privileged === false)).toBe(true);

    // And no EXECUTE survives on any support guard function either.
    const functionPrivileges = await rows<{ role_name: string; can_execute: boolean }>(
      `SELECT roles.role_name,
              bool_or(has_function_privilege(roles.role_name, signature, 'EXECUTE')) AS can_execute
         FROM (VALUES ('anon'::name), ('authenticated'::name), ('service_role'::name)) roles(role_name)
         CROSS JOIN unnest(ARRAY[
           'partner_internal.assert_support_subject_eligible(text)',
           'partner_internal.support_session_activity_guard()',
           'public.partner_support_session_append_only_guard()',
           'public.partner_support_session_guard()'
         ]) AS f(signature)
        GROUP BY roles.role_name ORDER BY roles.role_name`,
    );
    expect(functionPrivileges).toHaveLength(3);
    expect(functionPrivileges.every((row) => row.can_execute === false)).toBe(true);
  });

  it("fails closed on the compatibility database instead of opening support mode", async () => {
    setPartnerDbForTests({
      dialect: "sqlite",
      async all() { return []; },
      async get() { return undefined; },
      async run() { return { changes: 0 }; },
      async transaction<T>(work: (tx: PartnerSql) => Promise<T>) { return work(this as PartnerSql); },
    } as PartnerSql);
    try {
      await expect(start(memberId)).rejects.toMatchObject({
        code: "support_sessions_unavailable",
        status: 503,
      });
      await expect(supportMemberHome(adminActor(), "any")).rejects.toMatchObject({
        code: "support_sessions_unavailable",
        status: 503,
      });
    } finally {
      setPartnerDbForTests(new PGlitePartnerSql(database as PGlite, database as PGlite));
    }
  });

  it("keeps the database itself refusing an ineligible support subject", async () => {
    // Defence in depth: even a direct insert that bypasses the domain module is
    // refused by partner_internal.assert_support_subject_eligible.
    await database?.exec(`
      INSERT INTO partner_support_sessions
        (id, actor_user_id, actor_session_id, token_hash, scope_key,
         request_fingerprint_hash, started_at, expires_at)
      VALUES ('sup_${"f".repeat(32)}', '${adminId}', '${adminSessionId}',
              decode(repeat('7a', 32), 'hex'), 'member_read_only_v1',
              decode(repeat('7b', 32), 'hex'), CURRENT_TIMESTAMP,
              CURRENT_TIMESTAMP + INTERVAL '15 minutes');
    `);
    await expect(database?.exec(`
      INSERT INTO partner_support_session_activity
        (id, support_session_id, actor_user_id, subject_user_id, reason_category,
         reason, scope_key, started_at, expires_at)
      VALUES ('sac_${"f".repeat(32)}', 'sup_${"f".repeat(32)}', '${adminId}', '${admin2Id}',
              'other', 'Direct insert must be refused', 'member_read_only_v1',
              CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '15 minutes');
    `)).rejects.toThrow(/never targets an Administrator account/);
    // And a second live session for the same administrator cannot exist at all.
    await expect(database?.exec(`
      INSERT INTO partner_support_sessions
        (id, actor_user_id, actor_session_id, token_hash, scope_key,
         request_fingerprint_hash, started_at, expires_at)
      VALUES ('sup_${"e".repeat(32)}', '${adminId}', '${adminSessionId}',
              decode(repeat('7c', 32), 'hex'), 'member_read_only_v1',
              decode(repeat('7d', 32), 'hex'), CURRENT_TIMESTAMP,
              CURRENT_TIMESTAMP + INTERVAL '15 minutes');
    `)).rejects.toThrow(/uniq_partner_support_session_active|duplicate key/);
  });
});

describe("support session route boundary", () => {
  const memberActor = {
    sessionId: "ses_route_support_member",
    sessionExpiresAt: "2099-01-01T00:00:00.000Z",
    user: { id: "usr_route_support_member" },
    memberships: [],
    modules: { worship: false, rooms: false },
    isAppAdmin: false,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {},
  };
  let actorFromSessionToken: ReturnType<typeof vi.fn>;
  let renewSessionIfNeeded: ReturnType<typeof vi.fn>;
  let privatePilotActorForRequest: ReturnType<typeof vi.fn>;
  let beginIdempotentMutation: ReturnType<typeof vi.fn>;
  let ensureSupportMode: ReturnType<typeof vi.fn>;
  let domain: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    vi.resetModules();
    process.env[SUPPORT_MODE_FLAG] = "true";
    actorFromSessionToken = vi.fn(async (token?: string) => (token ? memberActor : null));
    renewSessionIfNeeded = vi.fn(async () => undefined);
    privatePilotActorForRequest = vi.fn(async () => null);
    beginIdempotentMutation = vi.fn(async () => ({ kind: "reserved", id: "unexpected" }));
    // The real gate's contract without a database: report the flag, and stand
    // in for the flag-off termination sweep.
    ensureSupportMode = vi.fn(async () => isSupportModeEnabled());
    domain = {
      startSupportSession: vi.fn(async () => ({
        body: { session: { id: "sup_x" } },
        status: 201,
        replay: false,
        token: "fictional-support-token",
        expiresAt: "2099-01-01T00:15:00.000Z",
      })),
      getSupportSessionContext: vi.fn(async () => ({ session: { id: "sup_x" } })),
      exitSupportSession: vi.fn(async () => ({ ended: true })),
      supportMemberHome: vi.fn(async () => ({ home: {} })),
      supportWorshipMemberView: vi.fn(async () => ({ worship: {} })),
      supportRoomsMemberView: vi.fn(async () => ({ rooms: {} })),
      supportModuleAccessExplanation: vi.fn(async () => ({ moduleAccess: {} })),
      supportMemberActivity: vi.fn(async () => ({ memberVisibleActivity: {} })),
    };
    vi.doMock("./service", () => ({ actorFromSessionToken, renewSessionIfNeeded }));
    vi.doMock("./private-pilot", () => ({
      privatePilotActorForRequest,
      PRIVATE_PILOT_SESSION_ID: "ses_private_pilot",
    }));
    vi.doMock("./idempotency", () => ({
      beginIdempotentMutation,
      completeIdempotentMutation: vi.fn(async () => undefined),
      failIdempotentMutation: vi.fn(async () => undefined),
    }));
    vi.doMock("./support-session", () => ({ ...domain, ensureSupportModeEnabled: ensureSupportMode }));
  });

  afterEach(() => {
    vi.doUnmock("./service");
    vi.doUnmock("./private-pilot");
    vi.doUnmock("./idempotency");
    vi.doUnmock("./support-session");
    delete process.env[SUPPORT_MODE_FLAG];
    vi.resetModules();
  });

  const ROUTE_MODULES: Record<string, () => Promise<{
    GET?: (request: NextRequest) => Promise<Response>;
    POST?: (request: NextRequest) => Promise<Response>;
  }>> = {
    start: () => import("../../app/api/partner/admin/support-sessions/start/route"),
    context: () => import("../../app/api/partner/admin/support-sessions/context/route"),
    exit: () => import("../../app/api/partner/admin/support-sessions/exit/route"),
    home: () => import("../../app/api/partner/admin/support-sessions/home/route"),
    worship: () => import("../../app/api/partner/admin/support-sessions/worship/route"),
    rooms: () => import("../../app/api/partner/admin/support-sessions/rooms/route"),
    "module-access": () => import("../../app/api/partner/admin/support-sessions/module-access/route"),
    activity: () => import("../../app/api/partner/admin/support-sessions/activity/route"),
  };

  const targets = [
    ["start", "POST", "start"],
    ["context", "GET", "context"],
    ["exit", "POST", "exit"],
    ["home", "GET", "home"],
    ["worship", "GET", "worship"],
    ["rooms", "GET", "rooms"],
    ["module-access", "GET", "module-access"],
    ["activity", "GET", "activity"],
  ] as const;

  async function invoke(segment: string, method: string, cookie: string | undefined): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "idempotency-key": "support-route-boundary-key",
    };
    if (cookie) headers.cookie = cookie;
    const request = new NextRequest(
      `https://lvzion.example/api/partner/admin/support-sessions/${segment}`,
      {
        method,
        headers,
        ...(method === "POST"
          ? { body: JSON.stringify({ accountId: "usr_x", reason: "Route boundary check" }) }
          : {}),
      },
    );
    const routeModule = await ROUTE_MODULES[segment]();
    const handler = method === "POST" ? routeModule.POST : routeModule.GET;
    if (!handler) throw new Error(`Support route ${segment} has no ${method} handler.`);
    return handler(request);
  }

  function domainCalls(): number {
    return Object.values(domain).reduce((total, mock) => total + mock.mock.calls.length, 0);
  }

  it.each(targets)("returns 401 without a current session for %s", async (segment, method) => {
    const response = await invoke(segment, method, undefined);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
    expect(actorFromSessionToken).not.toHaveBeenCalled();
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it.each(targets)("returns 401 for a legacy-cookie-only request to %s", async (segment, method) => {
    const http = await import("./http");
    const response = await invoke(segment, method, `${http.PARTNER_LEGACY_SESSION_COOKIE}=legacy-session-token`);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
    expect(actorFromSessionToken).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it.each(targets)("returns 403 for a signed-in non-administrator on %s", async (segment, method) => {
    const http = await import("./http");
    const response = await invoke(segment, method, `${http.PARTNER_SESSION_COOKIE}=current-member-token`);
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "admin_required" } });
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it.each(targets)("returns 404 with no work at all while support mode is off for %s", async (segment, method) => {
    process.env[SUPPORT_MODE_FLAG] = "false";
    const http = await import("./http");
    const response = await invoke(segment, method, `${http.PARTNER_SESSION_COOKIE}=current-admin-token`);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "not_found" } });
    expect(actorFromSessionToken).not.toHaveBeenCalled();
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
    // The gate runs first on every route, which is what ends live sessions.
    expect(ensureSupportMode).toHaveBeenCalledOnce();
  });

  it.each(targets)("passes a current administrator session through to %s with no-store", async (segment, method) => {
    actorFromSessionToken.mockResolvedValue({ ...memberActor, isAppAdmin: true });
    const http = await import("./http");
    const response = await invoke(segment, method, `${http.PARTNER_SESSION_COOKIE}=current-admin-token`);
    expect(response.status).toBeLessThan(300);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("X-Request-Id")).toBeTruthy();
    expect(domainCalls()).toBe(1);
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
  });

  it("does not accept private-pilot authority for support mode", async () => {
    privatePilotActorForRequest.mockResolvedValue({ ...memberActor, isAppAdmin: true });
    const response = await invoke("home", "GET", undefined);
    expect(response.status).toBe(401);
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it("issues the support credential only as a strict, host-only, HTTP-only cookie", async () => {
    actorFromSessionToken.mockResolvedValue({ ...memberActor, isAppAdmin: true });
    const http = await import("./http");
    const response = await invoke("start", "POST", `${http.PARTNER_SESSION_COOKIE}=current-admin-token`);
    expect(response.status).toBe(201);
    const cookie = (response as unknown as {
      cookies: { get: (name: string) => { value: string; httpOnly?: boolean; sameSite?: string; secure?: boolean; path?: string } | undefined };
    }).cookies.get("__Host-lv_zion_support");
    expect(cookie).toMatchObject({
      value: "fictional-support-token",
      httpOnly: true,
      sameSite: "strict",
      secure: true,
      path: "/",
    });
    // Never in the body, and never in the URL.
    const body = await response.json();
    expect(body).not.toHaveProperty("token");
    expect(JSON.stringify(body)).not.toContain("fictional-support-token");
    expect(response.url).not.toContain("fictional-support-token");
  });

  it("clears the support credential when the session ends", async () => {
    actorFromSessionToken.mockResolvedValue({ ...memberActor, isAppAdmin: true });
    const http = await import("./http");
    const response = await invoke("exit", "POST", `${http.PARTNER_SESSION_COOKIE}=current-admin-token`);
    const cookie = (response as unknown as {
      cookies: { get: (name: string) => { value: string } | undefined };
    }).cookies.get("__Host-lv_zion_support");
    expect(cookie?.value).toBe("");
  });

  it("clears the support credential whenever the sign-in session cookie is cleared", async () => {
    const http = await import("./http");
    const { NextResponse } = await import("next/server");
    const response = NextResponse.json({ ok: true });
    http.clearPartnerSessionCookie(response);
    expect(response.cookies.get(http.PARTNER_SUPPORT_SESSION_COOKIE)?.value).toBe("");
    expect(response.cookies.get(http.PARTNER_SESSION_COOKIE)?.value).toBe("");
  });
});
