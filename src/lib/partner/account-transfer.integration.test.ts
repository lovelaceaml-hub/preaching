import { afterEach, describe, expect, it } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { loadPartnerMigrations } from "../../../scripts/partner-migration-manifest.mjs";
import { applyPartnerMigrationsToPGlite } from "../../../scripts/check-partner-migrations.mjs";
import { ACCOUNT_TRANSFER_INVENTORY_DIGEST, ACCOUNT_TRANSFER_REVERSIBLE_TARGETS } from "./account-transfer-inventory";
import { applyAccountTransfer, previewAccountTransfer, previewAccountTransferReversal, reverseAccountTransfer } from "./account-transfer";
import { calendarFeedForToken, createCalendarFeed, revokeCalendarFeed } from "./calendar-feed";
import { hashSecret } from "./crypto";
import { setPartnerDbForTests, type PartnerSql } from "./db";
import type { PartnerActor } from "./types";

const source = "usr_11111111111111111111111111111111";
const destination = "usr_22222222222222222222222222222222";

const actor: PartnerActor = {
  sessionId: "ses_11111111111111111111111111111111",
  user: { id: "usr_33333333333333333333333333333333", displayName: "Admin", username: "admin", memberTitle: null, language: "en", active: true },
  memberships: [], modules: { worship: false, rooms: false }, isAppAdmin: true, ageGroupIds: [], managedGroupIds: [], managedUnitIds: [], capabilities: {} as PartnerActor["capabilities"],
};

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

  async run(query: string, params: unknown[] = []): Promise<{ changes: number }> {
    const result = await this.client.query(numbered(query), params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGlitePartnerSql(tx, this.root)));
  }
}

async function migratedDatabase(): Promise<PGlite> {
  const database = new PGlite();
  const legacyPath = join(process.cwd(), "migrations", "legacy");
  for (const filename of (await readdir(legacyPath)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()) {
    await database.exec(await readFile(join(legacyPath, filename), "utf8"));
  }
  await database.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END
    $$;
  `);
  await applyPartnerMigrationsToPGlite(database, await loadPartnerMigrations());
  return database;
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

function recordingPostgresDb(calls: string[], options: { activeModuleDenial?: boolean; activeSourceCalendarFeed?: boolean } = {}): PartnerSql {
  const profile = (id: string) => ({
    id, active: 1, lifecycle_state: "operational", lifecycle_version: 1,
    account_revision: 1, auth_generation: 1, transfer_in_progress: false,
    deleted_at: null, auth_locked_at: null,
  });
  const db: PartnerSql = {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
      calls.push(`all:${query}`);
      if (options.activeModuleDenial && query.includes("FROM partner_module_denials")) {
        return [{ id: "denial_1", module: "rooms", user_id: source, ended_at: null } as unknown as T];
      }
      if (options.activeSourceCalendarFeed && query.includes("FROM partner_calendar_feeds") && String(params[0]) === source) {
        return [{ id: "calendar_feed_1", user_id: source, revoked_at: null } as unknown as T];
      }
      return [];
    },
    async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
      calls.push(`get:${query}`);
      if (query.includes("FROM partner_schema_migrations")) return { present: 1 } as unknown as T;
      if (query.includes("s.id AS session_id")) return { session_id: actor.sessionId, user_id: actor.user.id, expires_at: "2099-01-01T00:00:00Z", session_auth_generation: 1, profile_lifecycle_version: 1, auth_generation: 1, lifecycle_version: 1, is_app_admin: true } as unknown as T;
      if (query.includes("SELECT id, active, lifecycle_state")) return profile(String(params[0])) as unknown as T;
      if (query.includes("SELECT EXISTS (SELECT 1 FROM partner_password_credentials")) return { usable: true } as unknown as T;
      if (query.includes("SELECT 1 AS present")) return undefined;
      if (query.includes("SELECT COUNT(*)")) return { count: 2 } as unknown as T;
      return undefined;
    },
    async run(query) { calls.push(`run:${query}`); return { changes: 1 }; },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>) { return work(db); },
  };
  return db;
}

afterEach(() => setPartnerDbForTests(null));

describe("account transfer service boundary", () => {
  it("fails closed before touching the database when the feature flag is off", async () => {
    const calls: string[] = [];
    setPartnerDbForTests({ ...compatibilityDb(), async get(query) { calls.push(query); return undefined; } });
    delete process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED;
    await expect(previewAccountTransfer(actor, { sourceUserId: source, destinationUserId: destination, reason: "duplicate account" }, "preview-key")).rejects.toMatchObject({ status: 404 });
    expect(calls).toEqual([]);
  });

  it("freezes the reviewed inventory boundary and all reversible pairs", () => {
    expect(ACCOUNT_TRANSFER_INVENTORY_DIGEST).toBe("e511d879cc3383eb9fbdfbf67a3800c25dad78559921de9d55881d674ce19ecc");
    expect(ACCOUNT_TRANSFER_REVERSIBLE_TARGETS).toHaveLength(29);
  });

  it("keeps the service explicit, PostgreSQL-only, and secret-free at its DTO boundary", async () => {
    const sourceText = await readFile(new URL("./account-transfer.ts", import.meta.url), "utf8");
    expect(sourceText).toContain("beginIdempotentMutationInTransaction");
    expect(sourceText).toContain("completeIdempotentMutationInTransaction");
    expect(sourceText).toContain("acquireCanonicalAuthorityLocks");
    expect(sourceText).toContain("rooms_calendar_exports.user_id never changes");
    expect(sourceText).not.toMatch(/SELECT\s+\*\s+FROM\s+\$|UPDATE\s+\$|INSERT\s+INTO\s+\$/i);
    expect(sourceText).not.toContain("password_hash");
    expect(sourceText).not.toMatch(/SELECT[^;]*token_hash/i);
    expect(sourceText).not.toMatch(/(?:body|audit|DTO)[^;]*token_hash/i);
    expect(sourceText).not.toContain("encrypted_payload");
    expect(sourceText).not.toContain("hashSecret(newOpaqueToken())");
    expect(sourceText).not.toContain("reissueCalendarFeed");
    expect(sourceText).not.toContain("revokeReissuedCalendarFeed");
    expect(sourceText).toContain("active_source_partner_calendar_feed");
    expect(sourceText).toContain("active_source_worship_calendar_feed");
    expect(sourceText).toContain('fromState: "deactivated"');
    expect(sourceText).toContain('toState: "operational"');
    expect(sourceText).toContain("legacy_inactive_compatibility");
    expect(sourceText).toContain("credentialRecoveryRequired: true");
  });

  it("discloses an active module denial and blocks a denial-only preview", async () => {
    const calls: string[] = [];
    setPartnerDbForTests(recordingPostgresDb(calls, { activeModuleDenial: true }));
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    const result = await previewAccountTransfer(actor, { sourceUserId: source, destinationUserId: destination, reason: "denial review" }, "denial-preview-key");
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ state: "blocked", canApply: false });
    const body = result.body as { blockers: string[]; items: Array<{ resourceKind: string; action: string }> };
    expect(body.blockers).toContain("active_module_denial");
    expect(body.blockers).not.toContain("grant_denial_conflict");
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ resourceKind: "module_denial", action: "manual_review" }),
    ]));
  });

  it("discloses an active source calendar feed and requires revocation before apply", async () => {
    const calls: string[] = [];
    setPartnerDbForTests(recordingPostgresDb(calls, { activeSourceCalendarFeed: true }));
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    const result = await previewAccountTransfer(actor, { sourceUserId: source, destinationUserId: destination, reason: "revoke source feed" }, "feed-preview-key");
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ state: "blocked", canApply: false });
    const body = result.body as { blockers: string[]; items: Array<{ resourceKind: string; action: string }> };
    expect(body.blockers).toContain("active_source_partner_calendar_feed");
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ resourceKind: "partner_calendar_feed", action: "manual_review" }),
    ]));
  });

  it("keeps feed transfer revoke-only and leaves fresh issuance and reversal secret-free", async () => {
    const database = await migratedDatabase();
    const sourceToken = "s".repeat(43);
    const ageGroupId = "age_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const groupId = "grp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const sourceOwner = {
      ...actor,
      user: { ...actor.user, id: source },
      memberships: [{ id: "mem_source_feed", userId: source, role: "member", ageGroupId, groupId, unitId: null, active: true }],
      isAppAdmin: false,
    } as PartnerActor;
    const destinationOwner = {
      ...actor,
      user: { ...actor.user, id: destination },
      memberships: [{ id: "mem_destination_feed", userId: destination, role: "member", ageGroupId, groupId, unitId: null, active: true }],
      isAppAdmin: false,
    } as PartnerActor;
    const previousCompanionFlag = process.env.PREACHING_COMPANION_ENABLED;
    process.env.PREACHING_COMPANION_ENABLED = "true";
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await database.exec(`
        INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
        VALUES
          ('${source}', 'Source Feed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('${destination}', 'Destination Feed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
          ('${actor.user.id}', 'Transfer Admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
        VALUES ('${ageGroupId}', 'Feed Test Age', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
        VALUES ('${groupId}', '${ageGroupId}', 'Feed Test Group', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, active, started_at)
        VALUES
          ('mem_source_feed', '${source}', 'member', '${ageGroupId}', '${groupId}', 1, CURRENT_TIMESTAMP),
          ('mem_destination_feed', '${destination}', 'member', '${ageGroupId}', '${groupId}', 1, CURRENT_TIMESTAMP);
        INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointment_reason)
        VALUES ('gra_feed_admin', '${actor.user.id}', 'app_admin', CURRENT_TIMESTAMP, 'Feed transfer integration');
        INSERT INTO partner_sessions(
          id, token_hash, user_id, expires_at, created_at, last_seen_at,
          profile_lifecycle_version, auth_generation, authentication_method,
          idle_expires_at, absolute_expires_at, last_authenticated_at
        )
        SELECT '${actor.sessionId}', decode(repeat('51', 32), 'hex'), id,
               '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
               lifecycle_version, auth_generation, 'passkey',
               '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
          FROM partner_profiles WHERE id = '${actor.user.id}';
        INSERT INTO partner_password_credentials(user_id, password_salt, password_hash, algorithm, created_at, updated_at)
        VALUES ('${destination}', decode(repeat('00', 16), 'hex'), decode(repeat('11', 64), 'hex'), 'scrypt-v1', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        INSERT INTO partner_calendar_feeds(id, user_id, token_hash, created_at)
        VALUES ('cal_source_feed', '${source}', '${hashSecret(sourceToken)}', CURRENT_TIMESTAMP);
      `);
      setPartnerDbForTests(new PGlitePartnerSql(database, database));
      const blocked = await previewAccountTransfer(actor, { sourceUserId: source, destinationUserId: destination, reason: "revoke source feed first" }, "feed-blocked-preview");
      expect(blocked.body).toMatchObject({ state: "blocked", canApply: false });
      expect((blocked.body as { blockers: string[] }).blockers).toContain("active_source_partner_calendar_feed");
      await expect(calendarFeedForToken(sourceToken)).resolves.toContain("BEGIN:VCALENDAR");

      await revokeCalendarFeed(sourceOwner);
      await expect(calendarFeedForToken(sourceToken)).rejects.toMatchObject({ code: "not_found" });
      const preview = await previewAccountTransfer(actor, { sourceUserId: source, destinationUserId: destination, reason: "apply after source feed revoke" }, "feed-ready-preview");
      expect(preview.body).toMatchObject({ state: "previewed", canApply: true, itemCount: 4 });
      const previewBody = preview.body as { transferId: string; transferRevision: number };
      const applied = await applyAccountTransfer(actor, { transferId: previewBody.transferId, transferRevision: previewBody.transferRevision }, "feed-ready-apply");
      expect(applied.body).toMatchObject({ state: "applied", credentialRecoveryRequired: true });

      const fresh = await createCalendarFeed(destinationOwner);
      const freshToken = fresh.path.split("/").at(-1);
      if (!freshToken) throw new Error("Normal destination feed issuance returned no token.");
      expect(await calendarFeedForToken(freshToken)).toContain("BEGIN:VCALENDAR");
      const afterApply = await database.query<{ user_id: string; revoked_at: string | null }>("SELECT user_id, revoked_at FROM partner_calendar_feeds ORDER BY id");
      expect(afterApply.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ user_id: source, revoked_at: expect.anything() }),
        expect.objectContaining({ user_id: destination, revoked_at: null }),
      ]));

      const appliedBody = applied.body as { transferId: string };
      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: appliedBody.transferId, reason: "verify feed reversal" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
      const reversalBody = reversalPreview.body as { reversalRevision: number };
      const reversed = await reverseAccountTransfer(actor, {
        transferId: appliedBody.transferId,
        transferRevision: previewBody.transferRevision,
        reversalRevision: reversalBody.reversalRevision,
        reason: "verify feed reversal",
      }, "feed-reversal-apply");
      expect(reversed.body).toMatchObject({ state: "reversed", credentialRecoveryRequired: true });
      await expect(calendarFeedForToken(sourceToken)).rejects.toMatchObject({ code: "not_found" });
      expect(await calendarFeedForToken(freshToken)).toContain("BEGIN:VCALENDAR");
    } finally {
      setPartnerDbForTests(null);
      if (previousCompanionFlag === undefined) delete process.env.PREACHING_COMPANION_ENABLED;
      else process.env.PREACHING_COMPANION_ENABLED = previousCompanionFlag;
      await database.close();
    }
  }, 60_000);

  it("uses one passed PostgreSQL transaction and returns a safe preview DTO", async () => {
    const calls: string[] = [];
    setPartnerDbForTests(recordingPostgresDb(calls));
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    const result = await previewAccountTransfer(actor, { sourceUserId: source, destinationUserId: destination, reason: "duplicate account review" }, "preview-recording-key");
    expect(result.replay).toBe(false);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ state: "previewed", canApply: true, itemCount: 0, inventoryDigest: "e511d879cc3383eb9fbdfbf67a3800c25dad78559921de9d55881d674ce19ecc" });
    expect(calls.filter((call) => call.startsWith("run:") && call.includes("partner_mutation_requests"))).toHaveLength(3);
  });
});
