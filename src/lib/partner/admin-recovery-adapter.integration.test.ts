import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { withPassedTransactionContext } from "./account-authority";
import {
  adminRecoveryIssuanceBoundary,
} from "./admin-recovery-adapter";
import { acceptRecoveryLink, issueRecoveryLink } from "./recovery";
import {
  queueAdminRecovery,
  setAdminRecoveryIssuanceBoundaryForTests,
} from "./admin-accounts";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import { accountEmailLookupHash, encryptAccountEmail, profileEmailContext } from "./email-identity";
import { AUTH_POLICY } from "./auth-policy";
import { deriveVersionedPartnerToken, hashPartnerToken } from "./account-contracts";
import { bytea } from "./bytea";
import type { PartnerActor } from "./types";

const targetId = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const adminId = "usr_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const roleId = "gra_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const sessionId = "ses_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const targetEmail = "target@example.test";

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

function adminActor(): PartnerActor {
  return {
    sessionId,
    user: {
      id: adminId,
      displayName: "Fictional Administrator",
      username: "admin",
      memberTitle: null,
      language: "en",
      active: true,
    },
    memberships: [],
    modules: { worship: true, rooms: true },
    isAppAdmin: true,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {},
  } as unknown as PartnerActor;
}

describe("administrator recovery issuance adapter", () => {
  let database: PGlite | undefined;

  beforeAll(async () => {
    process.env.PARTNER_EMAIL_TOKEN_KEY_V1 = Buffer.alloc(32, 41).toString("base64");
    database = new PGlite();
    const directory = path.join(process.cwd(), "migrations", "partner");
    const files = (await readdir(directory))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort();
    await database.exec("CREATE ROLE service_role;");
    await database.exec(`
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
      INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Recovery adapter test');
      INSERT INTO locations(id, cluster_id, name, address)
        VALUES (1, 1, 'Recovery adapter test location', '1 Test Street');
    `);
    for (const file of files) await database.exec(await readFile(path.join(directory, file), "utf8"));
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
      VALUES
        ('${targetId}', 'Recovery Target', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${adminId}', 'Recovery Administrator', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
      VALUES ('${roleId}', '${adminId}', 'app_admin', CURRENT_TIMESTAMP, '${adminId}', 'Recovery adapter test');
      INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
      SELECT '${sessionId}', decode(repeat('51', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${adminId}';
    `);
    const encrypted = encryptAccountEmail(targetEmail, profileEmailContext(targetId));
    await database.query(
      `UPDATE partner_profiles
          SET email_lookup_hash = $1, email_ciphertext = $2, email_iv = $3,
              email_tag = $4, email_key_version = $5, email_masked = $6,
              email_verified_at = CURRENT_TIMESTAMP
        WHERE id = $7`,
      [
        bytea(accountEmailLookupHash(targetEmail)),
        bytea(encrypted.ciphertext),
        bytea(encrypted.iv),
        bytea(encrypted.tag),
        encrypted.keyVersion,
        "ta***@example.test",
        targetId,
      ],
    );
    setPartnerDbForTests(new PGlitePartnerSql(database, database));
  }, 30_000);

  afterAll(async () => {
    setAdminRecoveryIssuanceBoundaryForTests(null);
    setPartnerDbForTests(null);
    await database?.close();
  });

  it("queues a real recovery token and encrypted recipient in the passed transaction", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const expiresAt = new Date(Date.now() + AUTH_POLICY.recoveryTokenTtlMs).toISOString();
    const result = await withPassedTransactionContext(
      new PGlitePartnerSql(database as PGlite, database as PGlite),
      (tx) => adminRecoveryIssuanceBoundary.issue({
        tx,
        actorUserId: adminId,
        targetUserId: targetId,
        reason: "Member requested an account recovery link",
        expiresAt,
      }),
    );
    expect(result).toMatchObject({ queued: true, accountId: targetId, expiresAt });
    expect(result).not.toHaveProperty("token");
    expect(result).not.toHaveProperty("path");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    const tokenRow = await database?.query<{ token_hash: Uint8Array; reason: string }>(
      "SELECT token_hash, reason FROM partner_recovery_tokens WHERE id = $1",
      [result.requestId],
    );
    const outboxRow = await database?.query<{
      token_hash: Uint8Array;
      recipient_ciphertext: Uint8Array;
      payload: string;
    }>(
      "SELECT token_hash, recipient_ciphertext, payload::TEXT AS payload FROM partner_outbox WHERE workflow_reference = $1",
      [result.requestId],
    );
    expect(tokenRow?.rows).toHaveLength(1);
    expect(tokenRow?.rows[0]?.token_hash).toBeInstanceOf(Uint8Array);
    const expectedRecoveryToken = deriveVersionedPartnerToken(
      Buffer.alloc(32, 41),
      "account_recovery",
      result.requestId,
    );
    expect(Buffer.from(tokenRow?.rows[0]?.token_hash ?? []).equals(
      createHash("sha256").update(expectedRecoveryToken, "utf8").digest(),
    )).toBe(true);
    expect(tokenRow?.rows[0]?.reason).toBe("Member requested an account recovery link");
    expect(outboxRow?.rows).toHaveLength(1);
    expect(outboxRow?.rows[0]?.token_hash).toBeInstanceOf(Uint8Array);
    expect(outboxRow?.rows[0]?.recipient_ciphertext).toBeInstanceOf(Uint8Array);
    expect(outboxRow?.rows[0]?.payload).not.toContain(targetEmail);
    expect(outboxRow?.rows[0]?.payload).not.toContain("token");
  });

  it("rolls back both recovery and outbox rows when the caller transaction fails", async () => {
    const before = await database?.query<{ count: string }>(
      "SELECT COUNT(*)::TEXT AS count FROM partner_recovery_tokens",
    );
    await expect(withPassedTransactionContext(
      new PGlitePartnerSql(database as PGlite, database as PGlite),
      async (tx) => {
        await adminRecoveryIssuanceBoundary.issue({
          tx,
          actorUserId: adminId,
          targetUserId: targetId,
          reason: "Rollback recovery test",
          expiresAt: new Date(Date.now() + AUTH_POLICY.recoveryTokenTtlMs).toISOString(),
        });
        throw new Error("rollback recovery issuance");
      },
    )).rejects.toThrow("rollback recovery issuance");
    const after = await database?.query<{ count: string; outbox: string }>(
      `SELECT
         (SELECT COUNT(*)::TEXT FROM partner_recovery_tokens) AS count,
         (SELECT COUNT(*)::TEXT FROM partner_outbox) AS outbox`,
    );
    expect(after?.rows[0]?.count).toBe(before?.rows[0]?.count);
    expect(after?.rows[0]?.outbox).toBe("1");
  });

  it("is replay-compatible through the real administrator idempotency boundary", async () => {
    setAdminRecoveryIssuanceBoundaryForTests(adminRecoveryIssuanceBoundary);
    const first = await queueAdminRecovery(
      adminActor(),
      targetId,
      { expectedAccountRevision: 1, reason: "Replay-compatible recovery request" },
      "adapter-replay-1",
    );
    const replay = await queueAdminRecovery(
      adminActor(),
      targetId,
      { expectedAccountRevision: 1, reason: "Replay-compatible recovery request" },
      "adapter-replay-1",
    );
    expect(first.status).toBe(202);
    expect(first.replay).toBe(false);
    expect(replay).toEqual({ ...first, replay: true });
    const rows = await database?.query<{ tokens: string; outbox: string; mutations: string }>(
      `SELECT
         (SELECT COUNT(*)::TEXT FROM partner_recovery_tokens WHERE reason = 'Replay-compatible recovery request') AS tokens,
         (SELECT COUNT(*)::TEXT FROM partner_outbox WHERE event_type = 'account_recovery') AS outbox,
         (SELECT COUNT(*)::TEXT FROM partner_mutation_requests WHERE idempotency_key_hash = $1) AS mutations`,
      [hashPartnerToken("adapter-replay-1")],
    );
    expect(rows?.rows[0]).toEqual({ tokens: "1", outbox: "2", mutations: "1" });
  });

  it("issues leader recovery from the DB clock and rejects the exact expiry boundary", async () => {
    const first = await issueRecoveryLink(adminActor(), {
      userId: targetId,
      reason: "Database-clock recovery issuance",
    });
    const firstRow = await database?.query<{
      created_at: string;
      expires_at: string;
      database_now: string;
      token_hash: Uint8Array;
    }>(
      `SELECT created_at, expires_at, CURRENT_TIMESTAMP AS database_now, token_hash
         FROM partner_recovery_tokens WHERE id = $1`,
      [first.id],
    );
    const row = firstRow?.rows[0];
    expect(row).toBeTruthy();
    expect(first.createdAt).toBe(new Date(row?.created_at ?? "").toISOString());
    expect(first.expiresAt).toBe(new Date(row?.expires_at ?? "").toISOString());
    expect(Date.parse(first.expiresAt) - Date.parse(first.createdAt)).toBe(15 * 60 * 1000);
    expect(Date.parse(first.expiresAt)).toBeLessThanOrEqual(
      Date.parse(new Date(row?.database_now ?? "").toISOString()) + 15 * 60 * 1000,
    );
    expect(row?.token_hash).toBeInstanceOf(Uint8Array);
    const firstOutbox = await database?.query<{ payload: string; token_reference: string }>(
      `SELECT payload::TEXT AS payload, token_reference
         FROM partner_outbox WHERE workflow_reference = $1`,
      [first.id],
    );
    expect(firstOutbox?.rows).toHaveLength(1);
    expect(firstOutbox?.rows[0]?.payload).toContain(first.expiresAt);
    expect(firstOutbox?.rows[0]?.token_reference).toBe(first.id);

    const firstToken = deriveVersionedPartnerToken(
      Buffer.alloc(32, 41),
      "account_recovery",
      first.id,
    );
    await database?.query(
      "UPDATE partner_recovery_tokens SET expires_at = CURRENT_TIMESTAMP WHERE id = $1",
      [first.id],
    );
    await expect(acceptRecoveryLink(firstToken)).rejects.toMatchObject({
      code: "recovery_unavailable",
      status: 404,
    });

    const second = await issueRecoveryLink(adminActor(), {
      userId: targetId,
      reason: "Database-clock recovery boundary",
    });
    const secondToken = deriveVersionedPartnerToken(
      Buffer.alloc(32, 41),
      "account_recovery",
      second.id,
    );
    await database?.query(
      "UPDATE partner_recovery_tokens SET expires_at = CURRENT_TIMESTAMP + INTERVAL '1 second' WHERE id = $1",
      [second.id],
    );
    await expect(acceptRecoveryLink(secondToken)).resolves.toMatchObject({
      enrollment: { token: expect.any(String) },
    });
  }, 15_000);
});
