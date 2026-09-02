import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  decodeAdminInvitationCursor,
  encodeAdminInvitationCursor,
  isSafeAdminInvitationDto,
  parseAdminInvitationStatusFilter,
  type AdminInvitationDto,
} from "./admin-account-contracts";
import {
  cancelAdminInvitation,
  createAdminInvitation,
  getAdminInvitation,
  listAdminInvitations,
  replaceAdminInvitation,
  setAdminInvitationDeliveryBoundaryForTests,
} from "./admin-invitations";
import {
  mutateAdminAccountLifecycle,
  setAdminLifecycleNoticeBoundaryForTests,
} from "./admin-accounts";
import { hashPartnerToken } from "./account-contracts";
import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import type { PartnerActor } from "./types";

const adminId = "usr_1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a";
const memberId = "usr_2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b";
const suspendedId = "usr_3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c";
const admin2Id = "usr_4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e";
const adminRoleId = "gra_4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d";
const admin2RoleId = "gra_5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f";
const admin2SessionId = "ses_7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a";
const adminSessionId = "ses_5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e";
const memberSessionId = "ses_6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f";
const nonAdminId = "usr_8d8d8d8d8d8d8d8d8d8d8d8d8d8d8d8d";
const nonAdminSessionId = "ses_9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e9e";
const ageGroupId = "agp_7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a";
const groupId = "grp_8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b";
const unitId = "unt_9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c";
const membershipId = "mem_0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d";
const appointmentId = "lap_1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e";
const inviteeEmail = "fictional.invitee@example.test";
const inviteePhone = "+17025550143";

process.env.PARTNER_INVITATION_CONTACT_ENCRYPTION_KEY_V1 =
  Buffer.alloc(32, 7).toString("base64");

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
 * Deterministic recording adapter. It delegates to the real PGlite handle so
 * the write still happens, while capturing the exact query order so a lock
 * inversion cannot hide behind a passing write.
 */
class RecordingPartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(private readonly inner: PartnerSql, private readonly calls: RecordedCall[]) {}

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
    return this.inner.transaction((tx) => work(new RecordingPartnerSql(tx, this.calls)));
  }
}

function advisoryKeys(calls: readonly RecordedCall[]): string[] {
  return calls
    .filter((call) => call.query.includes("pg_advisory_xact_lock"))
    .map((call) => String(call.params[0] ?? ""));
}

function firstRowLockIndex(calls: readonly RecordedCall[]): number {
  return calls.findIndex((call) => call.query.includes("FOR UPDATE"));
}

function namedInvitationLockIndex(calls: readonly RecordedCall[], invitationId: string): number {
  return calls.findIndex((call) =>
    call.query.includes("FROM partner_invitations")
    && call.query.includes("FOR UPDATE")
    && call.params.includes(invitationId));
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

function adminActor(overrides: Partial<{ sessionId: string; userId: string }> = {}): PartnerActor {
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
    isAppAdmin: true,
    ageGroupIds: [],
    managedGroupIds: [],
    managedUnitIds: [],
    capabilities: {},
  } as unknown as PartnerActor;
}

describe("administrator invitation domain contracts", () => {
  let database: PGlite | undefined;
  let delivered: Array<{ invitationId: string; ledgerStatusAtDispatch: string | undefined }> = [];

  async function count(query: string, params: unknown[] = []): Promise<number> {
    const result = await database?.query<{ count: string }>(query, params);
    return Number(result?.rows[0]?.count ?? -1);
  }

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
      INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Invitation test');
      INSERT INTO locations(id, cluster_id, name, address)
        VALUES (1, 1, 'Invitation test location', '2 Test Street');
    `);
    for (const file of files) await database.exec(await readFile(path.join(directory, file), "utf8"));
    await database.exec(`
      INSERT INTO partner_profiles(id, display_name, active, lifecycle_state, created_at, updated_at)
      VALUES
        ('${adminId}', 'Fictional Administrator', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${admin2Id}', 'Fictional Second Administrator', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${memberId}', 'Fictional Group Leader', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${nonAdminId}', 'Fictional Ordinary Member', 1, 'operational', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${suspendedId}', 'Fictional Suspended Member', 1, 'suspended', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_global_role_appointments
        (id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
      VALUES
        ('${adminRoleId}', '${adminId}', 'app_admin', CURRENT_TIMESTAMP, '${adminId}', 'Invitation test'),
        ('${admin2RoleId}', '${admin2Id}', 'app_admin', CURRENT_TIMESTAMP, '${adminId}', 'Invitation test');
      INSERT INTO partner_password_credentials(user_id, password_salt, password_hash, algorithm)
      VALUES
        ('${adminId}', decode(repeat('61', 16), 'hex'), decode(repeat('62', 64), 'hex'), 'scrypt-v1'),
        ('${admin2Id}', decode(repeat('63', 16), 'hex'), decode(repeat('64', 64), 'hex'), 'scrypt-v1');
      INSERT INTO partner_age_groups(id, name, created_at, updated_at)
      VALUES ('${ageGroupId}', 'Fictional Age Group', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_groups(id, age_group_id, name, created_at, updated_at)
      VALUES ('${groupId}', '${ageGroupId}', 'Fictional Group', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_units(id, age_group_id, group_id, name, created_at, updated_at)
      VALUES ('${unitId}', '${ageGroupId}', '${groupId}', 'Fictional Unit', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, unit_id, active, started_at)
      VALUES ('${membershipId}', '${memberId}', 'group_leader', '${ageGroupId}', '${groupId}', NULL, 1, CURRENT_TIMESTAMP::TEXT);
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
      SELECT '${memberSessionId}', decode(repeat('52', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${memberId}';
      INSERT INTO partner_sessions
        (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation, authentication_method,
         idle_expires_at, absolute_expires_at, last_authenticated_at)
      SELECT '${nonAdminSessionId}', decode(repeat('54', 32), 'hex'), id,
             '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
             lifecycle_version, auth_generation, 'passkey', '2099-01-01T00:00:00Z',
             '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
        FROM partner_profiles WHERE id = '${nonAdminId}';
    `);
    setPartnerDbForTests(new PGlitePartnerSql(database, database));
  }, 30_000);

  afterAll(async () => {
    setPartnerDbForTests(null);
    await database?.close();
  });

  beforeEach(() => {
    delivered = [];
    setAdminInvitationDeliveryBoundaryForTests({
      deliver: async ({ invitationId }) => {
        const row = await database?.query<{ delivery_status: string }>(
          "SELECT delivery_status FROM partner_invitations WHERE id = $1",
          [invitationId],
        );
        delivered.push({
          invitationId,
          ledgerStatusAtDispatch: row?.rows[0]?.delivery_status,
        });
        return { status: "sent", errorCode: null };
      },
    });
  });

  afterEach(() => {
    setAdminInvitationDeliveryBoundaryForTests(null);
  });

  it("keeps invitation cursors opaque, round-trippable, and status filters bounded", () => {
    const cursor = encodeAdminInvitationCursor("2026-09-02T00:00:00.000Z", "inv_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(cursor).not.toContain("2026-09-02");
    expect(decodeAdminInvitationCursor(cursor)).toEqual({
      createdAt: "2026-09-02T00:00:00.000Z",
      id: "inv_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    expect(decodeAdminInvitationCursor("not-a-cursor")).toBeNull();
    expect(decodeAdminInvitationCursor(
      Buffer.from(JSON.stringify({ createdAt: "2026-09-02", id: "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }), "utf8")
        .toString("base64url"),
    )).toBeNull();
    expect(parseAdminInvitationStatusFilter(undefined)).toBe("all");
    expect(parseAdminInvitationStatusFilter("pending")).toBe("pending");
    expect(() => parseAdminInvitationStatusFilter("everything")).toThrow("invalid_status");
  });

  it("fails closed on the compatibility database instead of listing invitations", async () => {
    setPartnerDbForTests(compatibilityDb());
    await expect(listAdminInvitations()).rejects.toMatchObject({
      code: "admin_invitations_unavailable",
      status: 503,
    });
    await expect(createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        reason: "Compatibility database must refuse invitations",
      },
      "admin-invitation-compatibility",
    )).rejects.toMatchObject({ code: "admin_accounts_unavailable", status: 503 });
    setPartnerDbForTests(new PGlitePartnerSql(database as PGlite, database as PGlite));
  });

  it("requires a reason and a retry key before any invitation row is written", async () => {
    const before = await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations");
    await expect(createAdminInvitation(
      adminActor(),
      { role: "member", ageGroupId, groupId, unitId, recipientTitle: "brother" },
      "admin-invitation-missing-reason",
    )).rejects.toMatchObject({ code: "invalid_reason", status: 400 });
    await expect(createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        reason: "Invite a fictional member",
      },
      "short",
    )).rejects.toMatchObject({ code: "invalid_idempotency_key" });
    expect(await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations")).toBe(before);
  });

  it("writes the delivery ledger inside the transaction and dispatches only after commit", async () => {
    const outboxBefore = await count("SELECT COUNT(*)::TEXT AS count FROM partner_outbox");
    const created = await createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        recipientLabel: "Fictional Invitee",
        email: inviteeEmail,
        phone: inviteePhone,
        reason: "Invite a fictional member to the unit",
      },
      "admin-invitation-create-1",
    );
    expect(created.status).toBe(201);
    expect(created.replay).toBe(false);
    const dto = created.body as AdminInvitationDto;
    expect(dto.status).toBe("pending");
    expect(dto.delivery.status).toBe("pending");
    expect(dto.delivery.deliveredAt).toBeNull();

    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.invitationId).toBe(dto.id);
    expect(delivered[0]?.ledgerStatusAtDispatch).toBe("pending");

    const ledger = await database?.query<{
      delivery_status: string;
      delivered_at: Date | null;
      delivery_attempted_at: Date | null;
      masked_email: string | null;
      contact_ciphertext: Uint8Array | null;
    }>(
      `SELECT delivery_status, delivered_at, delivery_attempted_at, masked_email, contact_ciphertext
         FROM partner_invitations WHERE id = $1`,
      [dto.id],
    );
    expect(ledger?.rows[0]?.delivery_status).toBe("sent");
    expect(ledger?.rows[0]?.delivered_at).not.toBeNull();
    expect(ledger?.rows[0]?.delivery_attempted_at).not.toBeNull();
    expect(ledger?.rows[0]?.masked_email).toBe("f•••@example.test");
    expect(ledger?.rows[0]?.contact_ciphertext).not.toBeNull();

    const raw = await database?.query<{ row: string }>(
      "SELECT row_to_json(i)::TEXT AS row FROM partner_invitations i WHERE i.id = $1",
      [dto.id],
    );
    expect(raw?.rows[0]?.row).not.toContain(inviteeEmail);
    expect(raw?.rows[0]?.row).not.toContain(inviteePhone);

    expect(await count("SELECT COUNT(*)::TEXT AS count FROM partner_outbox")).toBe(outboxBefore);
    expect(await count(
      "SELECT COUNT(*)::TEXT AS count FROM partner_audit_events WHERE action = 'admin.invitation.created' AND resource_id = $1",
      [dto.id],
    )).toBe(1);
  });

  it("returns only safe invitation fields with no token, raw address, or credential id", async () => {
    const listed = await listAdminInvitations({ status: "pending", limit: 50 });
    expect(listed.invitations.length).toBeGreaterThan(0);
    for (const invitation of listed.invitations) {
      expect(isSafeAdminInvitationDto(invitation)).toBe(true);
      expect(invitation).not.toHaveProperty("token");
      expect(invitation).not.toHaveProperty("tokenHash");
      expect(invitation).not.toHaveProperty("acceptPath");
      expect(invitation).not.toHaveProperty("intendedRecipientHash");
      expect(invitation).not.toHaveProperty("contactCiphertext");
      expect(invitation).not.toHaveProperty("credentialId");
    }
    const serialized = JSON.stringify(listed);
    expect(serialized).not.toContain(inviteeEmail);
    expect(serialized).not.toContain(inviteePhone);
    const detail = await getAdminInvitation(listed.invitations[0]!.id);
    expect(isSafeAdminInvitationDto(detail)).toBe(true);
    expect(detail.maskedEmail).toBe("f•••@example.test");
    await expect(getAdminInvitation("inv_ffffffffffffffffffffffffffffffff"))
      .rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(getAdminInvitation("not-an-id"))
      .rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it("replays an identical retry key and rejects a changed request fingerprint", async () => {
    const request = {
      role: "member",
      ageGroupId,
      groupId,
      unitId,
      recipientTitle: "sister",
      email: inviteeEmail,
      reason: "Invite a second fictional member",
    };
    const first = await createAdminInvitation(adminActor(), request, "admin-invitation-replay-1");
    expect(first.replay).toBe(false);
    expect(delivered).toHaveLength(1);
    const replay = await createAdminInvitation(adminActor(), request, "admin-invitation-replay-1");
    expect(replay.replay).toBe(true);
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    expect(delivered).toHaveLength(1);

    await expect(createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        reason: "Invite a second fictional member",
      },
      "admin-invitation-replay-1",
    )).rejects.toMatchObject({ code: "idempotency_conflict", status: 409 });
  });

  it("pages the directory with a keyset cursor and filters by status and account", async () => {
    const first = await listAdminInvitations({ limit: 1 });
    expect(first.invitations).toHaveLength(1);
    expect(first.limit).toBe(1);
    expect(first.nextCursor).toBeTruthy();
    const second = await listAdminInvitations({ limit: 1, cursor: first.nextCursor });
    expect(second.invitations).toHaveLength(1);
    expect(second.invitations[0]?.id).not.toBe(first.invitations[0]?.id);
    expect(await listAdminInvitations()).toMatchObject({ limit: 25 });
    await expect(listAdminInvitations({ limit: 51 })).rejects.toMatchObject({ status: 400 });
    await expect(listAdminInvitations({ cursor: "broken" })).rejects.toMatchObject({ status: 400 });
    await expect(listAdminInvitations({ status: "everything" })).rejects.toMatchObject({ status: 400 });

    const byInviter = await listAdminInvitations({ accountId: adminId, limit: 50 });
    expect(byInviter.invitations.length).toBeGreaterThan(0);
    expect(byInviter.invitations.every((entry) => entry.inviterAccountId === adminId)).toBe(true);
    const byOtherAccount = await listAdminInvitations({ accountId: memberId, limit: 50 });
    expect(byOtherAccount.invitations).toHaveLength(0);

    const expiring = byInviter.invitations[0]!.id;
    await database?.query(
      "UPDATE partner_invitations SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = $1",
      [expiring],
    );
    const expired = await listAdminInvitations({ status: "expired", limit: 50 });
    expect(expired.invitations.map((entry) => entry.id)).toContain(expiring);
    expect((await listAdminInvitations({ status: "pending", limit: 50 })).invitations
      .map((entry) => entry.id)).not.toContain(expiring);
    await database?.query(
      "UPDATE partner_invitations SET expires_at = '2099-01-01T00:00:00.000Z' WHERE id = $1",
      [expiring],
    );
  });

  it("replaces a pending invitation, supersedes it, and re-delivers to the stored recipient", async () => {
    const created = await createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        email: inviteeEmail,
        reason: "Invite a fictional member who needs a fresh link",
      },
      "admin-invitation-replace-source",
    );
    const source = created.body as AdminInvitationDto;
    delivered = [];

    await expect(replaceAdminInvitation(
      adminActor(),
      source.id,
      { expectedStatus: "accepted", reason: "Wrong expected status" },
      "admin-invitation-replace-stale",
    )).rejects.toMatchObject({ code: "stale_invitation", status: 409 });

    const replaced = await replaceAdminInvitation(
      adminActor(),
      source.id,
      { expectedStatus: "pending", reason: "Reissue the invitation link" },
      "admin-invitation-replace-1",
    );
    expect(replaced.status).toBe(201);
    const body = replaced.body as { supersededInvitationId: string; invitation: AdminInvitationDto };
    expect(body.supersededInvitationId).toBe(source.id);
    expect(body.invitation.id).not.toBe(source.id);
    expect(isSafeAdminInvitationDto(body.invitation)).toBe(true);
    expect(body.invitation.maskedEmail).toBe("f•••@example.test");
    expect(delivered.map((entry) => entry.invitationId)).toEqual([body.invitation.id]);

    await expect(getAdminInvitation(source.id)).resolves.toMatchObject({ status: "revoked" });
    expect(await count(
      "SELECT COUNT(*)::TEXT AS count FROM partner_audit_events WHERE action = 'admin.invitation.replaced' AND resource_id = $1",
      [source.id],
    )).toBe(1);

    const cancelled = await cancelAdminInvitation(
      adminActor(),
      body.invitation.id,
      { expectedStatus: "pending", reason: "Cancel the reissued invitation" },
      "admin-invitation-replace-cleanup",
    );
    expect(cancelled.status).toBe(200);
  });

  it("cancels a pending invitation and purges its contact material", async () => {
    const created = await createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "sister",
        email: inviteeEmail,
        phone: inviteePhone,
        reason: "Invite a fictional member who will withdraw",
      },
      "admin-invitation-cancel-source",
    );
    const source = created.body as AdminInvitationDto;
    const outboxBefore = await count("SELECT COUNT(*)::TEXT AS count FROM partner_outbox");

    const cancelled = await cancelAdminInvitation(
      adminActor(),
      source.id,
      { expectedStatus: "pending", reason: "The invitee withdrew the request" },
      "admin-invitation-cancel-1",
    );
    expect(cancelled.status).toBe(200);
    const dto = cancelled.body as AdminInvitationDto;
    expect(dto.status).toBe("revoked");
    expect(dto.maskedEmail).toBeNull();
    expect(dto.maskedPhone).toBeNull();
    expect(dto.delivery.status).toBe("purged");
    expect(dto.allowedActions).toEqual({ replace: false, cancel: false });

    const purged = await database?.query<{ contact_ciphertext: Uint8Array | null; delivery_status: string }>(
      "SELECT contact_ciphertext, delivery_status FROM partner_invitations WHERE id = $1",
      [source.id],
    );
    expect(purged?.rows[0]?.contact_ciphertext).toBeNull();
    expect(purged?.rows[0]?.delivery_status).toBe("purged");

    const replay = await cancelAdminInvitation(
      adminActor(),
      source.id,
      { expectedStatus: "pending", reason: "The invitee withdrew the request" },
      "admin-invitation-cancel-1",
    );
    expect(replay.replay).toBe(true);
    expect(replay.body).toEqual(cancelled.body);

    await expect(cancelAdminInvitation(
      adminActor(),
      source.id,
      { expectedStatus: "pending", reason: "Cancel an already cancelled invitation" },
      "admin-invitation-cancel-2",
    )).rejects.toMatchObject({ code: "stale_invitation", status: 409 });
    expect(await count("SELECT COUNT(*)::TEXT AS count FROM partner_outbox")).toBe(outboxBefore);
  });

  it("rolls back the whole replacement and leaves no ledger row when the new invitation conflicts", async () => {
    const created = await createAdminInvitation(
      adminActor(),
      {
        role: "group_leader",
        ageGroupId,
        groupId,
        recipientTitle: "elder",
        reason: "Invite a fictional group leader",
      },
      "admin-invitation-rollback-source",
    );
    const source = created.body as AdminInvitationDto;
    await database?.query(
      `INSERT INTO partner_leader_appointments
        (id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
       VALUES ($1, $2, $3, 'group_leader', $4, $5, NULL, CURRENT_TIMESTAMP::TEXT)`,
      [appointmentId, membershipId, memberId, ageGroupId, groupId],
    );
    const invitationsBefore = await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations");
    delivered = [];

    await expect(replaceAdminInvitation(
      adminActor(),
      source.id,
      { expectedStatus: "pending", reason: "Attempt a conflicting replacement" },
      "admin-invitation-rollback-1",
    )).rejects.toMatchObject({ code: "leader_exists", status: 409 });

    expect(await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations")).toBe(invitationsBefore);
    expect(await count(
      "SELECT COUNT(*)::TEXT AS count FROM partner_mutation_requests WHERE idempotency_key_hash = $1",
      [hashPartnerToken("admin-invitation-rollback-1")],
    )).toBe(0);
    expect(await count(
      "SELECT COUNT(*)::TEXT AS count FROM partner_audit_events WHERE action = 'admin.invitation.replaced' AND resource_id = $1",
      [source.id],
    )).toBe(0);
    expect(delivered).toHaveLength(0);
    await expect(getAdminInvitation(source.id)).resolves.toMatchObject({ status: "pending" });

    await database?.query("DELETE FROM partner_leader_appointments WHERE id = $1", [appointmentId]);
    await cancelAdminInvitation(
      adminActor(),
      source.id,
      { expectedStatus: "pending", reason: "Clean up the leader invitation" },
      "admin-invitation-rollback-cleanup",
    );
  });

  it("refuses to invite or re-invite a suspended or deactivated account", async () => {
    const before = await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations");
    await expect(createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        targetAccountId: suspendedId,
        expectedAccountRevision: 1,
        reason: "Attempt to re-invite a suspended account",
      },
      "admin-invitation-suspended-1",
    )).rejects.toMatchObject({ code: "account_not_operational", status: 409 });

    await expect(createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        targetAccountId: memberId,
        reason: "Name an account without an expected revision",
      },
      "admin-invitation-missing-revision",
    )).rejects.toMatchObject({ code: "invalid_revision", status: 400 });

    await expect(createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        targetAccountId: memberId,
        expectedAccountRevision: 99,
        reason: "Name an account with a stale expected revision",
      },
      "admin-invitation-stale-revision",
    )).rejects.toMatchObject({ code: "stale_account", status: 409 });
    expect(await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations")).toBe(before);

    const operational = await createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        targetAccountId: memberId,
        expectedAccountRevision: 1,
        reason: "Re-invite an operational account",
      },
      "admin-invitation-operational-1",
    );
    expect(operational.status).toBe(201);
    await cancelAdminInvitation(
      adminActor(),
      (operational.body as AdminInvitationDto).id,
      { expectedStatus: "pending", reason: "Clean up the operational re-invitation" },
      "admin-invitation-operational-cleanup",
    );
  });

  it("takes the canonical advisory locks in order before any row lock on every write", async () => {
    const base = new PGlitePartnerSql(database as PGlite, database as PGlite);
    let calls: RecordedCall[] = [];

    async function record<T>(work: () => Promise<T>): Promise<T> {
      calls = [];
      setPartnerDbForTests(new RecordingPartnerSql(base, calls));
      try {
        return await work();
      } finally {
        setPartnerDbForTests(base);
      }
    }

    function assertCanonicalOrder(expectedScopeKeys: readonly string[]): number {
      const rowLockAt = firstRowLockIndex(calls);
      expect(rowLockAt).toBeGreaterThan(0);
      const before = calls.slice(0, rowLockAt);
      const beforeKeys = advisoryKeys(before);
      expect(beforeKeys[0]).toBe(`partner-user-authority:${adminId}`);
      const scopeKeys = beforeKeys.slice(1);
      expect(scopeKeys).toEqual([...expectedScopeKeys].sort());
      expect([...scopeKeys].sort()).toEqual(scopeKeys);
      const held = new Set(beforeKeys);
      for (const key of advisoryKeys(calls.slice(rowLockAt))) {
        expect(held.has(key), `advisory ${key} was taken after the first row lock`).toBe(true);
      }
      return rowLockAt;
    }

    const created = await record(() => createAdminInvitation(
      adminActor(),
      {
        role: "member",
        ageGroupId,
        groupId,
        unitId,
        recipientTitle: "brother",
        reason: "Prove the canonical lock order on create",
      },
      "admin-invitation-lock-order-create",
    ));
    assertCanonicalOrder([
      `partner-organization:age-group:${ageGroupId}`,
      `partner-organization:group:${groupId}`,
      `partner-organization:unit:${unitId}`,
    ]);
    const memberInvitationId = (created.body as AdminInvitationDto).id;

    const replaced = await record(() => replaceAdminInvitation(
      adminActor(),
      memberInvitationId,
      { expectedStatus: "pending", reason: "Prove the canonical lock order on replace" },
      "admin-invitation-lock-order-replace",
    ));
    const replaceRowLockAt = assertCanonicalOrder([
      `partner-organization:age-group:${ageGroupId}`,
      `partner-organization:group:${groupId}`,
      `partner-organization:unit:${unitId}`,
    ]);
    const replaceInvitationLockAt = namedInvitationLockIndex(calls, memberInvitationId);
    expect(replaceInvitationLockAt).toBe(replaceRowLockAt + 1);
    const replaceProfileLockAt = calls.findIndex((call) =>
      call.query.includes("FROM partner_profiles") && call.query.includes("FOR UPDATE"));
    expect(replaceProfileLockAt).toBeGreaterThan(replaceInvitationLockAt);

    const leaderInvitation = await createAdminInvitation(
      adminActor(),
      {
        role: "group_leader",
        ageGroupId,
        groupId,
        recipientTitle: "elder",
        reason: "Seed a leadership invitation for the lock order proof",
      },
      "admin-invitation-lock-order-leader",
    );
    const leaderInvitationId = (leaderInvitation.body as AdminInvitationDto).id;

    await record(() => cancelAdminInvitation(
      adminActor(),
      leaderInvitationId,
      { expectedStatus: "pending", reason: "Prove the canonical lock order on cancel" },
      "admin-invitation-lock-order-cancel",
    ));
    const cancelRowLockAt = assertCanonicalOrder([
      `partner-leadership-scope:group_leader:${groupId}`,
      `partner-organization:age-group:${ageGroupId}`,
      `partner-organization:group:${groupId}`,
    ]);
    const cancelInvitationLockAt = namedInvitationLockIndex(calls, leaderInvitationId);
    expect(cancelInvitationLockAt).toBe(cancelRowLockAt + 1);
    expect(calls.findIndex((call) =>
      call.query.includes("FROM partner_profiles") && call.query.includes("FOR UPDATE")))
      .toBeGreaterThan(cancelInvitationLockAt);

    await cancelAdminInvitation(
      adminActor(),
      (replaced.body as { invitation: AdminInvitationDto }).invitation.id,
      { expectedStatus: "pending", reason: "Clean up the lock order replacement" },
      "admin-invitation-lock-order-cleanup",
    );
  });

  it("refuses a stale session, a non-administrator session, and a suspended administrator", async () => {
    const before = await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations");
    const body = {
      role: "member",
      ageGroupId,
      groupId,
      unitId,
      recipientTitle: "brother",
      reason: "Invitation attempted without live administrator authority",
    };
    await expect(createAdminInvitation(
      adminActor({ sessionId: "ses_dededededededededededededededede" }),
      body,
      "admin-invitation-stale-session",
    )).rejects.toMatchObject({ code: "session_revalidation_failed", status: 401 });

    await expect(createAdminInvitation(
      adminActor({ sessionId: nonAdminSessionId, userId: nonAdminId }),
      body,
      "admin-invitation-non-admin",
    )).rejects.toMatchObject({ code: "admin_required", status: 403 });

    setAdminLifecycleNoticeBoundaryForTests({ enqueue: async () => undefined });
    const revision = await database?.query<{ account_revision: number }>(
      "SELECT account_revision FROM partner_profiles WHERE id = $1",
      [admin2Id],
    );
    await expect(mutateAdminAccountLifecycle(
      adminActor(),
      admin2Id,
      {
        action: "suspend",
        expectedAccountRevision: Number(revision?.rows[0]?.account_revision ?? 1),
        reason: "Suspend the second administrator for this boundary check",
      },
      "admin-invitation-suspend-second-admin",
    )).resolves.toMatchObject({ status: 200 });
    setAdminLifecycleNoticeBoundaryForTests(null);

    await expect(createAdminInvitation(
      adminActor({ sessionId: admin2SessionId, userId: admin2Id }),
      body,
      "admin-invitation-suspended-admin",
    )).rejects.toMatchObject({ code: "session_revalidation_failed", status: 401 });
    expect(await count("SELECT COUNT(*)::TEXT AS count FROM partner_invitations")).toBe(before);
  });
});

describe("administrator invitation route boundary", () => {
  const memberActor = {
    sessionId: "ses_route_member",
    sessionExpiresAt: "2099-01-01T00:00:00.000Z",
    user: { id: "usr_route_member" },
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
  let listAdminInvitationsMock: ReturnType<typeof vi.fn>;
  let createAdminInvitationMock: ReturnType<typeof vi.fn>;
  let cancelAdminInvitationMock: ReturnType<typeof vi.fn>;
  let replaceAdminInvitationMock: ReturnType<typeof vi.fn>;
  let getAdminInvitationMock: ReturnType<typeof vi.fn>;
  let beginIdempotentMutation: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    actorFromSessionToken = vi.fn(async (token?: string) => (token ? memberActor : null));
    renewSessionIfNeeded = vi.fn(async () => undefined);
    privatePilotActorForRequest = vi.fn(async () => null);
    listAdminInvitationsMock = vi.fn(async () => ({ invitations: [], nextCursor: null, limit: 25 }));
    createAdminInvitationMock = vi.fn(async () => ({ body: { id: "inv_x" }, status: 201, replay: false }));
    cancelAdminInvitationMock = vi.fn(async () => ({ body: { id: "inv_x" }, status: 200, replay: false }));
    replaceAdminInvitationMock = vi.fn(async () => ({ body: { id: "inv_y" }, status: 201, replay: false }));
    getAdminInvitationMock = vi.fn(async () => ({ id: "inv_x" }));
    beginIdempotentMutation = vi.fn(async () => ({ kind: "reserved", id: "unexpected" }));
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
    vi.doMock("./admin-invitations", () => ({
      listAdminInvitations: listAdminInvitationsMock,
      createAdminInvitation: createAdminInvitationMock,
      cancelAdminInvitation: cancelAdminInvitationMock,
      replaceAdminInvitation: replaceAdminInvitationMock,
      getAdminInvitation: getAdminInvitationMock,
    }));
  });

  afterEach(() => {
    vi.doUnmock("./service");
    vi.doUnmock("./private-pilot");
    vi.doUnmock("./idempotency");
    vi.doUnmock("./admin-invitations");
    vi.resetModules();
  });

  const invitationId = "inv_1111111111111111111111111111111f";

  async function invoke(
    target: "list" | "create" | "detail" | "replace" | "cancel",
    cookie: string | undefined,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "idempotency-key": "admin-invitation-route-key",
    };
    if (cookie) headers.cookie = cookie;
    if (target === "list") {
      const request = new NextRequest("https://lvzion.example/api/partner/admin/invitations", {
        method: "GET",
        headers,
      });
      return (await import("../../app/api/partner/admin/invitations/route")).GET(request);
    }
    if (target === "create") {
      const request = new NextRequest("https://lvzion.example/api/partner/admin/invitations", {
        method: "POST",
        headers,
        body: JSON.stringify({ role: "member", reason: "Route boundary check" }),
      });
      return (await import("../../app/api/partner/admin/invitations/route")).POST(request);
    }
    if (target === "detail") {
      const request = new NextRequest(
        `https://lvzion.example/api/partner/admin/invitations/${invitationId}`,
        { method: "GET", headers },
      );
      return (await import("../../app/api/partner/admin/invitations/[invitationId]/route")).GET(request);
    }
    if (target === "replace") {
      const request = new NextRequest(
        `https://lvzion.example/api/partner/admin/invitations/${invitationId}/replace`,
        { method: "POST", headers, body: JSON.stringify({ reason: "x", expectedStatus: "pending" }) },
      );
      return (await import("../../app/api/partner/admin/invitations/[invitationId]/replace/route")).POST(request);
    }
    const request = new NextRequest(
      `https://lvzion.example/api/partner/admin/invitations/${invitationId}/cancel`,
      { method: "POST", headers, body: JSON.stringify({ reason: "x", expectedStatus: "pending" }) },
    );
    return (await import("../../app/api/partner/admin/invitations/[invitationId]/cancel/route")).POST(request);
  }

  function domainCalls(): number {
    return listAdminInvitationsMock.mock.calls.length
      + createAdminInvitationMock.mock.calls.length
      + cancelAdminInvitationMock.mock.calls.length
      + replaceAdminInvitationMock.mock.calls.length
      + getAdminInvitationMock.mock.calls.length;
  }

  const targets = ["list", "create", "detail", "replace", "cancel"] as const;

  it.each(targets)("returns 401 without a current session for %s", async (target) => {
    const response = await invoke(target, undefined);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
    expect(actorFromSessionToken).not.toHaveBeenCalled();
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it.each(targets)("returns 401 for a legacy-cookie-only request to %s", async (target) => {
    const http = await import("./http");
    const response = await invoke(target, `${http.PARTNER_LEGACY_SESSION_COOKIE}=legacy-session-token`);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "unauthenticated" } });
    expect(actorFromSessionToken).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it.each(targets)("returns 403 for a signed-in non-administrator on %s", async (target) => {
    const http = await import("./http");
    const response = await invoke(target, `${http.PARTNER_SESSION_COOKIE}=current-member-token`);
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "admin_required" } });
    expect(actorFromSessionToken).toHaveBeenCalledWith("current-member-token");
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it("does not accept private-pilot authority for the administrator namespace", async () => {
    privatePilotActorForRequest.mockResolvedValue({ ...memberActor, isAppAdmin: true });
    const response = await invoke("list", undefined);
    expect(response.status).toBe(401);
    expect(privatePilotActorForRequest).not.toHaveBeenCalled();
    expect(domainCalls()).toBe(0);
  });

  it.each(targets)("passes a current administrator session through to %s", async (target) => {
    actorFromSessionToken.mockResolvedValue({ ...memberActor, isAppAdmin: true });
    const http = await import("./http");
    const response = await invoke(target, `${http.PARTNER_SESSION_COOKIE}=current-admin-token`);
    expect(response.status).toBeLessThan(300);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("X-Request-Id")).toBeTruthy();
    expect(domainCalls()).toBe(1);
    expect(beginIdempotentMutation).not.toHaveBeenCalled();
  });
});
