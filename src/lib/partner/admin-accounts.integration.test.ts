import { afterEach, beforeAll, afterAll, describe, expect, it } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  decodeAdminAccountCursor,
  encodeAdminAccountCursor,
  normalizeReason,
  parseDirectoryLimit,
  parseExpectedRevision,
} from "./admin-account-contracts";
import {
  getAdminAccount,
  listAdminAudit,
  listAdminAccounts,
  mutateAdminModule,
  mutateAdminAccountLifecycle,
  queueAdminRecovery,
  searchAdminAccounts,
  setAdminLifecycleNoticeBoundaryForTests,
  setAdminRecoveryIssuanceBoundaryForTests,
  updateAdminAccount,
} from "./admin-accounts";
import { deriveVersionedPartnerToken, hashPartnerToken } from "./account-contracts";
import { AUTH_POLICY } from "./auth-policy";
import { adminRecoveryIssuanceBoundary } from "./admin-recovery-adapter";
import { acceptRecoveryLink } from "./recovery";
import { accountEmailLookupHash, encryptAccountEmail, profileEmailContext } from "./email-identity";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import type { PartnerActor } from "./types";

const accountId = "usr_11111111111111111111111111111111";
const adminId = "usr_22222222222222222222222222222222";
const unverifiedId = "usr_33333333333333333333333333333333";
const adminRoleId = "gra_11111111111111111111111111111111";
const adminSessionId = "ses_11111111111111111111111111111111";
const verifiedEmail = "verified_%tag@example.test";
const deterministicPartnerToken = deriveVersionedPartnerToken(
  Buffer.alloc(32, 91),
  "account_recovery",
  "rcv_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
);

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

function compatibilityDb(): PartnerSql {
  return {
    dialect: "sqlite",
    async all() { return []; },
    async get() { return undefined; },
    async run() { return { changes: 0 }; },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>) { return work(this); },
  };
}

describe("administrator account domain contracts", () => {
  let database: PGlite | undefined;

  beforeAll(async () => {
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
      INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Admin account test');
      INSERT INTO locations(id, cluster_id, name, address)
        VALUES (1, 1, 'Admin account test location', '1 Test Street');
    `);
    for (const file of files) await database.exec(await readFile(path.join(directory, file), "utf8"));
    const verifiedEmailHash = accountEmailLookupHash(verifiedEmail).toString("hex");
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
      VALUES
        ('${accountId}', 'Pending Verification Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${unverifiedId}', 'Unverified Pending Member', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${adminId}', 'Fictional Administrator', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
      VALUES ('${adminRoleId}', '${adminId}', 'app_admin', CURRENT_TIMESTAMP, '${adminId}', 'Admin account test');
      INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
      SELECT '${adminSessionId}', decode(repeat('51', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${adminId}';
      UPDATE partner_profiles
         SET email_lookup_hash = decode('${verifiedEmailHash}', 'hex'),
             email_ciphertext = decode(repeat('22', 16), 'hex'),
             email_iv = decode(repeat('33', 12), 'hex'),
             email_tag = decode(repeat('44', 16), 'hex'),
             email_key_version = 1,
             email_masked = 'pe***@example.test',
             email_verified_at = CURRENT_TIMESTAMP
       WHERE id = '${accountId}';
      INSERT INTO partner_email_auth_tokens
        (id, token_hash, user_id, purpose, email_lookup_hash, email_ciphertext,
         email_iv, email_tag, email_key_version, email_masked, auth_generation,
         created_at, expires_at)
      SELECT 'eml_11111111111111111111111111111111', decode(repeat('55', 32), 'hex'),
             id, 'email_verification', decode(repeat('66', 32), 'hex'),
             decode(repeat('77', 16), 'hex'), decode(repeat('88', 12), 'hex'),
             decode(repeat('99', 16), 'hex'), 1, 'pe***@example.test', auth_generation,
             CURRENT_TIMESTAMP, '2099-01-01T00:00:00Z'
        FROM partner_profiles WHERE id = '${accountId}';
      INSERT INTO partner_email_auth_tokens
        (id, token_hash, user_id, purpose, email_lookup_hash, email_ciphertext,
         email_iv, email_tag, email_key_version, email_masked, auth_generation,
         created_at, expires_at)
      SELECT 'eml_22222222222222222222222222222222', decode(repeat('aa', 32), 'hex'),
             id, 'email_verification', decode(repeat('bb', 32), 'hex'),
             decode(repeat('cc', 16), 'hex'), decode(repeat('dd', 12), 'hex'),
             decode(repeat('ee', 16), 'hex'), 1, 'un***@example.test', auth_generation,
             CURRENT_TIMESTAMP, '2099-01-01T00:00:00Z'
        FROM partner_profiles WHERE id = '${unverifiedId}';
    `);
    const encryptedEmail = encryptAccountEmail(verifiedEmail, profileEmailContext(accountId));
    await database.query(
      `UPDATE partner_profiles
          SET email_ciphertext = $1, email_iv = $2, email_tag = $3, email_key_version = $4
        WHERE id = $5`,
      [encryptedEmail.ciphertext, encryptedEmail.iv, encryptedEmail.tag, encryptedEmail.keyVersion, accountId],
    );
    setPartnerDbForTests(new PGlitePartnerSql(database, database));
  }, 30_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    await database?.close();
  });

  afterEach(() => {
    setAdminRecoveryIssuanceBoundaryForTests(null);
    setAdminLifecycleNoticeBoundaryForTests(null);
  });

  it("keeps directory cursors opaque and round-trippable", () => {
    const cursor = encodeAdminAccountCursor("Fictional Administrator", accountId);
    expect(cursor).not.toContain("Fictional Administrator");
    expect(decodeAdminAccountCursor(cursor)).toEqual({
      displayName: "Fictional Administrator",
      id: accountId,
    });
    expect(decodeAdminAccountCursor("not-a-cursor")).toBeNull();
  });

  it("enforces bounded reasons, positive revisions, and 50-row directory cap", () => {
    expect(parseDirectoryLimit(undefined)).toBe(25);
    expect(parseDirectoryLimit("50")).toBe(50);
    expect(() => parseDirectoryLimit("51")).toThrow("invalid_limit");
    expect(parseExpectedRevision(1)).toBe(1);
    expect(() => parseExpectedRevision(0)).toThrow("invalid_revision");
    expect(normalizeReason("Admin verified the account request")).toBe("Admin verified the account request");
    expect(() => normalizeReason("x")).toThrow("invalid_reason");
  });

  it("fails closed on the compatibility database instead of exposing account data", async () => {
    setPartnerDbForTests(compatibilityDb());
    await expect(getAdminAccount(accountId)).rejects.toMatchObject({
      code: "admin_accounts_unavailable",
      status: 503,
    });
    setPartnerDbForTests(new PGlitePartnerSql(database as PGlite, database as PGlite));
  });

  it("returns pending and verified DTOs without carrying contact ciphertext or pending address data", async () => {
    const pending = await getAdminAccount(accountId);
    expect(pending.verificationState).toBe("verified");
    expect(pending.emailMasked).toBe("pe***@example.test");
    expect(pending.effectiveState).toBe("operational");
    expect(pending.modules.worship).toMatchObject({
      source: "none",
      catalog: "active",
      effective: false,
    });
    expect(pending).not.toHaveProperty("emailCiphertext");
    expect(pending).not.toHaveProperty("emailLookupHash");
    expect(pending).not.toHaveProperty("phone");
    expect(pending).not.toHaveProperty("credentialId");

    const pendingVerification = await getAdminAccount(unverifiedId);
    expect(pendingVerification.verificationState).toBe("pending");
    expect(pendingVerification.effectiveState).toBe("pending_verification");
    expect(pendingVerification.emailMasked).toBeNull();
    expect(pendingVerification.modules.rooms.effective).toBe(false);
    expect((await getAdminAccount(adminId)).effectiveState).toBe("pending_verification");

    const directory = await listAdminAccounts({ limit: 1 });
    expect(directory.accounts).toHaveLength(1);
    expect(directory.nextCursor).toBeTruthy();
    expect(directory.accounts[0]).not.toHaveProperty("emailCiphertext");
    const operational = await listAdminAccounts({ status: "operational", limit: 50 });
    expect(operational.accounts.map((account) => account.id)).toContain(accountId);
    expect(operational.accounts.map((account) => account.id)).not.toContain(unverifiedId);
    expect(operational.accounts.map((account) => account.id)).not.toContain(adminId);

    const byEmail = await searchAdminAccounts({ email: verifiedEmail });
    expect(byEmail.accounts.map((account) => account.id)).toEqual([accountId]);
    const searchFirst = await searchAdminAccounts({ displayName: "Member", limit: 1 });
    expect(searchFirst.nextCursor).toBeTruthy();
    const searchSecond = await searchAdminAccounts({
      displayName: "Member",
      cursor: searchFirst.nextCursor,
      limit: 1,
    });
    expect(searchSecond.accounts).toHaveLength(1);
  });

  it("serializes module changes through the canonical transaction and revision", async () => {
    const actor = {
      sessionId: adminSessionId,
      user: {
        id: adminId,
        displayName: "Fictional Administrator",
        username: null,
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
    const enabled = await mutateAdminModule(
      actor,
      accountId,
      "rooms",
      { enabled: true, reason: "Enable rooms for verified member", expectedAccessRevision: 1 },
      "admin-module-enable-1",
    );
    expect(enabled.status).toBe(200);
    expect((enabled.body as { accountRevision: number }).accountRevision).toBe(2);

    const replay = await mutateAdminModule(
      actor,
      accountId,
      "rooms",
      { enabled: true, reason: "Enable rooms for verified member", expectedAccessRevision: 1 },
      "admin-module-enable-1",
    );
    expect(replay.replay).toBe(true);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(enabled.body);

    const disabled = await mutateAdminModule(
      actor,
      accountId,
      "rooms",
      { enabled: false, reason: "Pause rooms during review", expectedAccessRevision: 2 },
      "admin-module-disable-1",
    );
    expect(disabled.status).toBe(200);
    expect((disabled.body as { accountRevision: number }).accountRevision).toBe(3);
    const moduleAudit = await database?.query<{ resource_id: string; after_json: string }>(
      `SELECT resource_id, after_json
         FROM partner_audit_events
        WHERE action = 'admin.module.disabled' AND resource_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [accountId],
    );
    expect(moduleAudit?.rows[0]?.resource_id).toBe(accountId);
    expect(moduleAudit?.rows[0]?.after_json).toContain('"module":"rooms"');

    await expect(mutateAdminModule(
      actor,
      unverifiedId,
      "rooms",
      { enabled: true, reason: "Attempt pending member access", expectedAccessRevision: 1 },
      "admin-module-pending-1",
    )).rejects.toMatchObject({ code: "email_verification_required", status: 409 });
  });

  it("fails lifecycle closed before any reservation or state change without notices", async () => {
    const actor = {
      sessionId: adminSessionId,
      user: { id: adminId, active: true },
    } as unknown as PartnerActor;
    const before = await database?.query<{ lifecycle_state: string; account_revision: number }>(
      "SELECT lifecycle_state, account_revision FROM partner_profiles WHERE id = $1",
      [unverifiedId],
    );
    await expect(mutateAdminAccountLifecycle(
      actor,
      unverifiedId,
      { action: "suspend", expectedAccountRevision: 1, reason: "Pause pending account" },
      "admin-lifecycle-without-notice",
    )).rejects.toMatchObject({ code: "lifecycle_notice_unavailable", status: 503 });
    const after = await database?.query<{ lifecycle_state: string; account_revision: number; audits: string; mutations: string; outbox: string }>(
      `SELECT lifecycle_state, account_revision,
         (SELECT COUNT(*)::TEXT FROM partner_audit_events WHERE resource_id = $1 AND action LIKE 'admin.account_lifecycle.%') AS audits,
         (SELECT COUNT(*)::TEXT FROM partner_mutation_requests WHERE idempotency_key_hash = $2) AS mutations,
         (SELECT COUNT(*)::TEXT FROM partner_outbox WHERE user_id = $1 AND event_type = 'account_lifecycle_notice') AS outbox
         FROM partner_profiles WHERE id = $1`,
      [unverifiedId, hashPartnerToken("admin-lifecycle-without-notice")],
    );
    expect(after?.rows[0]).toMatchObject({
      lifecycle_state: before?.rows[0]?.lifecycle_state,
      account_revision: before?.rows[0]?.account_revision,
      audits: "0",
      mutations: "0",
      outbox: "0",
    });
  });

  it("runs non-destructive lifecycle transitions atomically and holds approval", async () => {
    const actor = {
      sessionId: adminSessionId,
      user: {
        id: adminId,
        displayName: "Fictional Administrator",
        username: null,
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
    setAdminLifecycleNoticeBoundaryForTests({ enqueue: async () => undefined });
    await expect(mutateAdminAccountLifecycle(
      actor,
      unverifiedId,
      { action: "suspend", expectedAccountRevision: 1, reason: "Suspend pending account" },
      "admin-lifecycle-pending-suspend",
    )).resolves.toMatchObject({ status: 200 });
    await expect(getAdminAccount(unverifiedId)).resolves.toMatchObject({ effectiveState: "suspended" });
    await expect(mutateAdminAccountLifecycle(
      actor,
      unverifiedId,
      { action: "reactivate", expectedAccountRevision: 2, reason: "Reactivate pending account" },
      "admin-lifecycle-pending-reactivate",
    )).resolves.toMatchObject({ status: 200 });
    const suspended = await mutateAdminAccountLifecycle(
      actor,
      accountId,
      { action: "suspend", expectedAccountRevision: 3, reason: "Pause account for review" },
      "admin-lifecycle-suspend-1",
    );
    expect(suspended.status).toBe(200);
    expect((suspended.body as { lifecycleState: string }).lifecycleState).toBe("suspended");

    const reactivated = await mutateAdminAccountLifecycle(
      actor,
      accountId,
      { action: "reactivate", expectedAccountRevision: 4, reason: "Review completed safely" },
      "admin-lifecycle-reactivate-1",
    );
    expect((reactivated.body as { lifecycleState: string }).lifecycleState).toBe("operational");

    const review = await mutateAdminAccountLifecycle(
      actor,
      accountId,
      { action: "begin_deletion_review", expectedAccountRevision: 5, reason: "Request account review" },
      "admin-lifecycle-review-1",
    );
    expect(review.status).toBe(201);
    const reviewBody = review.body as { accountRevision: number; pendingReview: { id: string } };
    expect(reviewBody.accountRevision).toBe(6);

    const cancelled = await mutateAdminAccountLifecycle(
      actor,
      accountId,
      {
        action: "cancel_deletion_review",
        expectedAccountRevision: 6,
        reviewId: reviewBody.pendingReview.id,
        reason: "Keep account active after review",
      },
      "admin-lifecycle-cancel-1",
    );
    expect((cancelled.body as { lifecycleState: string }).lifecycleState).toBe("operational");

    await expect(mutateAdminAccountLifecycle(
      actor,
      accountId,
      { action: "approve_deletion_review", expectedAccountRevision: 7, reviewId: reviewBody.pendingReview.id, reason: "Approve review" },
      "admin-lifecycle-approval-1",
    )).rejects.toMatchObject({ code: "lifecycle_approval_pending", status: 503 });

    const revisionBeforeRecovery = await database?.query<{ account_revision: number }>(
      "SELECT account_revision FROM partner_profiles WHERE id = $1",
      [accountId],
    );
    const auditBeforeRecovery = await database?.query<{ count: string }>(
      "SELECT COUNT(*)::TEXT AS count FROM partner_audit_events WHERE action = 'admin.account_recovery.requested' AND resource_id = $1",
      [accountId],
    );
    const outboxBeforeRecovery = await database?.query<{ count: string }>(
      "SELECT COUNT(*)::TEXT AS count FROM partner_outbox WHERE user_id = $1 AND event_type = 'account_recovery'",
      [accountId],
    );
    const unavailableRecovery = queueAdminRecovery(
      actor,
      accountId,
      { expectedAccountRevision: 7, reason: "Issue verified account recovery" },
      "admin-recovery-issue-1",
    );
    await expect(unavailableRecovery).rejects.toMatchObject({ code: "recovery_unavailable", status: 503 });
    const afterUnavailable = await database?.query<{ account_revision: number }>(
      "SELECT account_revision FROM partner_profiles WHERE id = $1",
      [accountId],
    );
    const auditAfterUnavailable = await database?.query<{ count: string }>(
      "SELECT COUNT(*)::TEXT AS count FROM partner_audit_events WHERE action = 'admin.account_recovery.requested' AND resource_id = $1",
      [accountId],
    );
    const outboxAfterUnavailable = await database?.query<{ count: string }>(
      "SELECT COUNT(*)::TEXT AS count FROM partner_outbox WHERE user_id = $1 AND event_type = 'account_recovery'",
      [accountId],
    );
    expect(revisionBeforeRecovery?.rows[0]?.account_revision).toBe(7);
    expect(afterUnavailable?.rows[0]?.account_revision).toBe(7);
    expect(auditBeforeRecovery?.rows[0]?.count).toBe(auditAfterUnavailable?.rows[0]?.count);
    expect(outboxBeforeRecovery?.rows[0]?.count).toBe(outboxAfterUnavailable?.rows[0]?.count);

    setAdminRecoveryIssuanceBoundaryForTests(adminRecoveryIssuanceBoundary);
    const recovery = await queueAdminRecovery(
      actor,
      accountId,
      { expectedAccountRevision: 7, reason: "Issue verified account recovery" },
      "admin-recovery-issue-1",
    );
    expect(recovery.status).toBe(202);
    expect(recovery.body).toMatchObject({
      queued: true,
      accountId,
      provider: "pending_auth_integration",
    });
    const databaseClock = await database?.query<{ current_timestamp: string }>(
      "SELECT CURRENT_TIMESTAMP::TEXT AS current_timestamp",
    );
    const recoveryDeltaMs = (
      Date.parse((recovery.body as { expiresAt: string }).expiresAt)
      - Date.parse(databaseClock?.rows[0]?.current_timestamp ?? "")
    );
    expect(recoveryDeltaMs).toBeGreaterThanOrEqual(AUTH_POLICY.recoveryTokenTtlMs - 2_000);
    expect(recoveryDeltaMs).toBeLessThanOrEqual(AUTH_POLICY.recoveryTokenTtlMs + 2_000);
    expect(recovery.body).not.toHaveProperty("token");
    expect(recovery.body).not.toHaveProperty("path");
    expect(recovery.body).not.toHaveProperty("email");
    expect(Object.keys(recovery.body as object).sort()).toEqual([
      "accountId",
      "expiresAt",
      "provider",
      "queued",
      "requestId",
    ]);

    const replay = await queueAdminRecovery(
      actor,
      accountId,
      { expectedAccountRevision: 7, reason: "Issue verified account recovery" },
      "admin-recovery-issue-1",
    );
    expect(replay.replay).toBe(true);
    expect(replay.status).toBe(202);
    expect(replay.body).toEqual(recovery.body);
    const recoveryBody = recovery.body as { requestId: string };
    expect(recoveryBody.requestId).toMatch(/^rcv_[a-f0-9]{32}$/);
    const durableRows = await database?.query<{ tokens: string; outbox: string; audit: string; revision: number }>(
      `SELECT
         (SELECT COUNT(*)::TEXT FROM partner_recovery_tokens WHERE id = $2) AS tokens,
         (SELECT COUNT(*)::TEXT FROM partner_outbox WHERE workflow_reference = $2) AS outbox,
         (SELECT COUNT(*)::TEXT FROM partner_audit_events WHERE action = 'admin.account_recovery.requested' AND resource_id = $1) AS audit,
         (SELECT account_revision FROM partner_profiles WHERE id = $1) AS revision`,
      [accountId, recoveryBody.requestId],
    );
    expect(durableRows?.rows[0]).toMatchObject({ tokens: "1", outbox: "1", audit: "1", revision: 8 });

    const concreteAdapter = adminRecoveryIssuanceBoundary;
    setAdminRecoveryIssuanceBoundaryForTests({
      issue: async (input) => {
        await concreteAdapter.issue(input);
        throw new Error("simulated recovery issuance failure");
      },
    });
    await expect(queueAdminRecovery(
      actor,
      accountId,
      { expectedAccountRevision: 8, reason: "Issue rollback recovery" },
      "admin-recovery-rollback-1",
    )).rejects.toThrow("simulated recovery issuance failure");
    const afterRollback = await database?.query<{ tokens: string; outbox: string; audit: string; revision: number; mutation: string }>(
      `SELECT
         (SELECT COUNT(*)::TEXT FROM partner_recovery_tokens WHERE target_user_id = $1) AS tokens,
         (SELECT COUNT(*)::TEXT FROM partner_outbox WHERE user_id = $1 AND event_type = 'account_recovery') AS outbox,
         (SELECT COUNT(*)::TEXT FROM partner_audit_events WHERE action = 'admin.account_recovery.requested' AND resource_id = $1) AS audit,
         (SELECT account_revision FROM partner_profiles WHERE id = $1) AS revision,
         (SELECT COUNT(*)::TEXT FROM partner_mutation_requests WHERE idempotency_key_hash = $2) AS mutation`,
      [accountId, hashPartnerToken("admin-recovery-rollback-1")],
    );
    expect(afterRollback?.rows[0]).toMatchObject({ tokens: "1", outbox: "1", audit: "1", revision: 8, mutation: "0" });

    setAdminRecoveryIssuanceBoundaryForTests({
      issue: async () => ({
        queued: true,
        requestId: "rcv_33333333333333333333333333333333",
        accountId,
        expiresAt: "2099-01-01T00:00:00.000Z",
        provider: "pending_auth_integration",
        token: "must-not-escape",
      } as never),
    });
    await expect(queueAdminRecovery(
      actor,
      accountId,
      { expectedAccountRevision: 8, reason: "Reject malformed recovery receipt" },
      "admin-recovery-invalid-receipt",
    )).rejects.toMatchObject({ code: "recovery_unavailable", status: 503 });
  });

  it("uses the frozen DB recovery lifetime through the queue at both expiry boundaries", async () => {
    const actor = {
      sessionId: adminSessionId,
      user: { id: adminId, active: true },
      memberships: [],
      modules: { worship: true, rooms: true },
      isAppAdmin: true,
      ageGroupIds: [],
      managedGroupIds: [],
      managedUnitIds: [],
      capabilities: {},
    } as unknown as PartnerActor;
    setAdminRecoveryIssuanceBoundaryForTests(adminRecoveryIssuanceBoundary);
    const current = await database?.query<{ account_revision: number }>(
      "SELECT account_revision FROM partner_profiles WHERE id = $1",
      [accountId],
    );
    const exact = await queueAdminRecovery(
      actor,
      accountId,
      { expectedAccountRevision: Number(current?.rows[0]?.account_revision ?? 1), reason: "Test exact recovery expiry" },
      "admin-recovery-boundary-exact",
    );
    const exactBody = exact.body as { requestId: string; expiresAt: string };
    const exactToken = deriveVersionedPartnerToken(
      Buffer.alloc(32, 41),
      "account_recovery",
      exactBody.requestId,
    );
    const exactDelta = await database?.query<{ delta: string }>(
      `SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) * 1000 AS delta
         FROM partner_recovery_tokens WHERE id = $1`,
      [exactBody.requestId],
    );
    expect(Number(exactDelta?.rows[0]?.delta)).toBe(AUTH_POLICY.recoveryTokenTtlMs);
    await database?.query(
      "UPDATE partner_recovery_tokens SET expires_at = CURRENT_TIMESTAMP WHERE id = $1",
      [exactBody.requestId],
    );
    await expect(acceptRecoveryLink(exactToken)).rejects.toMatchObject({
      code: "recovery_unavailable",
      status: 404,
    });

    const nextRevision = await database?.query<{ account_revision: number }>(
      "SELECT account_revision FROM partner_profiles WHERE id = $1",
      [accountId],
    );
    const future = await queueAdminRecovery(
      actor,
      accountId,
      { expectedAccountRevision: Number(nextRevision?.rows[0]?.account_revision ?? 1), reason: "Test future recovery expiry" },
      "admin-recovery-boundary-future",
    );
    const futureBody = future.body as { requestId: string; expiresAt: string };
    const futureToken = deriveVersionedPartnerToken(
      Buffer.alloc(32, 41),
      "account_recovery",
      futureBody.requestId,
    );
    await database?.query(
      "UPDATE partner_recovery_tokens SET expires_at = CURRENT_TIMESTAMP + INTERVAL '1 second' WHERE id = $1",
      [futureBody.requestId],
    );
    await expect(acceptRecoveryLink(futureToken)).resolves.toMatchObject({
      enrollment: { token: expect.any(String) },
    });
    await database?.exec("DELETE FROM partner_restricted_enrollment_sessions");
  });

  it("stores profile audit indicators without profile-value snapshots", async () => {
    const actor = {
      sessionId: adminSessionId,
      user: { id: adminId, active: true },
    } as unknown as PartnerActor;
    const current = await database?.query<{ account_revision: number }>(
      "SELECT account_revision FROM partner_profiles WHERE id = $1",
      [adminId],
    );
    const expectedAccountRevision = Number(current?.rows[0]?.account_revision ?? 1);
    const result = await updateAdminAccount(
      actor,
      adminId,
      {
        displayName: "Fictional Administrator Updated",
        expectedAccountRevision,
        reason: "Correct the administrator display label",
      },
      "admin-profile-audit-1",
    );
    expect(result.status).toBe(200);
    const audit = await database?.query<{ before_json: string; after_json: string }>(
      `SELECT before_json, after_json
         FROM partner_audit_events
        WHERE action = 'admin.account_profile.updated' AND resource_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [adminId],
    );
    expect(audit?.rows[0]?.before_json).not.toContain("Fictional Administrator");
    expect(audit?.rows[0]?.after_json).not.toContain("Fictional Administrator Updated");
    expect(JSON.parse(audit?.rows[0]?.after_json ?? "{}")).toMatchObject({
      accountRevision: expectedAccountRevision + 1,
      reason: "Correct the administrator display label",
      displayNameChanged: true,
      memberTitleChanged: false,
    });
  });

  it("sanitizes unknown and compound audit values on read", async () => {
    await database?.query(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, action, resource_type, resource_id, before_json, after_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)`,
      [
        "aud_99999999999999999999999999999999",
        adminId,
        "admin.test.sanitizer",
        "account",
        accountId,
        JSON.stringify({ accountId, token: "secret-token", nested: { email: "secret@example.test" }, values: [{ token: "secret" }] }),
        JSON.stringify({ reason: "bounded reason", unknown: "discard", accountId: { token: "compound-secret" } }),
      ],
    );
    const result = await listAdminAudit({ accountId });
    const event = result.events.find((entry) => entry.id === "aud_99999999999999999999999999999999");
    expect(event?.before).toEqual({ accountId });
    expect(event?.after).toEqual({ reason: "bounded reason", accountId: {} });
  });

  it("rejects sensitive reasons and scrubs sensitive historical reason text", async () => {
    const actor = {
      sessionId: adminSessionId,
      user: { id: adminId, active: true },
    } as unknown as PartnerActor;
    const current = await database?.query<{ account_revision: number; audits: string }>(
      `SELECT account_revision,
         (SELECT COUNT(*)::TEXT FROM partner_audit_events
           WHERE action = 'admin.account_profile.updated' AND resource_id = $1) AS audits
         FROM partner_profiles WHERE id = $1`,
      [adminId],
    );
    const expectedAccountRevision = Number(current?.rows[0]?.account_revision ?? 1);
    const auditCountBefore = current?.rows[0]?.audits;
    const sensitiveReasons = [
      "Send the reset link to secret@example.test",
      "Use https://lvzion.example/recover?token=secret-value",
      "Authorization: Bearer secret-value",
      "credential=secret-value",
      `Review the recovery request ${deterministicPartnerToken}`,
    ];
    expect(deterministicPartnerToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const [index, reason] of sensitiveReasons.entries()) {
      await expect(updateAdminAccount(
        actor,
        adminId,
        { displayName: "Fictional Administrator Safe", expectedAccountRevision, reason },
        `admin-profile-sensitive-reason-${index}`,
      )).rejects.toMatchObject({ code: "invalid_reason", status: 400 });
    }
    const unchanged = await database?.query<{ account_revision: number; audits: string }>(
      `SELECT account_revision,
         (SELECT COUNT(*)::TEXT FROM partner_audit_events
           WHERE action = 'admin.account_profile.updated' AND resource_id = $1) AS audits
         FROM partner_profiles WHERE id = $1`,
      [adminId],
    );
    expect(unchanged?.rows[0]?.account_revision).toBe(expectedAccountRevision);
    expect(unchanged?.rows[0]?.audits).toBe(auditCountBefore);

    await database?.query(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, action, resource_type, resource_id, before_json, after_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)`,
      [
        "aud_88888888888888888888888888888888",
        adminId,
        "admin.test.sensitive-reason",
        "account",
        accountId,
        JSON.stringify({ reason: `Recovery token ${deterministicPartnerToken}` }),
        JSON.stringify({
          reason: `Recovery token ${deterministicPartnerToken}`,
          provider: `Authorization: Bearer ${deterministicPartnerToken}`,
        }),
      ],
    );
    const result = await listAdminAudit({ accountId });
    const event = result.events.find((entry) => entry.id === "aud_88888888888888888888888888888888");
    expect(event?.before).toEqual({});
    expect(event?.after).toEqual({});
    expect(JSON.stringify(event)).not.toContain("secret@example.test");
    expect(JSON.stringify(event)).not.toContain("secret-value");
  });
});
