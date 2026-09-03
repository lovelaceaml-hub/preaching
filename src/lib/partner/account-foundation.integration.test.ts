import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  beginIdempotentMutationInTransaction,
  completeIdempotentMutationInTransaction,
} from "./idempotency";
import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "./db";
import {
  decideDeletionReview,
  reactivateSuspendedAccount,
  startDeletionReview,
  suspendAccount,
  withAccountLifecycleTransaction,
} from "./account-lifecycle";
import { withPassedTransactionContext } from "./account-authority";
import { activateClaimedInvitation } from "./service";
import { activateClaimedWorshipInvitation } from "@/lib/worship/invitations";
import {
  assertPartnerOutboxEnqueueInput,
  assertPartnerOutboxPayload,
  deriveVersionedPartnerToken,
  mapEmailChangeRecord,
} from "./account-contracts";

type QueryClient = Pick<PGlite, "query"> | Transaction;
type Row = Record<string, unknown>;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGlitePartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly client: QueryClient,
    private readonly root: PGlite,
  ) {}

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.query<T>(numbered(query), params)).rows;
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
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

const IDS = {
  admin: "usr_11111111111111111111111111111111",
  backup: "usr_22222222222222222222222222222222",
  member: "usr_33333333333333333333333333333333",
  review: "usr_44444444444444444444444444444444",
  direct: "usr_55555555555555555555555555555555",
  invite: "usr_66666666666666666666666666666666",
  authority: "usr_77777777777777777777777777777777",
  worship: "usr_88888888888888888888888888888888",
  multiple: "usr_99999999999999999999999999999999",
  rollback: "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  ageGroup: "age_11111111111111111111111111111111",
  group: "grp_11111111111111111111111111111111",
  invitation: "inv_11111111111111111111111111111111",
  worshipDepartment: "dep_11111111111111111111111111111111",
  worshipInvitation: "win_11111111111111111111111111111111",
  worshipEnrollment: "wen_11111111111111111111111111111111",
  invitationEnrollment: "ens_11111111111111111111111111111111",
  conflictInvitation: "inv_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  conflictEnrollment: "ens_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  adminSession: "ses_11111111111111111111111111111111",
  memberSession: "ses_22222222222222222222222222222222",
  reviewId: "alr_11111111111111111111111111111111",
  authoritySession: "ses_44444444444444444444444444444444",
  authorityAppointment: "gra_33333333333333333333333333333333",
};

const bytes = (length: number, value: number): Uint8Array => new Uint8Array(length).fill(value);

async function applyMigrations(database: PGlite, maximumOrdinal = 44): Promise<void> {
  const directory = path.join(process.cwd(), "migrations", "partner");
  const files = (await readdir(directory))
    .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
    .sort()
    .filter((file) => Number(file.slice(0, 3)) <= maximumOrdinal);
  for (const file of files) {
    await database.exec(await readFile(path.join(directory, file), "utf8"));
  }
}

async function createDatabase(): Promise<PGlite> {
  const database = new PGlite();
  await database.exec(`
    CREATE ROLE service_role;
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
      address TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      traffic INTEGER NOT NULL DEFAULT 2
    );
    INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Fictional test cluster');
    INSERT INTO locations(id, cluster_id, name, address)
      VALUES (1, 1, 'Fictional test location', '1 Test Street');
  `);
  await applyMigrations(database);
  return database;
}

async function seedFoundation(sql: PGlitePartnerSql): Promise<void> {
  await sql.run(`
    INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
    VALUES
      (?, 'Foundation Admin', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
      (?, 'Signed Out Backup Admin', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
      (?, 'Lifecycle Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
      (?, 'Review Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
      (?, 'Direct Guard Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
      (?, 'Invitation Member', 0, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)
  `, [IDS.admin, IDS.backup, IDS.member, IDS.review, IDS.direct, IDS.invite]);
  await sql.run(`
    INSERT INTO partner_password_credentials(user_id, password_salt, password_hash)
    VALUES (?, decode(repeat('11', 16), 'hex'), decode(repeat('22', 64), 'hex')),
           (?, decode(repeat('33', 16), 'hex'), decode(repeat('44', 64), 'hex'))
  `, [IDS.admin, IDS.backup]);
  await sql.run(`
    INSERT INTO partner_global_role_appointments
      (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
    VALUES
      ('gra_11111111111111111111111111111111', ?, 'app_admin', CURRENT_TIMESTAMP, ?, 'Foundation test administrator'),
      ('gra_22222222222222222222222222222222', ?, 'app_admin', CURRENT_TIMESTAMP, ?, 'Foundation backup administrator')
  `, [IDS.admin, IDS.admin, IDS.backup, IDS.admin]);
  await sql.run(`
    INSERT INTO partner_sessions
      (id, token_hash, user_id, expires_at, created_at, last_seen_at,
       profile_lifecycle_version, auth_generation, authentication_method,
       idle_expires_at, absolute_expires_at, last_authenticated_at)
    SELECT ?, decode(repeat('51', 32), 'hex'), p.id, '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP, p.lifecycle_version, p.auth_generation, 'passkey', '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
      FROM partner_profiles p WHERE p.id = ?
  `, [IDS.adminSession, IDS.admin]);
  await sql.run(`
    INSERT INTO partner_sessions
      (id, token_hash, user_id, expires_at, created_at, last_seen_at,
       profile_lifecycle_version, auth_generation, authentication_method,
       idle_expires_at, absolute_expires_at, last_authenticated_at)
    SELECT ?, decode(repeat('52', 32), 'hex'), p.id, '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP, p.lifecycle_version, p.auth_generation, 'passkey', '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
      FROM partner_profiles p WHERE p.id = ?
  `, [IDS.memberSession, IDS.member]);
  await sql.run(`
    INSERT INTO partner_sessions
      (id, token_hash, user_id, expires_at, created_at, last_seen_at,
       profile_lifecycle_version, auth_generation, authentication_method,
       idle_expires_at, absolute_expires_at, last_authenticated_at)
    SELECT ?, decode(repeat('53', 32), 'hex'), p.id, '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP, p.lifecycle_version, p.auth_generation, 'passkey', '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
      FROM partner_profiles p WHERE p.id = ?
  `, ["ses_33333333333333333333333333333333", IDS.review]);
  await sql.run(`
    INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
      VALUES (?, 'Foundation Age Group', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
  `, [IDS.ageGroup]);
  await sql.run(`
    INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
      VALUES (?, ?, 'Foundation Group', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
  `, [IDS.group, IDS.ageGroup]);
  await sql.run(`
    INSERT INTO partner_memberships
      (id, user_id, role, age_group_id, group_id, active, started_at, created_by)
      VALUES
        ('mem_11111111111111111111111111111111', ?, 'member', ?, ?, 0,
         CURRENT_TIMESTAMP::TEXT, ?),
        ('mem_22222222222222222222222222222222', ?, 'member', ?, ?, 0,
         CURRENT_TIMESTAMP::TEXT, ?);
  `, [
    IDS.member, IDS.ageGroup, IDS.group, IDS.admin,
    IDS.invite, IDS.ageGroup, IDS.group, IDS.admin,
  ]);
  await sql.run(`
    INSERT INTO partner_invitations
      (id, token_hash, inviter_user_id, role, age_group_id, group_id, expires_at,
       accepted_by_user_id, created_at)
      VALUES (?, decode(repeat('61', 32), 'hex'), ?, 'member', ?, ?,
              '2099-01-01T00:00:00Z', ?, CURRENT_TIMESTAMP::TEXT);
  `, [IDS.invitation, IDS.admin, IDS.ageGroup, IDS.group, IDS.invite]);
  await sql.run(`
    INSERT INTO partner_restricted_enrollment_sessions
      (id, token_hash, user_id, purpose, invitation_id, created_at, expires_at)
      VALUES (?, decode(repeat('62', 32), 'hex'), ?, 'invitation', ?,
              CURRENT_TIMESTAMP, '2099-01-01T00:00:00Z');
  `, [IDS.invitationEnrollment, IDS.invite, IDS.invitation]);
}

describe.sequential("Section 4A shared account foundation", () => {
  let database: PGlite;
  let sql: PGlitePartnerSql;

  beforeAll(async () => {
    database = await createDatabase();
    sql = new PGlitePartnerSql(database, database);
    await seedFoundation(sql);
    setPartnerDbForTests(sql);
  }, 30_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    await database.close();
  });

  it("applies fresh 000 through 044 with schema version 1044 and privacy-safe columns", async () => {
    expect(await sql.get<Row>("SELECT version FROM partner_schema_migrations WHERE version = 1044")).toEqual({ version: 1044 });
    const columns = await sql.all<Row>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_name IN ('partner_account_lifecycle_events', 'partner_outbox')`,
    );
    expect(columns.some((row) => row.table_name === "partner_outbox" && row.column_name === "dedupe_hash")).toBe(true);
    expect(columns.some((row) => row.table_name === "partner_outbox" && row.column_name === "dedupe_key")).toBe(false);
    expect(columns.some((row) => row.table_name === "partner_outbox" && row.column_name === "recipient_ciphertext")).toBe(true);
    expect(columns.some((row) => row.table_name === "partner_outbox" && ["recipient", "email", "phone", "token", "message", "ip", "session_id"].includes(String(row.column_name)))).toBe(false);
    expect((await sql.get<Row>(
      `SELECT relrowsecurity FROM pg_class WHERE oid = 'partner_outbox'::regclass`,
    ))?.relrowsecurity).toBe(true);
  });

  it("upgrades a 043 database to 044 without dropping existing rows", async () => {
    const upgrade = new PGlite();
    try {
      await upgrade.exec(`
        CREATE TABLE clusters (id INTEGER PRIMARY KEY, region TEXT NOT NULL, name TEXT NOT NULL,
          cross_streets TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE locations (id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES clusters(id),
          name TEXT NOT NULL, chain TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'grocery',
          address TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE, traffic INTEGER NOT NULL DEFAULT 2);
      `);
      await applyMigrations(upgrade, 43);
      await upgrade.exec(`
        INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
          VALUES ('usr_upgrade000000000000000000000000', 'Upgrade row', 0, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      `);
      await upgrade.exec(await readFile(path.join(process.cwd(), "migrations/partner/044_admin_account_lifecycle.sql"), "utf8"));
      const upgraded = new PGlitePartnerSql(upgrade, upgrade);
      expect(await upgraded.get<Row>("SELECT version FROM partner_schema_migrations WHERE version = 1044")).toEqual({ version: 1044 });
      expect(await upgraded.get<Row>("SELECT lifecycle_state, lifecycle_version, account_revision FROM partner_profiles WHERE id = ?", ["usr_upgrade000000000000000000000000"]))
        .toMatchObject({ lifecycle_state: "deactivated", lifecycle_version: 1, account_revision: 1 });
      const activated = await upgraded.get<Row>(
        `SELECT * FROM partner_internal.transition_profile(?, 'deactivated', 'operational', 1, 1, 1, 1, ?, NULL, 'reactivated', 'lifecycle_transition', 'Legacy compatibility activation')`,
        ["usr_upgrade000000000000000000000000", "usr_upgrade000000000000000000000000"],
      );
      expect(activated).toMatchObject({
        active: 1,
        lifecycle_state: "operational",
        lifecycle_version: 2,
        account_revision: 2,
        auth_generation: 2,
      });
      await expect(upgraded.get<Row>(
        `SELECT * FROM partner_internal.transition_profile(?, 'operational', 'deactivated', 2, 2, 2, 0, ?, NULL, 'deletion_review_approved', 'account_deactivated', 'Invalid direct transition')`,
        ["usr_upgrade000000000000000000000000", "usr_upgrade000000000000000000000000"],
      )).rejects.toThrow(/not legal|stale|authorized/);
    } finally {
      await upgrade.close();
    }
  }, 30_000);

  it("enforces direct active guards and versioned claimed invitation upgrades", async () => {
    await expect(sql.run(
      "UPDATE partner_profiles SET deleted_at = '2026-07-25T19:01:00Z' WHERE id = ?",
      [IDS.direct],
    )).rejects.toThrow(/deleted_at can only change/);
    await expect(sql.run(
      "DELETE FROM partner_profiles WHERE id = ?",
      [IDS.direct],
    )).rejects.toThrow(/physically deleted/);
    await expect(sql.run(
      "UPDATE partner_profiles SET lifecycle_state = 'suspended' WHERE id = ?",
      [IDS.direct],
    )).rejects.toThrow(/valid lifecycle edge/);
    await expect(sql.run(
      "UPDATE partner_profiles SET active = 0 WHERE id = ?",
      [IDS.direct],
    )).rejects.toThrow(/versioned lifecycle transition/);
    const directBeforeCustomSetting = await sql.get<Row>(
      "SELECT active, lifecycle_state, lifecycle_version, account_revision FROM partner_profiles WHERE id = ?",
      [IDS.direct],
    );
    await expect(sql.transaction(async (tx) => {
      await tx.run("UPDATE partner_profiles SET active = 0 WHERE id = ?", [IDS.direct]);
    })).rejects.toThrow(/versioned lifecycle transition/);
    expect(await sql.get<Row>(
      "SELECT active, lifecycle_state, lifecycle_version, account_revision FROM partner_profiles WHERE id = ?",
      [IDS.direct],
    )).toEqual(directBeforeCustomSetting);
    await expect(sql.run(
      "UPDATE partner_profiles SET active = 1, lifecycle_state = 'operational' WHERE id = ?",
      [IDS.invite],
    )).rejects.toThrow(/claimed invitation or versioned lifecycle transition/);
    await expect(sql.run(
      "UPDATE partner_profiles SET account_revision = account_revision + 1 WHERE id = ?",
      [IDS.direct],
    )).rejects.toThrow(/database-owned effect/);
    await expect(sql.run(
      `INSERT INTO partner_account_lifecycle_events
        (id, user_id, actor_user_id, event_type, from_state, to_state,
         account_revision, lifecycle_version, reason)
       VALUES ('ale_forged000000000000000000000000', ?, ?, 'suspended',
               'operational', 'suspended', 2, 2, 'Forged event')`,
      [IDS.direct, IDS.admin],
    )).rejects.toThrow(/database-owned transition/);
    await expect(sql.run(
      `SELECT * FROM partner_internal.transition_profile(
        ?, 'operational', 'suspended', 1, 1, 1, 0, ?, NULL,
        'suspended', 'account_suspended', 'Forged direct transition')`,
      [IDS.direct, IDS.admin],
    )).rejects.toThrow(/not authorized|stale|not legal/i);
    await sql.run(
      `INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method)
       SELECT 'ses_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', decode(repeat('68', 32), 'hex'),
         p.id, '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
         p.lifecycle_version, p.auth_generation, 'passkey'
         FROM partner_profiles p WHERE p.id = ?`,
      [IDS.backup],
    );
    await expect(sql.transaction(async (tx) => {
      await tx.run(
        "UPDATE partner_global_role_appointments SET ended_at = CURRENT_TIMESTAMP WHERE id = ?",
        ["gra_11111111111111111111111111111111"],
      );
      const backup = await tx.get<Row>(
        "SELECT lifecycle_state, lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
        [IDS.backup],
      );
      await tx.get<Row>(
        `SELECT * FROM partner_internal.transition_profile(?, ?, 'suspended', ?, ?, ?, 0, ?, ?, 'suspended', 'account_suspended', 'Last administrator transition')`,
        [
          IDS.backup,
          backup?.lifecycle_state,
          backup?.lifecycle_version,
          backup?.account_revision,
          backup?.auth_generation,
          IDS.backup,
          "ses_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        ],
      );
    })).rejects.toThrow(/last administrator/);
    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
       VALUES (?, 'Exact Once Authority Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [IDS.multiple],
    );
    await sql.run(
      `INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method)
       SELECT 'ses_66666666666666666666666666666666', decode(repeat('66', 32), 'hex'),
         p.id, '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
         p.lifecycle_version, p.auth_generation, 'passkey'
         FROM partner_profiles p WHERE p.id = ?`,
      [IDS.multiple],
    );
    const multipleBefore = await sql.get<Row>(
      "SELECT lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.multiple],
    );
    await withPassedTransactionContext(sql, async (tx) => {
      await tx.run("UPDATE partner_profiles SET display_name = 'Exact Once Authority Member 1' WHERE id = ?", [IDS.multiple]);
      await tx.run("UPDATE partner_profiles SET language = 'es' WHERE id = ?", [IDS.multiple]);
    });
    expect(await sql.get<Row>(
      "SELECT lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.multiple],
    )).toEqual({
      lifecycle_version: multipleBefore?.lifecycle_version,
      account_revision: multipleBefore?.account_revision,
      auth_generation: Number(multipleBefore?.auth_generation) + 1,
    });
    expect(await sql.get<Row>(
      "SELECT revoked_at, revocation_reason_code FROM partner_sessions WHERE id = ?",
      ["ses_66666666666666666666666666666666"],
    )).toMatchObject({ revocation_reason_code: "security_response" });

    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
       VALUES (?, 'Rollback Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [IDS.rollback],
    );
    await sql.run(
      `INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method)
       SELECT 'ses_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', decode(repeat('67', 32), 'hex'),
         p.id, '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
         p.lifecycle_version, p.auth_generation, 'passkey'
         FROM partner_profiles p WHERE p.id = ?`,
      [IDS.rollback],
    );
    await expect(sql.transaction(async (tx) => {
      await tx.get<Row>(
        `SELECT * FROM partner_internal.transition_profile(?, 'operational', 'suspended', 1, 1, 1, 0, ?, ?, 'suspended', 'account_suspended', 'Rollback transition')`,
        [IDS.rollback, IDS.admin, IDS.adminSession],
      );
      throw new Error("rollback sentinel");
    })).rejects.toThrow("rollback sentinel");
    expect(await sql.get<Row>(
      "SELECT active, lifecycle_state, lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.rollback],
    )).toEqual({ active: 1, lifecycle_state: "operational", lifecycle_version: 1, account_revision: 1, auth_generation: 1 });
    expect(await sql.get<Row>(
      "SELECT revoked_at FROM partner_sessions WHERE id = ?",
      ["ses_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
    )).toEqual({ revoked_at: null });
    expect(await sql.get<Row>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_account_lifecycle_events WHERE user_id = ?",
      [IDS.rollback],
    )).toEqual({ count: 0 });
    const profileBefore = await sql.get<Row>(
      "SELECT lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.invite],
    );
    await withPassedTransactionContext(sql, (tx) =>
      activateClaimedInvitation(tx, IDS.invite, IDS.invitation),
    );
    expect(await sql.get<Row>(
      "SELECT active, lifecycle_state, lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.invite],
    )).toEqual({
      active: 1,
      lifecycle_state: "operational",
      lifecycle_version: Number(profileBefore?.lifecycle_version) + 1,
      account_revision: Number(profileBefore?.account_revision) + 1,
      auth_generation: Number(profileBefore?.auth_generation) + 1,
    });

    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
       VALUES (?, 'Worship Invitation Member', 0, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [IDS.worship],
    );
    await sql.run(
      `INSERT INTO worship_departments(id, name, slug, created_by_user_id)
       VALUES (?, 'Foundation Worship', 'foundation-worship', ?)`,
      [IDS.worshipDepartment, IDS.admin],
    );
    await sql.run(
      `INSERT INTO worship_invitations
        (id, token_hash, department_id, membership_role, inviter_user_id, expires_at, accepted_by_user_id)
       VALUES (?, 'foundation-worship-token-hash', ?, 'member', ?, '2099-01-01T00:00:00Z', ?)`,
      [IDS.worshipInvitation, IDS.worshipDepartment, IDS.admin, IDS.worship],
    );
    await sql.run(
      `INSERT INTO worship_enrollment_sessions
        (id, token_hash, user_id, invitation_id, created_at, expires_at)
       VALUES (?, decode(repeat('63', 32), 'hex'), ?, ?, CURRENT_TIMESTAMP, '2099-01-01T00:00:00Z')`,
      [IDS.worshipEnrollment, IDS.worship, IDS.worshipInvitation],
    );
    const worshipBefore = await sql.get<Row>(
      "SELECT lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.worship],
    );
    await withPassedTransactionContext(sql, (tx) =>
      activateClaimedWorshipInvitation(tx, IDS.worship, IDS.worshipInvitation),
    );
    expect(await sql.get<Row>(
      "SELECT active, lifecycle_state, lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.worship],
    )).toEqual({
      active: 1,
      lifecycle_state: "operational",
      lifecycle_version: Number(worshipBefore?.lifecycle_version) + 1,
      account_revision: Number(worshipBefore?.account_revision) + 1,
      auth_generation: Number(worshipBefore?.auth_generation) + 1,
    });
  });

  it("advances authority revisions exactly once for app-admin appointment changes", async () => {
    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
       VALUES (?, 'Authority Revision Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [IDS.authority],
    );
    await sql.run(
      `INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
       SELECT ?, decode(repeat('64', 32), 'hex'), p.id, '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP,
         CURRENT_TIMESTAMP, p.lifecycle_version, p.auth_generation, 'passkey',
         '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
         FROM partner_profiles p WHERE p.id = ?`,
      [IDS.authoritySession, IDS.authority],
    );
    const before = await sql.get<Row>(
      "SELECT lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.authority],
    );
    await sql.run(
      `INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
       VALUES (?, ?, 'app_admin', CURRENT_TIMESTAMP, ?, 'Authority revision insertion')`,
      [IDS.authorityAppointment, IDS.authority, IDS.admin],
    );
    const afterInsert = await sql.get<Row>(
      "SELECT lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.authority],
    );
    expect(afterInsert).toEqual({
      lifecycle_version: before?.lifecycle_version,
      account_revision: Number(before?.account_revision) + 1,
      auth_generation: Number(before?.auth_generation) + 1,
    });
    expect(await sql.get<Row>(
      "SELECT revoked_at, revocation_reason_code FROM partner_sessions WHERE id = ?",
      [IDS.authoritySession],
    )).toMatchObject({ revocation_reason_code: "admin_revoked" });

    await sql.run(
      `UPDATE partner_global_role_appointments
          SET ended_at = CURRENT_TIMESTAMP, ended_by_user_id = ?, ending_reason = 'Authority revision end'
        WHERE id = ?`,
      [IDS.admin, IDS.authorityAppointment],
    );
    const afterEnd = await sql.get<Row>(
      "SELECT lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
      [IDS.authority],
    );
    expect(afterEnd).toEqual({
      lifecycle_version: before?.lifecycle_version,
      account_revision: Number(before?.account_revision) + 2,
      auth_generation: Number(before?.auth_generation) + 2,
    });
    await expect(sql.run(
      `INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method)
       VALUES (?, decode(repeat('65', 32), 'hex'), ?, '2099-01-01T00:00:00Z',
               CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, 'passkey')`,
      [
        "ses_55555555555555555555555555555555",
        IDS.authority,
        before?.lifecycle_version,
        afterInsert?.auth_generation,
      ],
    )).rejects.toThrow(/stale or unavailable/);
  });

  it("exposes only the atomic transition to the application database role", async () => {
    const privileges = await sql.all<Row>(
      `SELECT p.proname,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_execute,
              p.proconfig
         FROM pg_proc p
         JOIN pg_namespace namespace ON namespace.oid = p.pronamespace
        WHERE namespace.nspname = 'partner_internal'
        ORDER BY p.proname`,
    );
    expect(privileges.filter((row) => row.service_execute === true).map((row) => row.proname)).toEqual([
      "advance_authority",
      "record_transition_authority_witness",
      "transition_profile",
    ]);
    expect(privileges.every((row) => String(row.proconfig).includes('search_path=""'))).toBe(true);
    const transition = privileges.find((row) => row.proname === "transition_profile");
    expect(String(transition?.proconfig)).toContain('search_path=""');
    await sql.run("SET ROLE service_role");
    try {
      await expect(sql.run(
        "INSERT INTO partner_internal.transaction_user_effects(transaction_id, user_id, reason_code) VALUES ('forged', ?, 'security_response')",
        [IDS.direct],
      )).rejects.toThrow(/permission denied/);
    } finally {
      await sql.run("RESET ROLE");
    }
  });

  it("lets service_role perform the complete witness phase before a direct transition", async () => {
    const target = "usr_direct_witness000000000000000000";
    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
       VALUES (?, 'Direct Witness Member', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [target],
    );
    await sql.run(
      `INSERT INTO partner_internal.legacy_inactive_compatibility(user_id)
       VALUES (?)`,
      [target],
    );
    await sql.run("SET ROLE service_role");
    try {
      const transitioned = await sql.get<Row>(
        `SELECT * FROM partner_internal.transition_profile(
          ?, 'operational', 'operational', 1, 1, 1, 1, ?, NULL,
          'reactivated', 'lifecycle_transition', 'Direct service transition')`,
        [target, target],
      );
      expect(transitioned).toMatchObject({
        id: target,
        active: 1,
        lifecycle_state: "operational",
        lifecycle_version: 2,
        account_revision: 2,
      });
    } finally {
      await sql.run("RESET ROLE");
    }
  });

  it("rejects extra direct witness authority before profile transition SQL", async () => {
    await sql.run("SET ROLE service_role");
    try {
      await expect(sql.get<Row>(
        `SELECT partner_internal.record_transition_authority_witness(
          ?, ?, ?::JSONB, ?::JSONB, ?::JSONB, ?::JSONB, ?::JSONB, TRUE, TRUE)`,
        [
          IDS.direct,
          IDS.admin,
          JSON.stringify([IDS.direct, IDS.admin, "usr_extra"]),
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify([]),
        ],
      )).rejects.toThrow(/exact discovered authority set/);
    } finally {
      await sql.run("RESET ROLE");
    }
    expect(await sql.get<Row>(
      "SELECT account_revision, lifecycle_version FROM partner_profiles WHERE id = ?",
      [IDS.direct],
    )).toMatchObject({ account_revision: 1, lifecycle_version: 1 });
  });

  it("rejects a changed witness in the same transaction instead of keeping the first", async () => {
    await withPassedTransactionContext(sql, async (tx) => {
      await tx.get<Row>(
        `SELECT partner_internal.record_transition_authority_witness(
          ?, ?, ?::JSONB, ?::JSONB, ?::JSONB, ?::JSONB, ?::JSONB, TRUE, TRUE)`,
        [
          IDS.direct,
          IDS.admin,
          JSON.stringify([IDS.direct, IDS.admin]),
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify([]),
          JSON.stringify([]),
        ],
      );
      await tx.run("SAVEPOINT changed_witness");
      const profileBefore = await tx.get<Row>(
        `SELECT active, lifecycle_version, account_revision, auth_generation
           FROM partner_profiles WHERE id = ?`,
        [IDS.direct],
      );
      const sessionsBefore = await tx.get<Row>(
        "SELECT COUNT(*)::INTEGER AS count FROM partner_sessions WHERE user_id = ?",
        [IDS.direct],
      );
      const eventsBefore = await tx.get<Row>(
        "SELECT COUNT(*)::INTEGER AS count FROM partner_account_lifecycle_events WHERE user_id = ?",
        [IDS.direct],
      );
      await tx.run(
        `INSERT INTO partner_invitations
          (id, token_hash, inviter_user_id, role, age_group_id, group_id,
           expires_at, accepted_by_user_id, created_at)
         VALUES (?, decode(repeat('a1', 32), 'hex'), ?, 'member', ?, ?,
                 '2099-01-01T00:00:00Z', ?, CURRENT_TIMESTAMP::TEXT)`,
        [IDS.conflictInvitation, IDS.admin, IDS.ageGroup, IDS.group, IDS.direct],
      );
      await tx.run(
        `INSERT INTO partner_restricted_enrollment_sessions
          (id, token_hash, user_id, purpose, invitation_id, created_at, expires_at)
         VALUES (?, decode(repeat('a2', 32), 'hex'), ?, 'invitation', ?,
                 CURRENT_TIMESTAMP, '2099-01-01T00:00:00Z')`,
        [IDS.conflictEnrollment, IDS.direct, IDS.conflictInvitation],
      );
      await tx.run("SET LOCAL ROLE service_role");
      await expect(tx.get<Row>(
        `SELECT partner_internal.record_transition_authority_witness(
          ?, ?, ?::JSONB, ?::JSONB, ?::JSONB, ?::JSONB, ?::JSONB, TRUE, TRUE)`,
        [
          IDS.direct,
          IDS.admin,
          JSON.stringify([IDS.admin, IDS.direct]),
          JSON.stringify([
            `partner-organization:age-group:${IDS.ageGroup}`,
            `partner-organization:group:${IDS.group}`,
          ]),
          JSON.stringify([]),
          JSON.stringify([IDS.conflictInvitation]),
          JSON.stringify([]),
        ],
      )).rejects.toThrow(/conflicts with the existing transaction witness/);
      await tx.run("ROLLBACK TO SAVEPOINT changed_witness");
      await tx.run("RESET ROLE");
      const witness = await tx.get<Row>(
        `SELECT user_ids, domain_keys, leadership_scope_keys,
                partner_invitation_ids, worship_invitation_ids
           FROM partner_internal.transition_authority_witnesses
          WHERE target_user_id = ? AND actor_user_id = ?`,
        [IDS.direct, IDS.admin],
      );
      expect(witness).toMatchObject({
        user_ids: [IDS.admin, IDS.direct],
        domain_keys: [],
        leadership_scope_keys: [],
        partner_invitation_ids: [],
        worship_invitation_ids: [],
      });
      expect(await tx.get<Row>(
        `SELECT active, lifecycle_version, account_revision, auth_generation
           FROM partner_profiles WHERE id = ?`,
        [IDS.direct],
      )).toEqual(profileBefore);
      expect(await tx.get<Row>(
        "SELECT COUNT(*)::INTEGER AS count FROM partner_sessions WHERE user_id = ?",
        [IDS.direct],
      )).toEqual(sessionsBefore);
      expect(await tx.get<Row>(
        "SELECT COUNT(*)::INTEGER AS count FROM partner_account_lifecycle_events WHERE user_id = ?",
        [IDS.direct],
      )).toEqual(eventsBefore);
    });
  });

  it("guards session inserts against stale lifecycle or auth state", async () => {
    await expect(sql.run(
      `INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method)
       VALUES (?, decode(repeat('71', 32), 'hex'), ?, '2099-01-01T00:00:00Z',
               CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 999, 1, 'passkey')`,
      ["ses_stale000000000000000000000000000", IDS.direct],
    )).rejects.toThrow(/stale or unavailable/);
  });

  it("performs lifecycle transitions atomically, revokes all sessions, and appends events", async () => {
    const suspended = await withAccountLifecycleTransaction(sql, (tx) => suspendAccount(tx, {
      actorUserId: IDS.admin,
      targetUserId: IDS.member,
      sessionId: IDS.adminSession,
      expectedAccountRevision: 1,
      reason: "Temporary account suspension",
    }));
    expect(suspended).toMatchObject({ state: "suspended", active: false, accountRevision: 2, lifecycleVersion: 2, authGeneration: 2 });
    expect(await sql.get<Row>("SELECT revoked_at, revocation_reason_code FROM partner_sessions WHERE id = ?", [IDS.memberSession]))
      .toMatchObject({ revocation_reason_code: "account_suspended" });
    expect(await sql.get<Row>("SELECT event_type, from_state, to_state FROM partner_account_lifecycle_events WHERE user_id = ?", [IDS.member]))
      .toMatchObject({ event_type: "suspended", from_state: "operational", to_state: "suspended" });
    const reactivated = await withAccountLifecycleTransaction(sql, (tx) => reactivateSuspendedAccount(tx, {
      actorUserId: IDS.admin,
      targetUserId: IDS.member,
      sessionId: IDS.adminSession,
      expectedAccountRevision: 2,
      reason: "Suspension review completed",
    }));
    expect(reactivated).toMatchObject({ state: "operational", active: true, accountRevision: 3, lifecycleVersion: 3, authGeneration: 3 });

    const started = await withAccountLifecycleTransaction(sql, (tx) => startDeletionReview(tx, {
      actorUserId: IDS.admin,
      targetUserId: IDS.review,
      sessionId: IDS.adminSession,
      expectedAccountRevision: 1,
      reason: "Review requested by administrator",
    }));
    expect(started).toMatchObject({ state: "deletion_review", active: false, accountRevision: 2, lifecycleVersion: 2, authGeneration: 2 });
    const cancelled = await withAccountLifecycleTransaction(sql, (tx) => decideDeletionReview(tx, {
      actorUserId: IDS.admin,
      targetUserId: IDS.review,
      sessionId: IDS.adminSession,
      expectedAccountRevision: 2,
      reason: "Review cancelled after verification",
      reviewId: String(started.reviewId),
      decision: "cancelled",
    }));
    expect(cancelled).toMatchObject({ state: "operational", active: true, accountRevision: 3, lifecycleVersion: 3, authGeneration: 3 });
    expect(await sql.get<Row>("SELECT state, decided_by_user_id FROM partner_account_lifecycle_reviews WHERE id = ?", [started.reviewId]))
      .toMatchObject({ state: "cancelled", decided_by_user_id: IDS.admin });
    expect(await sql.get<Row>("SELECT COUNT(*)::INTEGER AS count FROM partner_account_lifecycle_events WHERE user_id = ?", [IDS.review]))
      .toEqual({ count: 2 });

    const approval = await withAccountLifecycleTransaction(sql, (tx) => startDeletionReview(tx, {
      actorUserId: IDS.admin,
      targetUserId: IDS.direct,
      sessionId: IDS.adminSession,
      expectedAccountRevision: 1,
      reason: "Permanent removal review",
    }));
    const deactivated = await withAccountLifecycleTransaction(sql, (tx) => decideDeletionReview(tx, {
      actorUserId: IDS.admin,
      targetUserId: IDS.direct,
      sessionId: IDS.adminSession,
      expectedAccountRevision: 2,
      reason: "Permanent removal approved",
      reviewId: String(approval.reviewId),
      decision: "approved",
    }));
    expect(deactivated).toMatchObject({ state: "deactivated", active: false, accountRevision: 3 });
  });

  it("protects append-only lifecycle history and enforces email-change states, expiry, one-open, and wipe", async () => {
    await sql.run(
      `INSERT INTO partner_email_change_requests
        (id, user_id, starting_auth_generation, starting_account_revision, state,
         old_email_lookup_hash, old_email_ciphertext, old_email_iv, old_email_tag,
         old_email_key_id, old_email_reference, old_token_reference, old_token_hash,
         old_token_key_id, old_token_purpose, created_at, expires_at)
       VALUES (?, ?, 1, 1, 'pending_old_approval', decode(repeat('81', 32), 'hex'),
         decode('aa', 'hex'), decode(repeat('82', 12), 'hex'), decode(repeat('83', 16), 'hex'),
         'mail-key-v1', 'mail-old-1', 'token-old-1', decode(repeat('84', 32), 'hex'),
         'token-key-v1', 'email_change_old_approval', '2000-01-01T00:00:00Z', '2000-01-01T01:00:00Z')`,
      ["ecr_11111111111111111111111111111111", IDS.review],
    );
    await expect(sql.run(
      `INSERT INTO partner_email_change_requests
        (id, user_id, state, created_at, expires_at)
       VALUES (?, ?, 'pending_old_approval', '2000-01-01T00:00:00Z', '2000-01-01T01:00:00Z')`,
      ["ecr_22222222222222222222222222222222", IDS.review],
    )).rejects.toThrow();
    await sql.run(
      `UPDATE partner_email_change_requests
          SET state = 'cancelled', cancellation_reason = 'Member cancelled request'
        WHERE id = ?`,
      ["ecr_11111111111111111111111111111111"],
    );
    expect(await sql.get<Row>(
      "SELECT old_email_ciphertext, old_token_hash, old_token_reference, cancellation_reason FROM partner_email_change_requests WHERE id = ?",
      ["ecr_11111111111111111111111111111111"],
    )).toMatchObject({ old_email_ciphertext: null, old_token_hash: null, old_token_reference: null });
    await expect(sql.run(
      "UPDATE partner_account_lifecycle_events SET reason = 'changed' WHERE user_id = ?",
      [IDS.member],
    )).rejects.toThrow(/append-only/);
    await sql.run(
      `INSERT INTO partner_email_change_requests
        (id, user_id, state, created_at, expires_at)
       VALUES (?, ?, 'pending_old_approval', '2000-01-01T00:00:00Z', '2000-01-01T01:00:00Z')`,
      ["ecr_33333333333333333333333333333333", IDS.direct],
    );
    expect(await sql.get<Row>("SELECT partner_expire_email_change_requests() AS expired"))
      .toMatchObject({ expired: 1 });
    expect(await sql.get<Row>("SELECT state, expiry_reason, expired_at FROM partner_email_change_requests WHERE id = ?", ["ecr_33333333333333333333333333333333"]))
      .toMatchObject({ state: "expired", expiry_reason: "Request expired after its total expiry window" });
  });

  it("validates derivation and typed payload contracts without plaintext recipient or token fields", () => {
    const token = deriveVersionedPartnerToken(bytes(32, 9), "email_verification", "tok_1");
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(() => deriveVersionedPartnerToken(bytes(16, 9), "email_verification", "tok_1")).toThrow(/at least 32/);
    const mappedEmailChange = mapEmailChangeRecord({
      id: "ecr_mapping000000000000000000000000",
      user_id: IDS.direct,
      state: "pending_new_verification",
      starting_auth_generation: 4,
      starting_account_revision: 7,
      created_at: "2026-08-30T10:00:00.000Z",
      expires_at: "2026-08-31T10:00:00.000Z",
      updated_at: "2026-08-30T11:00:00.000Z",
      old_approved_at: "2026-08-30T11:01:00.000Z",
      new_verified_at: "2026-08-30T11:02:00.000Z",
    });
    expect(mappedEmailChange).toMatchObject({
      updatedAt: "2026-08-30T11:00:00.000Z",
      oldApprovedAt: "2026-08-30T11:01:00.000Z",
      newVerifiedAt: "2026-08-30T11:02:00.000Z",
    });
    expect(assertPartnerOutboxPayload("email_verification_initial", {
      locale: "en",
      workflowReference: "workflow-1",
      expiresAt: "2099-01-01T00:00:00Z",
    })).toMatchObject({ locale: "en" });
    expect(() => assertPartnerOutboxPayload("email_verification_initial", { completedAt: "2099-01-01T00:00:00Z" })).toThrow();
    expect(() => assertPartnerOutboxPayload("account_lifecycle_notice", { nested: { email: "blocked" } })).toThrow();
    expect(() => assertPartnerOutboxPayload("account_lifecycle_notice", { lifecycleState: "invalid" })).toThrow();
    const envelope = {
      userId: IDS.direct,
      recipientCiphertext: bytes(1, 1),
      recipientIv: bytes(12, 2),
      recipientTag: bytes(16, 3),
      recipientKeyId: "recipient-key-v1",
      workflowReference: "workflow-claim-1",
      dedupeHash: bytes(32, 4),
    };
    expect(() => assertPartnerOutboxEnqueueInput({
      ...envelope,
      event: "email_address_claim_notice",
      template: "email_address_claim_notice",
    })).not.toThrow();
    expect(() => assertPartnerOutboxEnqueueInput({
      ...envelope,
      event: "email_address_claim_notice",
      template: "email_address_claim_notice",
      tokenReference: "claim-token-reference",
      tokenHash: bytes(32, 5),
      tokenKeyId: "token-key-v1",
      tokenPurpose: "email_address_claim",
    } as never)).toThrow(/token metadata/);
    expect(() => assertPartnerOutboxEnqueueInput({
      ...envelope,
      event: "email_address_claim_notice",
      template: "email_address_claim_notice",
      tokenReference: null,
    } as never)).toThrow(/token metadata/);
    expect(() => assertPartnerOutboxEnqueueInput({
      ...envelope,
      event: "password_reset_completed",
      template: "password_reset_completed",
    })).not.toThrow();
    expect(() => assertPartnerOutboxEnqueueInput({
      ...envelope,
      event: "account_recovery",
      template: "account_recovery",
    } as never)).toThrow(/Token-bearing/);
    expect(() => assertPartnerOutboxEnqueueInput({
      ...envelope,
      event: "account_recovery",
      template: "account_recovery",
      tokenReference: "recovery-token-reference",
      tokenHash: bytes(32, 6),
      tokenKeyId: "token-key-v1",
      tokenPurpose: "account_recovery",
    })).not.toThrow();
    expect(() => assertPartnerOutboxEnqueueInput({
      event: "email_verification_initial",
      template: "email_verification",
      userId: IDS.direct,
      recipientCiphertext: bytes(1, 1),
      recipientIv: bytes(12, 2),
      recipientTag: bytes(16, 3),
      recipientKeyId: "recipient-key-v1",
      workflowReference: "workflow-1",
      dedupeHash: bytes(32, 4),
      tokenReference: "token-contract-1",
      tokenHash: bytes(32, 5),
      tokenKeyId: "token-key-v1",
      tokenPurpose: "email_verification",
    })).not.toThrow();
  });

  it("enforces outbox correspondence, dedupe, claim recovery, retry schedule, unknown outcome, wipe, and purge", async () => {
    const insertOutbox = async (
      id: string,
      event: string,
      template: string,
      tokenPurpose: string | null,
    ) => sql.run(
      `INSERT INTO partner_outbox
        (id, user_id, dedupe_hash, event_type, template, recipient_ciphertext,
         recipient_iv, recipient_tag, recipient_key_id, workflow_reference,
         token_reference, token_hash, token_key_id, token_purpose)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        IDS.direct,
        bytes(32, id.charCodeAt(id.length - 1) % 200),
        event,
        template,
        bytes(1, 21),
        bytes(12, 22),
        bytes(16, 23),
        "recipient-key-v1",
        `${id}-workflow`,
        tokenPurpose ? `${id}-token` : null,
        tokenPurpose ? bytes(32, 24) : null,
        tokenPurpose ? "token-key-v1" : null,
        tokenPurpose,
      ],
    );
    for (const [suffix, event, template, purpose] of [
      ["01", "email_verification_resend", "email_verification", "email_verification"],
      ["02", "password_reset_request", "password_reset_request", "password_reset"],
      ["03", "email_change_old_approval", "email_change_old_approval", "email_change_old_approval"],
      ["04", "email_change_new_verification", "email_change_new_verification", "email_change_new_verification"],
      ["05", "account_recovery", "account_recovery", "account_recovery"],
      ["06", "password_reset_completed", "password_reset_completed", null],
      ["07", "email_change_completed_old_notice", "email_change_completed_old_notice", null],
      ["08", "email_change_completed_new_notice", "email_change_completed_new_notice", null],
      ["09", "email_address_claim_notice", "email_address_claim_notice", null],
      ["10", "account_lifecycle_notice", "lifecycle_notice", null],
    ] as const) {
      await insertOutbox(`out_semantics_${suffix}`, event, template, purpose);
    }
    await expect(insertOutbox(
      "out_semantics_bad_claim",
      "email_address_claim_notice",
      "email_address_claim_notice",
      "email_address_claim",
    )).rejects.toThrow();
    await expect(insertOutbox(
      "out_semantics_bad_recovery",
      "account_recovery",
      "account_recovery",
      null,
    )).rejects.toThrow();
    await expect(insertOutbox(
      "out_semantics_bad_purpose",
      "password_reset_request",
      "password_reset_request",
      "email_verification",
    )).rejects.toThrow();
    const insertPartialToken = async (
      suffix: string,
      tokenReference: string | null,
      tokenHash: Uint8Array | null,
      tokenKeyId: string | null,
      tokenPurpose: string | null,
    ) => sql.run(
      `INSERT INTO partner_outbox
        (id, user_id, dedupe_hash, event_type, template, recipient_ciphertext,
         recipient_iv, recipient_tag, recipient_key_id, workflow_reference,
         token_reference, token_hash, token_key_id, token_purpose)
       VALUES (?, ?, ?, 'email_verification_initial', 'email_verification',
               ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `out_partial_token_${suffix}`,
        IDS.direct,
        bytes(32, 30 + suffix.length),
        bytes(1, 31),
        bytes(12, 32),
        bytes(16, 33),
        "recipient-key-v1",
        `partial-token-workflow-${suffix}`,
        tokenReference,
        tokenHash,
        tokenKeyId,
        tokenPurpose,
      ],
    );
    await expect(insertPartialToken("reference", null, bytes(32, 34), "token-key-v1", "email_verification"))
      .rejects.toThrow();
    await expect(insertPartialToken("hash", "token-reference", null, "token-key-v1", "email_verification"))
      .rejects.toThrow();
    await expect(insertPartialToken("key", "token-reference", bytes(32, 35), null, "email_verification"))
      .rejects.toThrow();
    await expect(insertPartialToken("purpose", "token-reference", bytes(32, 36), "token-key-v1", null))
      .rejects.toThrow();

    const common = [
      IDS.direct,
      bytes(32, 10),
      "email_verification_initial",
      "email_verification",
      bytes(1, 11),
      bytes(12, 12),
      bytes(16, 13),
      "recipient-key-v1",
      "workflow-outbox-1",
      bytes(32, 14),
      "token-key-v1",
      "email_verification",
    ];
    await sql.run(
      `INSERT INTO partner_outbox
        (id, user_id, dedupe_hash, event_type, template, recipient_ciphertext,
         recipient_iv, recipient_tag, recipient_key_id, workflow_reference,
         token_reference, token_hash, token_key_id, token_purpose, payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{"locale":"en","expiresAt":"2099-01-01T00:00:00Z"}')`,
      ["out_11111111111111111111111111111111", ...common.slice(0, 9), "token-outbox-1", ...common.slice(9)],
    );
    await expect(sql.run(
      `INSERT INTO partner_outbox
        (id, user_id, dedupe_hash, event_type, template, recipient_ciphertext,
         recipient_iv, recipient_tag, recipient_key_id, workflow_reference)
       VALUES (?, ?, ?, 'email_verification_initial', 'email_verification', ?, ?, ?, ?, ?)`,
      ["out_22222222222222222222222222222222", IDS.direct, bytes(32, 10), bytes(1, 1), bytes(12, 2), bytes(16, 3), "recipient-key-v1", "workflow-duplicate"],
    )).rejects.toThrow();
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'claimed', claim_owner = 'worker-1',
              claim_token_hash = decode(repeat('91', 32), 'hex'),
              claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
        WHERE id = ?`,
      ["out_11111111111111111111111111111111"],
    );
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'sending', attempts = 1, sending_at = CURRENT_TIMESTAMP,
              last_attempt_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      ["out_11111111111111111111111111111111"],
    );
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'retry_wait', next_attempt_at = last_attempt_at + INTERVAL '1 minute'
        WHERE id = ?`,
      ["out_11111111111111111111111111111111"],
    );
    expect(await sql.get<Row>("SELECT partner_outbox_retry_delay_seconds(1::SMALLINT) AS one, partner_outbox_retry_delay_seconds(2::SMALLINT) AS two, partner_outbox_retry_delay_seconds(3::SMALLINT) AS five, partner_outbox_retry_delay_seconds(4::SMALLINT) AS ten"))
      .toEqual({ one: 60, two: 120, five: 300, ten: 600 });
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'claimed', claim_owner = 'worker-2',
              claim_token_hash = decode(repeat('92', 32), 'hex'),
              claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
        WHERE id = ?`,
      ["out_11111111111111111111111111111111"],
    );
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'sending', attempts = 2, sending_at = CURRENT_TIMESTAMP,
              last_attempt_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      ["out_11111111111111111111111111111111"],
    );
    await sql.run(
      "UPDATE partner_outbox SET state = 'unknown', sanitized_error = 'provider outcome unknown' WHERE id = ?",
      ["out_11111111111111111111111111111111"],
    );
    expect(await sql.get<Row>(
      "SELECT state, recipient_ciphertext, token_hash, claim_owner, payload, recipient_wiped_at, purge_after FROM partner_outbox WHERE id = ?",
      ["out_11111111111111111111111111111111"],
    )).toMatchObject({ state: "unknown", recipient_ciphertext: null, token_hash: null, claim_owner: null, payload: {}, });

    await sql.run(
      `INSERT INTO partner_outbox
        (id, user_id, dedupe_hash, event_type, template, workflow_reference,
         recipient_ciphertext, recipient_iv, recipient_tag, recipient_key_id)
       VALUES (?, ?, ?, 'email_address_claim_notice', 'email_address_claim_notice',
               'workflow-purge-1', ?, ?, ?, ?)`,
      ["out_33333333333333333333333333333333", IDS.direct, bytes(32, 16), bytes(1, 1), bytes(12, 2), bytes(16, 3), "recipient-key-v1"],
    );
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'claimed', claim_owner = 'worker-purge',
              claim_token_hash = decode(repeat('95', 32), 'hex'),
              claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
        WHERE id = ?`,
      ["out_33333333333333333333333333333333"],
    );
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'sending', attempts = 1, sending_at = CURRENT_TIMESTAMP,
              last_attempt_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      ["out_33333333333333333333333333333333"],
    );
    await sql.run(
      `UPDATE partner_outbox
          SET state = 'accepted', terminal_at = '2000-01-01T00:00:00Z',
              purge_after = '2099-01-02T00:00:00Z'
        WHERE id = ?`,
      ["out_33333333333333333333333333333333"],
    );
    expect(await sql.get<Row>(
      `SELECT purge_after <= terminal_at + INTERVAL '30 days' AS purge_is_bounded
         FROM partner_outbox WHERE id = ?`,
      ["out_33333333333333333333333333333333"],
    )).toEqual({ purge_is_bounded: true });
    expect(await sql.get<Row>("SELECT partner_purge_terminal_outbox(10) AS purged")).toMatchObject({ purged: 1 });
    expect(await sql.get<Row>("SELECT id FROM partner_outbox WHERE id = ?", ["out_33333333333333333333333333333333"])).toBeUndefined();

    const recovery = new PGlitePartnerSql(database, database);
    await recovery.run(
      `INSERT INTO partner_outbox
        (id, user_id, dedupe_hash, event_type, template, recipient_ciphertext,
         recipient_iv, recipient_tag, recipient_key_id, workflow_reference)
       VALUES (?, ?, ?, 'email_address_claim_notice', 'email_address_claim_notice',
         ?, ?, ?, ?, ?)`,
      ["out_44444444444444444444444444444444", IDS.direct, bytes(32, 17), bytes(1, 1), bytes(12, 2), bytes(16, 3), "recipient-key-v1", "workflow-recover-1"],
    );
    await recovery.run(
      `UPDATE partner_outbox
          SET state = 'claimed', claim_owner = 'worker-old',
              claim_token_hash = decode(repeat('93', 32), 'hex'),
              claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
        WHERE id = ?`,
      ["out_44444444444444444444444444444444"],
    );
    await recovery.run(
      `UPDATE partner_outbox
          SET claim_lease_until = '2000-01-01T00:00:00Z',
              claimed_at = '2000-01-01T00:00:00Z'
        WHERE id = ?`,
      ["out_44444444444444444444444444444444"],
    );
    await recovery.run(
      `UPDATE partner_outbox
          SET claim_owner = 'worker-new', claim_token_hash = decode(repeat('94', 32), 'hex'),
              claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
        WHERE id = ?`,
      ["out_44444444444444444444444444444444"],
    );
    const firstReclaim = await recovery.get<Row>(
      "SELECT reclaim_count, claimed_at, reclaimed_at, claim_lease_until, claim_owner, claim_token_hash FROM partner_outbox WHERE id = ?",
      ["out_44444444444444444444444444444444"],
    );
    expect(firstReclaim).toMatchObject({ reclaim_count: 1, claim_owner: "worker-new" });
    expect(String(firstReclaim?.claimed_at)).not.toContain("2000-01-01");
    expect(firstReclaim?.reclaimed_at).toBeTruthy();
    expect(await recovery.get<Row>(
      `SELECT claim_lease_until > CURRENT_TIMESTAMP AS lease_is_future,
              claim_lease_until <= claimed_at + INTERVAL '2 minutes' AS lease_is_bounded
         FROM partner_outbox WHERE id = ?`,
      ["out_44444444444444444444444444444444"],
    )).toEqual({ lease_is_future: true, lease_is_bounded: true });

    for (let reclaim = 2; reclaim <= 5; reclaim += 1) {
      await recovery.run(
        `UPDATE partner_outbox
            SET claim_lease_until = '2000-01-01T00:00:00Z'
          WHERE id = ?`,
        ["out_44444444444444444444444444444444"],
      );
      await recovery.run(
        `UPDATE partner_outbox
            SET claim_owner = ?, claim_token_hash = decode(repeat(?, 32), 'hex'),
                claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
          WHERE id = ?`,
        [`worker-${reclaim}`, String(94 + reclaim), "out_44444444444444444444444444444444"],
      );
    }
    expect(await recovery.get<Row>(
      "SELECT reclaim_count, claim_owner FROM partner_outbox WHERE id = ?",
      ["out_44444444444444444444444444444444"],
    )).toEqual({ reclaim_count: 5, claim_owner: "worker-5" });
    await recovery.run(
      "UPDATE partner_outbox SET claim_lease_until = '2000-01-01T00:00:00Z' WHERE id = ?",
      ["out_44444444444444444444444444444444"],
    );
    await expect(recovery.run(
      `UPDATE partner_outbox
          SET claim_owner = 'worker-6', claim_token_hash = decode(repeat('99', 32), 'hex'),
              claim_lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes'
        WHERE id = ?`,
      ["out_44444444444444444444444444444444"],
    )).rejects.toThrow(/expired claim|recover|reclaim/i);
  });

  it("reserves and replays transaction idempotency with fingerprint and response status", async () => {
    const first = await withPassedTransactionContext(sql, async (tx) => {
      const reservation = await beginIdempotentMutationInTransaction(tx, {
        actorUserId: IDS.admin,
        operation: "foundation-test",
        keyValue: "foundation-key-1",
        fingerprint: { value: 1, order: "stable" },
      });
      await completeIdempotentMutationInTransaction(tx, reservation.kind === "execute" ? reservation.id : "", { saved: true }, { responseStatus: 201 });
      return reservation;
    });
    expect(first.kind).toBe("execute");
    const replay = await withPassedTransactionContext(sql, (tx) => beginIdempotentMutationInTransaction(tx, {
      actorUserId: IDS.admin,
      operation: "foundation-test",
      keyValue: "foundation-key-1",
      fingerprint: { order: "stable", value: 1 },
    }));
    expect(replay).toMatchObject({ kind: "completed", response: { saved: true }, responseStatus: 201 });
    await expect(withPassedTransactionContext(sql, (tx) => beginIdempotentMutationInTransaction(tx, {
      actorUserId: IDS.admin,
      operation: "foundation-test",
      keyValue: "foundation-key-1",
      fingerprint: { value: 2 },
    }))).rejects.toMatchObject({ code: "idempotency_conflict", status: 409 });
    await withPassedTransactionContext(sql, (tx) => beginIdempotentMutationInTransaction(tx, {
      actorUserId: IDS.admin,
      operation: "foundation-processing",
      keyValue: "foundation-key-2",
      fingerprint: { value: 1 },
    }));
    await expect(withPassedTransactionContext(sql, (tx) => beginIdempotentMutationInTransaction(tx, {
      actorUserId: IDS.admin,
      operation: "foundation-processing",
      keyValue: "foundation-key-2",
      fingerprint: { value: 1 },
    }))).rejects.toMatchObject({ code: "mutation_in_progress", status: 409 });
  });

  it("rolls back a failed transaction and fails before writing on SQLite compatibility", async () => {
    const before = await sql.get<Row>("SELECT display_name FROM partner_profiles WHERE id = ?", [IDS.direct]);
    await expect(withAccountLifecycleTransaction(sql, async (tx) => {
      await tx.run("UPDATE partner_profiles SET display_name = 'Rollback only' WHERE id = ?", [IDS.direct]);
      throw new Error("intentional rollback");
    })).rejects.toThrow("intentional rollback");
    expect(await sql.get<Row>("SELECT display_name FROM partner_profiles WHERE id = ?", [IDS.direct])).toEqual(before);

    let writes = 0;
    const sqlite: PartnerSql = {
      dialect: "sqlite",
      all: async () => [],
      get: async () => undefined,
      run: async () => {
        writes += 1;
        return { changes: 1 };
      },
      transaction: async () => {
        writes += 1;
        throw new Error("SQLite transaction should not start");
      },
    };
    await expect(withAccountLifecycleTransaction(sqlite, async () => undefined)).rejects.toMatchObject({ code: "account_lifecycle_unavailable", status: 503 });
    expect(writes).toBe(0);
  });
});
