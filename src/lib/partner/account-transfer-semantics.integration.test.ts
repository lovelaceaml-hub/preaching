import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { loadPartnerMigrations } from "../../../scripts/partner-migration-manifest.mjs";
import { applyPartnerMigrationsToPGlite } from "../../../scripts/check-partner-migrations.mjs";
import {
  ACCOUNT_TRANSFER_OPERATIONS,
  applyAccountTransfer,
  previewAccountTransfer,
  previewAccountTransferReversal,
  reverseAccountTransfer,
} from "./account-transfer";
import { requestFingerprintHash } from "./idempotency";
import { setPartnerDbForTests, type PartnerSql } from "./db";
import type { PartnerActor } from "./types";

// Every identifier below is fictional test data.
const ADMIN = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SOURCE = "usr_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const DESTINATION = "usr_cccccccccccccccccccccccccccccccc";
const ADMIN_SESSION = "ses_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SOURCE_SESSION = "ses_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const DESTINATION_SESSION = "ses_cccccccccccccccccccccccccccccccc";
const AGE_GROUP = "age_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GROUP = "grp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER_GROUP = "grp_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const UNIT = "unt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const DEPARTMENT = "wdp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SECOND_DEPARTMENT = "wdp_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const actor: PartnerActor = {
  sessionId: ADMIN_SESSION,
  user: { id: ADMIN, displayName: "Transfer Admin", username: "transferadmin", memberTitle: null, language: "en", active: true },
  memberships: [],
  modules: { worship: false, rooms: false },
  isAppAdmin: true,
  ageGroupIds: [],
  managedGroupIds: [],
  managedUnitIds: [],
  capabilities: {} as PartnerActor["capabilities"],
};

type QueryClient = Pick<PGlite, "query"> | Transaction;
type AfterRun = (query: string, params: unknown[], client: QueryClient) => Promise<void>;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGlitePartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly client: QueryClient,
    private readonly root: PGlite,
    private readonly afterRun?: AfterRun,
  ) {}

  async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.query<T>(numbered(query), params)).rows;
  }

  async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<{ changes: number }> {
    const result = await this.client.query(numbered(query), params);
    if (this.afterRun) await this.afterRun(query, params, this.client);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGlitePartnerSql(tx, this.root, this.afterRun)));
  }
}

let baseDump: Blob | File | null = null;

async function buildMigratedDump(): Promise<Blob | File> {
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
  const dump = await database.dumpDataDir("none");
  await database.close();
  return dump;
}

/** A migrated, empty database restored from one shared schema snapshot. */
async function freshDatabase(): Promise<PGlite> {
  if (!baseDump) throw new Error("The migrated schema snapshot is unavailable.");
  const database = new PGlite({ loadDataDir: baseDump });
  await database.query("SELECT 1");
  return database;
}

const CREDENTIAL_COLUMNS = "user_id, password_salt, password_hash, algorithm, created_at, updated_at";
const CREDENTIAL_VALUES = "decode(repeat('00', 16), 'hex'), decode(repeat('11', 64), 'hex'), 'scrypt-v1', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP";

function sessionInsert(sessionId: string, userId: string, tokenByte: string): string {
  return `
    INSERT INTO partner_sessions(
      id, token_hash, user_id, expires_at, created_at, last_seen_at,
      profile_lifecycle_version, auth_generation, authentication_method,
      idle_expires_at, absolute_expires_at, last_authenticated_at
    )
    SELECT '${sessionId}', decode(repeat('${tokenByte}', 32), 'hex'), id,
           '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
           lifecycle_version, auth_generation, 'passkey',
           '2099-01-01T00:00:00Z', '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
      FROM partner_profiles WHERE id = '${userId}';
  `;
}

type SeedOptions = Readonly<{
  /** Extra SQL applied after the base fixture. */
  extra?: string;
  /** Give the acting administrator an authenticating credential. */
  adminCredential?: boolean;
  /** Add a live source session so revocation and rollback are observable. */
  sourceSession?: boolean;
  /** The usable destination credential. A PIN is not an authenticating administrator. */
  destinationCredential?: "password" | "pin";
}>;

async function seed(database: PGlite, options: SeedOptions = {}): Promise<void> {
  await database.exec(`
    INSERT INTO partner_profiles(id, display_name, login_name_normalized, created_at, updated_at)
    VALUES
      ('${ADMIN}', 'Transfer Admin', 'transfer admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${SOURCE}', 'Source Member', 'source member', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('${DESTINATION}', 'Destination Member', 'destination member', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
    VALUES ('${AGE_GROUP}', 'Transfer Age', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
    VALUES ('${GROUP}', '${AGE_GROUP}', 'Transfer Group', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointment_reason)
    VALUES ('gra_transfer_admin', '${ADMIN}', 'app_admin', CURRENT_TIMESTAMP, 'Transfer integration fixture');
  `);
  if (options.destinationCredential === "pin") {
    await database.exec(`INSERT INTO partner_pin_credentials(user_id, pin_salt, pin_hash, algorithm, created_at, updated_at) VALUES ('${DESTINATION}', ${CREDENTIAL_VALUES});`);
  } else {
    await database.exec(`INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${DESTINATION}', ${CREDENTIAL_VALUES});`);
  }
  if (options.adminCredential) {
    await database.exec(`INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${ADMIN}', ${CREDENTIAL_VALUES});`);
  }
  if (options.extra && options.extra.trim()) await database.exec(options.extra);
  await database.exec(sessionInsert(ADMIN_SESSION, ADMIN, "51"));
  if (options.sourceSession) await database.exec(sessionInsert(SOURCE_SESSION, SOURCE, "62"));
}

async function useDatabase(database: PGlite, afterRun?: AfterRun): Promise<void> {
  setPartnerDbForTests(new PGlitePartnerSql(database, database, afterRun));
}

type PreviewBody = Readonly<{
  transferId: string;
  transferRevision: number;
  state: string;
  canApply: boolean;
  blockers: string[];
  itemCount: number;
  items: Array<{ resourceKind: string; action: string; collisionPolicy: string }>;
}>;

async function preview(reason: string, key: string): Promise<PreviewBody> {
  const result = await previewAccountTransfer(
    actor,
    { sourceUserId: SOURCE, destinationUserId: DESTINATION, reason },
    key,
  );
  return result.body as PreviewBody;
}

async function rows<T extends Record<string, unknown>>(database: PGlite, query: string, params: unknown[] = []): Promise<T[]> {
  return (await database.query<T>(query, params)).rows;
}

async function one<T extends Record<string, unknown>>(database: PGlite, query: string, params: unknown[] = []): Promise<T> {
  const found = await rows<T>(database, query, params);
  if (found.length !== 1) throw new Error(`Expected exactly one row for: ${query}`);
  return found[0];
}

const previousFlag = process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED;

beforeAll(async () => {
  baseDump = await buildMigratedDump();
}, 300_000);

afterEach(() => {
  setPartnerDbForTests(null);
  if (previousFlag === undefined) delete process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED;
  else process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = previousFlag;
});

describe("account transfer locked matrix", () => {
  it("keeps the destination value on every collision and fills only an empty non-credential field", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          UPDATE partner_profiles SET member_title = 'deacon' WHERE id = '${SOURCE}';
          UPDATE partner_profiles
             SET email_lookup_hash = decode(repeat('a1', 32), 'hex'),
                 email_ciphertext = decode(repeat('b2', 24), 'hex'),
                 email_iv = decode(repeat('c3', 12), 'hex'),
                 email_tag = decode(repeat('d4', 16), 'hex'),
                 email_key_version = 1,
                 email_masked = 'd***@example.test',
                 email_verified_at = CURRENT_TIMESTAMP
           WHERE id = '${DESTINATION}';
          INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, active, started_at)
          VALUES
            ('mem_source', '${SOURCE}', 'member', '${AGE_GROUP}', '${GROUP}', 1, CURRENT_TIMESTAMP),
            ('mem_destination', '${DESTINATION}', 'member', '${AGE_GROUP}', '${GROUP}', 1, CURRENT_TIMESTAMP);
          INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id, started_at)
          VALUES
            ('mg_source_worship', '${SOURCE}', 'worship', '${ADMIN}', CURRENT_TIMESTAMP),
            ('mg_destination_worship', '${DESTINATION}', 'worship', '${ADMIN}', CURRENT_TIMESTAMP),
            ('mg_source_rooms', '${SOURCE}', 'rooms', '${ADMIN}', CURRENT_TIMESTAMP);
        `,
      });
      await useDatabase(database);

      const previewed = await preview("duplicate account merge", "collision-preview-key");
      expect(previewed).toMatchObject({ state: "previewed", canApply: true });
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "module_grant", action: "merge", collisionPolicy: "destination_wins" }),
        expect.objectContaining({ resourceKind: "membership", action: "merge", collisionPolicy: "destination_wins" }),
        expect.objectContaining({ resourceKind: "profile", action: "move", collisionPolicy: "fill_destination" }),
      ]));

      const applied = await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "collision-apply-key");
      expect(applied.body).toMatchObject({ state: "applied" });

      const destinationProfile = await one<{ display_name: string; login_name_normalized: string; member_title: string | null; email_masked: string | null }>(
        database,
        "SELECT display_name, login_name_normalized, member_title, email_masked FROM partner_profiles WHERE id = $1",
        [DESTINATION],
      );
      // Destination wins on display name, username and verified email.
      expect(destinationProfile.display_name).toBe("Destination Member");
      expect(destinationProfile.login_name_normalized).toBe("destination member");
      expect(destinationProfile.email_masked).toBe("d***@example.test");
      // The source value fills only the empty, non-credential field.
      expect(destinationProfile.member_title).toBe("deacon");

      const sourceProfile = await one<{ display_name: string; login_name_normalized: string; email_masked: string | null }>(
        database,
        "SELECT display_name, login_name_normalized, email_masked FROM partner_profiles WHERE id = $1",
        [SOURCE],
      );
      expect(sourceProfile.display_name).toBe("Source Member");
      expect(sourceProfile.login_name_normalized).toBe("source member");
      expect(sourceProfile.email_masked).toBeNull();

      const grants = await rows<{ id: string; user_id: string; ended_at: string | null; ending_reason: string | null }>(
        database,
        "SELECT id, user_id, ended_at, ending_reason FROM partner_module_grants ORDER BY id",
      );
      expect(grants).toEqual([
        expect.objectContaining({ id: "mg_destination_worship", user_id: DESTINATION, ended_at: null }),
        expect.objectContaining({ id: "mg_source_rooms", user_id: DESTINATION, ended_at: null }),
        expect.objectContaining({ id: "mg_source_worship", user_id: SOURCE, ended_at: expect.anything(), ending_reason: "Account transfer collision" }),
      ]);

      const memberships = await rows<{ id: string; user_id: string; active: number }>(
        database,
        "SELECT id, user_id, active FROM partner_memberships ORDER BY id",
      );
      expect(memberships).toEqual([
        expect.objectContaining({ id: "mem_destination", user_id: DESTINATION, active: 1 }),
        // The merged duplicate is ended in place and never moves to the destination.
        expect.objectContaining({ id: "mem_source", user_id: SOURCE, active: 0 }),
      ]);

      // Credentials never move and the destination credential is untouched.
      const credentials = await rows<{ user_id: string }>(database, "SELECT user_id FROM partner_password_credentials ORDER BY user_id");
      expect(credentials).toEqual([{ user_id: DESTINATION }]);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("stops a different-scope placement and membership collision for manual review", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
          VALUES ('${OTHER_GROUP}', '${AGE_GROUP}', 'Second Transfer Group', 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
          INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, active, started_at)
          VALUES
            ('mem_source', '${SOURCE}', 'member', '${AGE_GROUP}', '${GROUP}', 1, CURRENT_TIMESTAMP),
            ('mem_destination', '${DESTINATION}', 'member', '${AGE_GROUP}', '${OTHER_GROUP}', 1, CURRENT_TIMESTAMP);
          INSERT INTO partner_roster_placements(id, user_id, age_group_id, group_id, created_by_user_id, started_at)
          VALUES
            ('rp_source', '${SOURCE}', '${AGE_GROUP}', '${GROUP}', '${ADMIN}', CURRENT_TIMESTAMP),
            ('rp_destination', '${DESTINATION}', '${AGE_GROUP}', '${OTHER_GROUP}', '${ADMIN}', CURRENT_TIMESTAMP);
        `,
      });
      await useDatabase(database);

      const previewed = await preview("different scope collision", "scope-collision-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.canApply).toBe(false);
      expect(previewed.blockers).toEqual(expect.arrayContaining([
        "nonequivalent_membership_collision",
        "nonequivalent_placement_collision",
      ]));
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "membership", action: "manual_review", collisionPolicy: "manual_review_required" }),
        expect.objectContaining({ resourceKind: "roster_placement", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));

      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "scope-collision-apply-key",
      )).rejects.toMatchObject({ status: 409 });
      const transfer = await one<{ state: string }>(database, "SELECT state FROM partner_account_transfers WHERE id = $1", [previewed.transferId]);
      expect(transfer.state).toBe("blocked");

      const memberships = await rows<{ id: string; user_id: string; active: number }>(database, "SELECT id, user_id, active FROM partner_memberships ORDER BY id");
      expect(memberships).toEqual([
        expect.objectContaining({ id: "mem_destination", user_id: DESTINATION, active: 1 }),
        expect.objectContaining({ id: "mem_source", user_id: SOURCE, active: 1 }),
      ]);
      const placements = await rows<{ id: string; user_id: string; ended_at: string | null }>(database, "SELECT id, user_id, ended_at FROM partner_roster_placements ORDER BY id");
      expect(placements).toEqual([
        expect.objectContaining({ id: "rp_destination", user_id: DESTINATION, ended_at: null }),
        expect.objectContaining({ id: "rp_source", user_id: SOURCE, ended_at: null }),
      ]);
      const sourceProfile = await one<{ active: number; transfer_in_progress: boolean }>(database, "SELECT active, transfer_in_progress FROM partner_profiles WHERE id = $1", [SOURCE]);
      expect(sourceProfile).toMatchObject({ active: 1, transfer_in_progress: false });
    } finally {
      await database.close();
    }
  }, 120_000);

  it("ends the merged source membership and placement, keeps recreated appointments, and restores them on reversal", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, active, started_at)
          VALUES
            ('mem_source', '${SOURCE}', 'group_leader', '${AGE_GROUP}', '${GROUP}', 1, CURRENT_TIMESTAMP),
            ('mem_destination', '${DESTINATION}', 'group_leader', '${AGE_GROUP}', '${GROUP}', 1, CURRENT_TIMESTAMP);
          INSERT INTO partner_roster_placements(id, user_id, age_group_id, group_id, created_by_user_id, started_at)
          VALUES
            ('rp_source', '${SOURCE}', '${AGE_GROUP}', '${GROUP}', '${ADMIN}', CURRENT_TIMESTAMP),
            ('rp_destination', '${DESTINATION}', '${AGE_GROUP}', '${GROUP}', '${ADMIN}', CURRENT_TIMESTAMP);
          INSERT INTO partner_scoped_role_appointments(
            id, user_id, roster_placement_id, role, age_group_id, group_id, started_at, appointed_by_user_id, appointment_reason
          )
          VALUES ('sra_source', '${SOURCE}', 'rp_source', 'group_leader', '${AGE_GROUP}', '${GROUP}', CURRENT_TIMESTAMP, '${ADMIN}', 'Source group leader fixture');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("equivalent collision cleanup", "merge-cleanup-preview-key");
      expect(previewed.state).toBe("previewed");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "membership", action: "merge", collisionPolicy: "destination_wins" }),
        expect.objectContaining({ resourceKind: "roster_placement", action: "merge", collisionPolicy: "destination_wins" }),
      ]));
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "merge-cleanup-apply-key");

      // (a) The scope archive count service.ts uses no longer sees the source row.
      const archiveCount = await one<{ count: string }>(
        database,
        "SELECT COUNT(*) AS count FROM partner_memberships WHERE group_id = $1 AND active = 1",
        [GROUP],
      );
      expect(Number(archiveCount.count)).toBe(1);
      const endedMembership = await one<{ user_id: string; active: number; ended_at: string | null }>(
        database,
        "SELECT user_id, active, ended_at FROM partner_memberships WHERE id = 'mem_source'",
      );
      expect(endedMembership.user_id).toBe(SOURCE);
      expect(endedMembership.active).toBe(0);
      expect(endedMembership.ended_at).not.toBeNull();
      const endedPlacement = await one<{ user_id: string; ended_at: string | null; ending_reason: string | null }>(
        database,
        "SELECT user_id, ended_at, ending_reason FROM partner_roster_placements WHERE id = 'rp_source'",
      );
      expect(endedPlacement.user_id).toBe(SOURCE);
      expect(endedPlacement.ended_at).not.toBeNull();
      expect(endedPlacement.ending_reason).toBe("Account transfer collision");

      // (b) The destination keeps its own rows and the recreated appointment.
      const destinationPlacement = await one<{ ended_at: string | null }>(database, "SELECT ended_at FROM partner_roster_placements WHERE id = 'rp_destination'");
      expect(destinationPlacement.ended_at).toBeNull();
      const sourceRole = await one<{ ended_at: string | null }>(database, "SELECT ended_at FROM partner_scoped_role_appointments WHERE id = 'sra_source'");
      expect(sourceRole.ended_at).not.toBeNull();

      // (d) The journal carries a before-value row for each ended carrier.
      const beforeValues = await rows<{ table_name: string; row_id: string; action: string }>(
        database,
        "SELECT table_name, row_id, action FROM partner_internal.account_transfer_before_values WHERE transfer_id = $1 AND row_id IN ('mem_source', 'rp_source') ORDER BY row_id",
        [previewed.transferId],
      );
      expect(beforeValues).toEqual([
        expect.objectContaining({ table_name: "partner_memberships", row_id: "mem_source", action: "merge" }),
        expect.objectContaining({ table_name: "partner_roster_placements", row_id: "rp_source", action: "merge" }),
      ]);

      // (c) Reversal restores the pre-transfer values.
      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the merge cleanup" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
      const reversalBody = reversalPreview.body as { reversalRevision: number };
      await reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: reversalBody.reversalRevision,
        reason: "undo the merge cleanup",
      }, "merge-cleanup-reverse-key");
      setPartnerDbForTests(null);

      const restoredMembership = await one<{ user_id: string; active: number; ended_at: string | null }>(
        database,
        "SELECT user_id, active, ended_at FROM partner_memberships WHERE id = 'mem_source'",
      );
      expect(restoredMembership).toMatchObject({ user_id: SOURCE, active: 1, ended_at: null });
      const restoredPlacement = await one<{ user_id: string; ended_at: string | null; ending_reason: string | null }>(
        database,
        "SELECT user_id, ended_at, ending_reason FROM partner_roster_placements WHERE id = 'rp_source'",
      );
      expect(restoredPlacement).toMatchObject({ user_id: SOURCE, ended_at: null, ending_reason: null });
      const restoredRole = await one<{ user_id: string; ended_at: string | null }>(database, "SELECT user_id, ended_at FROM partner_scoped_role_appointments WHERE id = 'sra_source'");
      expect(restoredRole).toMatchObject({ user_id: SOURCE, ended_at: null });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("stops a different-lookup phone identity collision for manual review", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_phone_identities(
            id, user_id, phone_lookup_hash, encrypted_phone, encryption_iv,
            encryption_auth_tag, encryption_key_version, bound_via
          )
          VALUES
            ('phi_source', '${SOURCE}', decode(repeat('a1', 32), 'hex'), decode(repeat('c3', 24), 'hex'),
             decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, 'self_service'),
            ('phi_destination', '${DESTINATION}', decode(repeat('b2', 32), 'hex'), decode(repeat('c3', 24), 'hex'),
             decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, 'self_service');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("phone identity collision", "phone-collision-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.blockers).toContain("nonequivalent_phone_identity_collision");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "phone_identity", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "phone-collision-apply-key",
      )).rejects.toMatchObject({ status: 409 });

      setPartnerDbForTests(null);
      const identities = await rows<{ id: string; user_id: string; replaced_at: string | null }>(
        database,
        "SELECT id, user_id, replaced_at FROM partner_phone_identities ORDER BY id",
      );
      expect(identities).toEqual([
        { id: "phi_destination", user_id: DESTINATION, replaced_at: null },
        { id: "phi_source", user_id: SOURCE, replaced_at: null },
      ]);
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 120_000);

  it("recreates a leader appointment against the destination's effective membership row", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, active, started_at)
          VALUES ('mem_source', '${SOURCE}', 'group_leader', '${AGE_GROUP}', '${GROUP}', 1, CURRENT_TIMESTAMP);
          INSERT INTO partner_leader_appointments(id, membership_id, user_id, role, age_group_id, group_id, started_at)
          VALUES ('lea_source', 'mem_source', '${SOURCE}', 'group_leader', '${AGE_GROUP}', '${GROUP}', CURRENT_TIMESTAMP);
        `,
      });
      await useDatabase(database);

      const previewed = await preview("move leader appointment", "leader-move-preview-key");
      expect(previewed.canApply).toBe(true);
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "leader-move-apply-key");

      const movedMembership = await one<{ user_id: string }>(database, "SELECT user_id FROM partner_memberships WHERE id = 'mem_source'");
      expect(movedMembership.user_id).toBe(DESTINATION);
      const historical = await one<{ user_id: string; ended_at: string | null }>(database, "SELECT user_id, ended_at FROM partner_leader_appointments WHERE id = 'lea_source'");
      expect(historical.user_id).toBe(SOURCE);
      expect(historical.ended_at).not.toBeNull();
      const recreated = await rows<{ id: string; user_id: string; membership_id: string; ended_at: string | null }>(
        database,
        "SELECT id, user_id, membership_id, ended_at FROM partner_leader_appointments WHERE id <> 'lea_source'",
      );
      expect(recreated).toHaveLength(1);
      // Anchored to the membership row the destination actually holds now.
      expect(recreated[0]).toMatchObject({ user_id: DESTINATION, membership_id: "mem_source", ended_at: null });

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the leader move" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
      const reversalBody = reversalPreview.body as { reversalRevision: number };
      await reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: reversalBody.reversalRevision,
        reason: "undo the leader move",
      }, "leader-move-reverse-key");
      setPartnerDbForTests(null);

      const restoredMembership = await one<{ user_id: string; active: number }>(database, "SELECT user_id, active FROM partner_memberships WHERE id = 'mem_source'");
      expect(restoredMembership).toMatchObject({ user_id: SOURCE, active: 1 });
      const restoredLeader = await one<{ user_id: string; membership_id: string; ended_at: string | null }>(
        database,
        "SELECT user_id, membership_id, ended_at FROM partner_leader_appointments WHERE id = 'lea_source'",
      );
      expect(restoredLeader).toMatchObject({ user_id: SOURCE, membership_id: "mem_source", ended_at: null });
      const child = await one<{ ended_at: string | null }>(database, "SELECT ended_at FROM partner_leader_appointments WHERE id <> 'lea_source'");
      expect(child.ended_at).not.toBeNull();
    } finally {
      await database.close();
    }
  }, 120_000);

  it("blocks a leader appointment the destination membership cannot carry", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_units(id, age_group_id, group_id, name, sort_order, created_at, updated_at)
          VALUES ('${UNIT}', '${AGE_GROUP}', '${GROUP}', 'Transfer Unit', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
          INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, unit_id, active, started_at)
          VALUES
            ('mem_source', '${SOURCE}', 'unit_leader', '${AGE_GROUP}', '${GROUP}', '${UNIT}', 1, CURRENT_TIMESTAMP),
            ('mem_destination', '${DESTINATION}', 'member', '${AGE_GROUP}', '${GROUP}', NULL, 1, CURRENT_TIMESTAMP);
          INSERT INTO partner_leader_appointments(id, membership_id, user_id, role, age_group_id, group_id, unit_id, started_at)
          VALUES ('lea_source', 'mem_source', '${SOURCE}', 'unit_leader', '${AGE_GROUP}', '${GROUP}', '${UNIT}', CURRENT_TIMESTAMP);
        `,
      });
      await useDatabase(database);

      const previewed = await preview("unsupported leader scope", "leader-scope-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.blockers).toContain("unsupported_role_scope");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "leader_appointment", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "leader-scope-apply-key",
      )).rejects.toMatchObject({ status: 409 });
      const leader = await one<{ user_id: string; ended_at: string | null }>(database, "SELECT user_id, ended_at FROM partner_leader_appointments WHERE id = 'lea_source'");
      expect(leader).toMatchObject({ user_id: SOURCE, ended_at: null });
    } finally {
      await database.close();
    }
  }, 120_000);

  it("keys song plan visibility by its plan so different plans move and a duplicate plan is destination wins", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO worship_services(id, service_date, service_slot, name, local_start_time, source, created_by_user_id)
          VALUES
            ('wsv_one', DATE '2027-05-01', 'saturday_morning', 'First Service', TIME '09:00', 'generated', '${ADMIN}'),
            ('wsv_two', DATE '2027-05-08', 'saturday_morning', 'Second Service', TIME '09:00', 'generated', '${ADMIN}');
          INSERT INTO worship_song_plans(id, service_id, created_by_user_id)
          VALUES ('wsp_one', 'wsv_one', '${ADMIN}'), ('wsp_two', 'wsv_two', '${ADMIN}');
          INSERT INTO worship_song_plan_visibility(id, song_plan_id, subject_type, user_id, granted_by_user_id)
          VALUES
            ('wspv_source_one', 'wsp_one', 'user', '${SOURCE}', '${ADMIN}'),
            ('wspv_source_two', 'wsp_two', 'user', '${SOURCE}', '${ADMIN}'),
            ('wspv_destination_one', 'wsp_one', 'user', '${DESTINATION}', '${ADMIN}');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("song plan visibility", "song-plan-preview-key");
      expect(previewed.canApply).toBe(true);
      const visibilityItems = previewed.items.filter((item) => item.resourceKind === "worship_song_plan_visibility");
      expect(visibilityItems).toEqual(expect.arrayContaining([
        expect.objectContaining({ action: "merge", collisionPolicy: "destination_wins" }),
        expect.objectContaining({ action: "move", collisionPolicy: "fill_destination" }),
      ]));

      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "song-plan-apply-key");
      const visibility = await rows<{ id: string; song_plan_id: string; user_id: string }>(
        database,
        "SELECT id, song_plan_id, user_id FROM worship_song_plan_visibility ORDER BY id",
      );
      expect(visibility).toEqual([
        { id: "wspv_destination_one", song_plan_id: "wsp_one", user_id: DESTINATION },
        { id: "wspv_source_one", song_plan_id: "wsp_one", user_id: SOURCE },
        { id: "wspv_source_two", song_plan_id: "wsp_two", user_id: DESTINATION },
      ]);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("repeats the same classification and revision across consecutive previews", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
          VALUES ('${OTHER_GROUP}', '${AGE_GROUP}', 'Second Transfer Group', 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
          INSERT INTO partner_roster_placements(id, user_id, age_group_id, group_id, created_by_user_id, started_at)
          VALUES
            ('rp_source', '${SOURCE}', '${AGE_GROUP}', '${GROUP}', '${ADMIN}', CURRENT_TIMESTAMP),
            ('rp_destination', '${DESTINATION}', '${AGE_GROUP}', '${OTHER_GROUP}', '${ADMIN}', CURRENT_TIMESTAMP);
        `,
      });
      await useDatabase(database);

      const first = await preview("repeat classification once", "repeat-preview-key-one");
      const second = await preview("repeat classification twice", "repeat-preview-key-two");
      expect(second.transferRevision).toBe(first.transferRevision);
      expect(second.items.map((item) => `${item.resourceKind}:${item.action}:${item.collisionPolicy}`))
        .toEqual(first.items.map((item) => `${item.resourceKind}:${item.action}:${item.collisionPolicy}`));
    } finally {
      await database.close();
    }
  }, 120_000);

  it("stops a scoped role for manual review when the destination placement cannot carry it", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
          VALUES ('${OTHER_GROUP}', '${AGE_GROUP}', 'Second Transfer Group', 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
          INSERT INTO partner_roster_placements(id, user_id, age_group_id, group_id, created_by_user_id, started_at)
          VALUES
            ('rp_source', '${SOURCE}', '${AGE_GROUP}', '${GROUP}', '${ADMIN}', CURRENT_TIMESTAMP),
            ('rp_destination', '${DESTINATION}', '${AGE_GROUP}', '${OTHER_GROUP}', '${ADMIN}', CURRENT_TIMESTAMP);
          INSERT INTO partner_scoped_role_appointments(
            id, user_id, roster_placement_id, role, age_group_id, group_id, started_at, appointed_by_user_id, appointment_reason
          )
          VALUES ('sra_source', '${SOURCE}', 'rp_source', 'group_leader', '${AGE_GROUP}', '${GROUP}', CURRENT_TIMESTAMP, '${ADMIN}', 'Source group leader fixture');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("unsupported role scope", "role-scope-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.canApply).toBe(false);
      expect(previewed.blockers).toContain("unsupported_role_scope");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "scoped_role", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));

      // A blocked preview is recorded as blocked and can never be applied.
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "role-scope-apply-key",
      )).rejects.toMatchObject({ status: 409 });
      const transfer = await one<{ state: string }>(database, "SELECT state FROM partner_account_transfers WHERE id = $1", [previewed.transferId]);
      expect(transfer.state).toBe("blocked");

      const role = await one<{ user_id: string; ended_at: string | null }>(database, "SELECT user_id, ended_at FROM partner_scoped_role_appointments WHERE id = 'sra_source'");
      expect(role).toMatchObject({ user_id: SOURCE, ended_at: null });
      const sourceProfile = await one<{ active: number; transfer_in_progress: boolean }>(database, "SELECT active, transfer_in_progress FROM partner_profiles WHERE id = $1", [SOURCE]);
      expect(sourceProfile).toMatchObject({ active: 1, transfer_in_progress: false });
    } finally {
      await database.close();
    }
  }, 120_000);

  it("keeps an already-active equivalent role at the destination and ends the duplicate source role", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES
            ('gra_source_overseer', '${SOURCE}', 'overseer', CURRENT_TIMESTAMP, '${ADMIN}', 'Source overseer fixture'),
            ('gra_destination_overseer', '${DESTINATION}', 'overseer', CURRENT_TIMESTAMP, '${ADMIN}', 'Destination overseer fixture');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("duplicate overseer merge", "role-merge-preview-key");
      expect(previewed.canApply).toBe(true);
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "global_role", action: "merge", collisionPolicy: "destination_wins" }),
      ]));
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "role-merge-apply-key");

      const appointments = await rows<{ id: string; user_id: string; role: string; ended_at: string | null }>(
        database,
        "SELECT id, user_id, role, ended_at FROM partner_global_role_appointments WHERE role = 'overseer' ORDER BY id",
      );
      expect(appointments).toEqual([
        expect.objectContaining({ id: "gra_destination_overseer", user_id: DESTINATION, ended_at: null }),
        expect.objectContaining({ id: "gra_source_overseer", user_id: SOURCE, ended_at: expect.anything() }),
      ]);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("ends the immutable source role and recreates it for the destination", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_source_overseer', '${SOURCE}', 'overseer', CURRENT_TIMESTAMP, '${ADMIN}', 'Source overseer fixture');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("move overseer authority", "role-move-preview-key");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "global_role", action: "end", collisionPolicy: "end_and_recreate" }),
      ]));
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "role-move-apply-key");

      const historical = await one<{ user_id: string; ended_at: string | null; ended_by_user_id: string | null }>(
        database,
        "SELECT user_id, ended_at, ended_by_user_id FROM partner_global_role_appointments WHERE id = 'gra_source_overseer'",
      );
      expect(historical.user_id).toBe(SOURCE);
      expect(historical.ended_at).not.toBeNull();
      expect(historical.ended_by_user_id).toBe(ADMIN);

      const recreated = await rows<{ id: string; user_id: string; ended_at: string | null }>(
        database,
        "SELECT id, user_id, ended_at FROM partner_global_role_appointments WHERE role = 'overseer' AND id <> 'gra_source_overseer'",
      );
      expect(recreated).toHaveLength(1);
      expect(recreated[0]).toMatchObject({ user_id: DESTINATION, ended_at: null });
      expect(recreated[0].id.startsWith("gro_")).toBe(true);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("treats an active or pending Rooms reservation as a manual-review blocker", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO rooms_reservations(
            id, owner_user_id, display_name_snapshot, booking_date, starts_at, ends_at,
            original_ends_at, requested_resource_types, purpose, status, source
          )
          VALUES
            ('res_future_confirmed', '${SOURCE}', 'Source Member', DATE '2027-03-10',
             TIMESTAMPTZ '2027-03-10T18:00:00Z', TIMESTAMPTZ '2027-03-10T20:00:00Z',
             TIMESTAMPTZ '2027-03-10T20:00:00Z', ARRAY['room']::TEXT[], 'group', 'confirmed', 'member'),
            ('res_pending_legacy', '${DESTINATION}', 'Destination Member', DATE '2027-03-11',
             TIMESTAMPTZ '2027-03-11T18:00:00Z', TIMESTAMPTZ '2027-03-11T20:00:00Z',
             TIMESTAMPTZ '2027-03-11T20:00:00Z', ARRAY['room']::TEXT[], 'group', 'pending_legacy', 'firebase_import');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("reservation review", "reservation-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.canApply).toBe(false);
      expect(previewed.blockers).toContain("rooms_reservation");

      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "reservation-apply-key",
      )).rejects.toMatchObject({ status: 409 });
    } finally {
      await database.close();
    }
  }, 120_000);

  it("leaves concluded reservations and the immutable calendar export with the source account", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO rooms_reservations(
            id, owner_user_id, display_name_snapshot, booking_date, starts_at, ends_at,
            original_ends_at, requested_resource_types, purpose, status, source,
            cancelled_at, cancelled_by_user_id, decided_at, decided_by_user_id
          )
          VALUES
            ('res_cancelled', '${SOURCE}', 'Source Member', DATE '2025-03-10',
             TIMESTAMPTZ '2025-03-10T18:00:00Z', TIMESTAMPTZ '2025-03-10T20:00:00Z',
             TIMESTAMPTZ '2025-03-10T20:00:00Z', ARRAY['room']::TEXT[], 'group', 'cancelled', 'member',
             TIMESTAMPTZ '2025-03-09T18:00:00Z', '${ADMIN}', NULL, NULL),
            ('res_declined', '${SOURCE}', 'Source Member', DATE '2025-03-11',
             TIMESTAMPTZ '2025-03-11T18:00:00Z', TIMESTAMPTZ '2025-03-11T20:00:00Z',
             TIMESTAMPTZ '2025-03-11T20:00:00Z', ARRAY['room']::TEXT[], 'group', 'declined', 'member',
             NULL, NULL, TIMESTAMPTZ '2025-03-10T18:00:00Z', '${ADMIN}');
          INSERT INTO rooms_calendar_exports(id, reservation_id, user_id, include_purpose)
          VALUES ('rce_source_export', 'res_cancelled', '${SOURCE}', FALSE);
        `,
      });
      await useDatabase(database);

      const previewed = await preview("historical reservations stay", "concluded-preview-key");
      expect(previewed.blockers).not.toContain("rooms_reservation");
      expect(previewed.canApply).toBe(true);
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "concluded-apply-key");

      const reservations = await rows<{ id: string; owner_user_id: string }>(
        database,
        "SELECT id, owner_user_id FROM rooms_reservations ORDER BY id",
      );
      expect(reservations).toEqual([
        { id: "res_cancelled", owner_user_id: SOURCE },
        { id: "res_declined", owner_user_id: SOURCE },
      ]);
      const exported = await one<{ user_id: string }>(database, "SELECT user_id FROM rooms_calendar_exports WHERE id = 'rce_source_export'");
      expect(exported.user_id).toBe(SOURCE);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("blocks a live suspension, an open access request, an open replacement offer, and a grant and denial conflict", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO rooms_override_suspensions(id, user_id, reason, starts_at, ends_at, created_by_user_id)
          VALUES ('ros_source', '${SOURCE}', 'Suspended for repeated no-shows', CURRENT_TIMESTAMP - INTERVAL '1 day', CURRENT_TIMESTAMP + INTERVAL '30 days', '${ADMIN}');
          INSERT INTO rooms_access_requests(id, requester_user_id, status, request_reason)
          VALUES ('rar_source', '${SOURCE}', 'pending', 'Requesting Rooms access');
          INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id, started_at)
          VALUES ('mg_source_rooms', '${SOURCE}', 'rooms', '${ADMIN}', CURRENT_TIMESTAMP);
          INSERT INTO partner_module_denials(id, user_id, module, denied_by_user_id, denial_reason)
          VALUES ('mdn_destination_rooms', '${DESTINATION}', 'rooms', '${ADMIN}', 'Denied pending review');
          INSERT INTO rooms_reservations(
            id, owner_user_id, display_name_snapshot, booking_date, starts_at, ends_at,
            original_ends_at, requested_resource_types, purpose, status, source,
            cancelled_at, cancelled_by_user_id
          )
          VALUES
            ('res_admin_target', '${ADMIN}', 'Transfer Admin', DATE '2025-04-10',
             TIMESTAMPTZ '2025-04-10T18:00:00Z', TIMESTAMPTZ '2025-04-10T20:00:00Z',
             TIMESTAMPTZ '2025-04-10T20:00:00Z', ARRAY['room']::TEXT[], 'group', 'cancelled', 'member',
             TIMESTAMPTZ '2025-04-09T18:00:00Z', '${ADMIN}'),
            ('res_source_displaced', '${SOURCE}', 'Source Member', DATE '2025-04-11',
             TIMESTAMPTZ '2025-04-11T18:00:00Z', TIMESTAMPTZ '2025-04-11T20:00:00Z',
             TIMESTAMPTZ '2025-04-11T20:00:00Z', ARRAY['room']::TEXT[], 'group', 'cancelled', 'member',
             TIMESTAMPTZ '2025-04-10T18:00:00Z', '${ADMIN}');
          INSERT INTO rooms_override_requests(
            id, requester_user_id, submitted_by_user_id, target_reservation_id,
            target_reservation_version, target_priority_level, booking_date, starts_at, ends_at,
            resource_type, purpose, priority_level, effective_priority_level,
            operational_reason, slot_reason, alternatives_checked, status,
            decided_at, decided_by_user_id
          )
          VALUES (
            'ror_admin', '${ADMIN}', '${ADMIN}', 'res_admin_target', 1, 2, DATE '2025-04-10',
            TIMESTAMPTZ '2025-04-10T18:00:00Z', TIMESTAMPTZ '2025-04-10T20:00:00Z',
            'room', 'group', 1, 1, 'Priority study need for a group', 'Only slot available today',
            TRUE, 'approved', TIMESTAMPTZ '2025-04-09T18:00:00Z', '${ADMIN}'
          );
          INSERT INTO rooms_override_decisions(
            id, request_id, decided_by_user_id, outcome, resolution, target_reservation_id,
            target_version_before, displaced_user_id, requester_priority_level,
            target_priority_level, comparison_json
          )
          VALUES (
            'rod_admin', 'ror_admin', '${ADMIN}', 'offered', 'replacement_offer', 'res_admin_target', 1,
            '${SOURCE}', 1, 2, '{}'::JSONB
          );
          INSERT INTO rooms_override_replacement_offers(
            id, request_id, decision_id, displaced_reservation_id, displaced_user_id,
            offered_unit_id, offered_resource_type, offered_starts_at, offered_ends_at, state
          )
          VALUES (
            'rro_source', 'ror_admin', 'rod_admin', 'res_source_displaced', '${SOURCE}',
            'unit-1', 'room', TIMESTAMPTZ '2025-04-11T18:00:00Z', TIMESTAMPTZ '2025-04-11T20:00:00Z', 'pending'
          );
        `,
      });
      await useDatabase(database);

      const previewed = await preview("blocked by open workflows", "blockers-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.canApply).toBe(false);
      expect(previewed.blockers).toEqual(expect.arrayContaining([
        "rooms_suspension",
        "open_rooms_workflow",
        "rooms_offer",
        "active_module_denial",
        "grant_denial_conflict",
      ]));
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "module_denial", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));
    } finally {
      await database.close();
    }
  }, 120_000);

  it("refuses a stale preview revision and leaves both accounts active with unchanged sessions", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        sourceSession: true,
        extra: `
          INSERT INTO partner_memberships(id, user_id, role, age_group_id, group_id, active, started_at)
          VALUES ('mem_source', '${SOURCE}', 'member', '${AGE_GROUP}', '${GROUP}', 1, CURRENT_TIMESTAMP);
        `,
      });
      await useDatabase(database);

      const previewed = await preview("stale revision review", "stale-preview-key");
      expect(previewed.canApply).toBe(true);

      // A new safe source row after the preview changes the transfer revision.
      await database.exec(`
        INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id, started_at)
        VALUES ('mg_source_worship', '${SOURCE}', 'worship', '${ADMIN}', CURRENT_TIMESTAMP);
      `);

      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "stale-apply-key",
      )).rejects.toMatchObject({ code: "stale_transfer", status: 409 });

      const profiles = await rows<{ id: string; active: number; lifecycle_state: string; transfer_in_progress: boolean }>(
        database,
        "SELECT id, active, lifecycle_state, transfer_in_progress FROM partner_profiles WHERE id IN ($1, $2) ORDER BY id",
        [SOURCE, DESTINATION],
      );
      for (const profile of profiles) {
        expect(profile.active).toBe(1);
        expect(profile.lifecycle_state).toBe("operational");
        expect(profile.transfer_in_progress).toBe(false);
      }
      const sessions = await rows<{ id: string; revoked_at: string | null }>(database, "SELECT id, revoked_at FROM partner_sessions ORDER BY id");
      expect(sessions.every((session) => session.revoked_at === null)).toBe(true);
      const membership = await one<{ user_id: string }>(database, "SELECT user_id FROM partner_memberships WHERE id = 'mem_source'");
      expect(membership.user_id).toBe(SOURCE);
      const transfer = await one<{ state: string }>(database, "SELECT state FROM partner_account_transfers WHERE id = $1", [previewed.transferId]);
      expect(transfer.state).toBe("previewed");
    } finally {
      await database.close();
    }
  }, 120_000);

  it("rolls the whole apply transaction back when a write fails after the source freeze", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        sourceSession: true,
        extra: `
          INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id, started_at)
          VALUES ('mg_source_worship', '${SOURCE}', 'worship', '${ADMIN}', CURRENT_TIMESTAMP);
        `,
      });
      let frozenMidApply = false;
      await useDatabase(database, async (query, _params, client) => {
        if (query.includes("freeze_transfer_source")) {
          const observed = await client.query<{ transfer_in_progress: boolean }>(
            "SELECT transfer_in_progress FROM partner_profiles WHERE id = $1",
            [SOURCE],
          );
          frozenMidApply = observed.rows[0]?.transfer_in_progress === true;
        }
        if (query.startsWith("UPDATE partner_module_grants SET user_id")) {
          throw new Error("Injected mid-apply failure after the first carrier write.");
        }
      });

      const previewed = await preview("rollback review", "rollback-preview-key");
      expect(previewed.canApply).toBe(true);
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "rollback-apply-key",
      )).rejects.toThrow(/Injected mid-apply failure/);
      expect(frozenMidApply).toBe(true);

      setPartnerDbForTests(null);
      const sourceProfile = await one<{ active: number; lifecycle_state: string; transfer_in_progress: boolean }>(
        database,
        "SELECT active, lifecycle_state, transfer_in_progress FROM partner_profiles WHERE id = $1",
        [SOURCE],
      );
      expect(sourceProfile).toMatchObject({ active: 1, lifecycle_state: "operational", transfer_in_progress: false });
      const sessions = await rows<{ revoked_at: string | null }>(database, "SELECT revoked_at FROM partner_sessions");
      expect(sessions.every((session) => session.revoked_at === null)).toBe(true);
      const grant = await one<{ user_id: string; ended_at: string | null }>(database, "SELECT user_id, ended_at FROM partner_module_grants WHERE id = 'mg_source_worship'");
      expect(grant).toMatchObject({ user_id: SOURCE, ended_at: null });
      const transfer = await one<{ state: string }>(database, "SELECT state FROM partner_account_transfers WHERE id = $1", [previewed.transferId]);
      expect(transfer.state).toBe("previewed");
      const journal = await rows(database, "SELECT 1 FROM partner_internal.account_transfer_journal WHERE transfer_id = $1", [previewed.transferId]);
      expect(journal).toHaveLength(0);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("rejects a grant written against a frozen transfer source", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database);
      const barrier: string[] = [];
      await useDatabase(database, async (query, _params, client) => {
        // Deterministic barrier: the first statement after the source freeze,
        // inside the same apply transaction, with no sleep anywhere. PGlite has
        // one connection, so this proves the trigger predicate under a
        // savepoint. Real multi-connection contention is a Section 9A gate.
        if (!query.includes("freeze_transfer_source")) return;
        await client.query("SAVEPOINT concurrent_writer");
        try {
          await client.query("SELECT partner_internal.assert_transfer_source_writable($1)", [SOURCE]);
          barrier.push("accepted");
        } catch (error) {
          barrier.push(String((error as Error).message));
        }
        await client.query("ROLLBACK TO SAVEPOINT concurrent_writer");
        await client.query("RELEASE SAVEPOINT concurrent_writer");
      });

      const previewed = await preview("freeze review", "freeze-preview-key");
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "freeze-apply-key");
      expect(barrier).toHaveLength(1);
      expect(barrier[0]).toMatch(/frozen/i);

      setPartnerDbForTests(null);
      await expect(database.query(
        "INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id) VALUES ($1, $2, 'rooms', $3)",
        ["mg_concurrent", SOURCE, ADMIN],
      )).rejects.toThrow(/frozen/i);
      const orphans = await rows(database, "SELECT 1 FROM partner_module_grants WHERE user_id = $1", [SOURCE]);
      expect(orphans).toHaveLength(0);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("replays one idempotency key exactly, rejects a changed fingerprint, and rejects an in-progress key", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database);
      await useDatabase(database);

      const previewed = await preview("idempotency review", "idempotency-preview-key");
      const first = await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "idempotency-apply-key");
      expect(first.replay).toBe(false);

      const replayed = await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "idempotency-apply-key");
      expect(replayed.replay).toBe(true);
      expect(replayed.status).toBe(first.status);
      expect(replayed.body).toEqual(first.body);

      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision + 1 },
        "idempotency-apply-key",
      )).rejects.toMatchObject({ code: "idempotency_conflict", status: 409 });

      const inProgressKey = "idempotency-in-progress-key";
      const fingerprint = requestFingerprintHash({ sourceUserId: SOURCE, destinationUserId: DESTINATION, reason: "in progress review" });
      await database.query(
        `INSERT INTO partner_mutation_requests
           (id, actor_user_id, operation, idempotency_key_hash, request_fingerprint_hash, state, expires_at)
         VALUES ($1, $2, $3, $4, $5, 'processing', CURRENT_TIMESTAMP + INTERVAL '1 day')`,
        [
          "mut_00000000000000000000000000000001",
          ADMIN,
          ACCOUNT_TRANSFER_OPERATIONS.PREVIEW_OPERATION,
          createHash("sha256").update(inProgressKey, "utf8").digest(),
          fingerprint,
        ],
      );
      await expect(preview("in progress review", inProgressKey)).rejects.toMatchObject({ code: "mutation_in_progress", status: 409 });
    } finally {
      await database.close();
    }
  }, 120_000);

  it("shows an acting administrator collision in preview instead of failing during apply", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    const destinationActor = { ...actor, sessionId: DESTINATION_SESSION, user: { ...actor.user, id: DESTINATION } } as PartnerActor;
    const sourceActor = { ...actor, sessionId: SOURCE_SESSION, user: { ...actor.user, id: SOURCE } } as PartnerActor;
    try {
      await seed(database, {
        sourceSession: true,
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES
            ('gra_source_admin', '${SOURCE}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Source administrator fixture'),
            ('gra_destination_admin', '${DESTINATION}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Destination administrator fixture');
        `,
      });
      await database.exec(sessionInsert(DESTINATION_SESSION, DESTINATION, "73"));
      await useDatabase(database);

      const byDestination = await previewAccountTransfer(
        destinationActor,
        { sourceUserId: SOURCE, destinationUserId: DESTINATION, reason: "destination administrator acts" },
        "actor-destination-preview-key",
      );
      const destinationPreview = byDestination.body as PreviewBody;
      expect(destinationPreview.state).toBe("blocked");
      expect(destinationPreview.canApply).toBe(false);
      expect(destinationPreview.blockers).toContain("actor_destination_forbidden");

      await expect(applyAccountTransfer(
        destinationActor,
        { transferId: destinationPreview.transferId, transferRevision: destinationPreview.transferRevision },
        "actor-destination-apply-key",
      )).rejects.toMatchObject({ code: "actor_destination_forbidden", status: 409 });

      const bySource = await previewAccountTransfer(
        sourceActor,
        { sourceUserId: SOURCE, destinationUserId: DESTINATION, reason: "source administrator acts" },
        "actor-source-preview-key",
      );
      const sourcePreview = bySource.body as PreviewBody;
      expect(sourcePreview.state).toBe("blocked");
      expect(sourcePreview.blockers).toContain("actor_source_forbidden");
      await expect(applyAccountTransfer(
        sourceActor,
        { transferId: sourcePreview.transferId, transferRevision: sourcePreview.transferRevision },
        "actor-source-apply-key",
      )).rejects.toMatchObject({ code: "actor_source_forbidden", status: 409 });

      setPartnerDbForTests(null);
      const profiles = await rows<{ id: string; active: number; lifecycle_state: string; transfer_in_progress: boolean }>(
        database,
        "SELECT id, active, lifecycle_state, transfer_in_progress FROM partner_profiles WHERE id IN ($1, $2) ORDER BY id",
        [SOURCE, DESTINATION],
      );
      expect(profiles).toHaveLength(2);
      for (const profile of profiles) {
        expect(profile).toMatchObject({ active: 1, lifecycle_state: "operational", transfer_in_progress: false });
      }
      const sessions = await rows<{ revoked_at: string | null }>(database, "SELECT revoked_at FROM partner_sessions");
      expect(sessions.every((session) => session.revoked_at === null)).toBe(true);
    } finally {
      await database.close();
    }
  }, 120_000);

  it("names the acting administrator collision on reversal instead of calling it stale", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    const destinationActor = { ...actor, sessionId: DESTINATION_SESSION, user: { ...actor.user, id: DESTINATION } } as PartnerActor;
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_destination_admin', '${DESTINATION}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Destination administrator fixture');
          INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id, started_at)
          VALUES ('mg_source_rooms', '${SOURCE}', 'rooms', '${ADMIN}', CURRENT_TIMESTAMP);
        `,
      });
      await database.exec(sessionInsert(DESTINATION_SESSION, DESTINATION, "73"));
      await useDatabase(database);

      const previewed = await preview("transfer before reversal collision", "reversal-actor-preview-key");
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "reversal-actor-apply-key");

      await expect(previewAccountTransferReversal(destinationActor, { transferId: previewed.transferId, reason: "destination reverses its own transfer" }))
        .rejects.toMatchObject({ code: "actor_destination_forbidden", status: 409 });
      await expect(reverseAccountTransfer(destinationActor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: 1,
        reason: "destination reverses its own transfer",
      }, "reversal-actor-reverse-key")).rejects.toMatchObject({ code: "actor_destination_forbidden", status: 409 });

      // The third-party administrator still reverses cleanly.
      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "third party reverses" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 120_000);

  it("refuses a reversal that would end the destination's last authenticating administrator", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      // A non-credentialed acting administrator is the only reachable shape:
      // any credentialed third administrator would itself satisfy the quorum.
      await seed(database, {
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_source_admin', '${SOURCE}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Source administrator fixture');
          INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${SOURCE}', ${CREDENTIAL_VALUES});
          INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${ADMIN}', ${CREDENTIAL_VALUES});
        `,
      });
      await useDatabase(database);
      const previewed = await preview("move administrator authority", "reversal-quorum-preview-key");
      expect(previewed.canApply).toBe(true);
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "reversal-quorum-apply-key");

      // Drop the acting administrator's credential so the destination child is
      // the only authenticating administrator the reversal could end.
      setPartnerDbForTests(null);
      await database.query("DELETE FROM partner_password_credentials WHERE user_id = $1", [ADMIN]);
      await useDatabase(database);

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the authority move" });
      const body = reversalPreview.body as { canReverse: boolean; reversalRevision: number; blockers: string[] };
      expect(body.canReverse).toBe(false);
      expect(body.blockers).toContain("last_app_admin");
      await expect(reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: body.reversalRevision,
        reason: "undo the authority move",
      }, "reversal-quorum-reverse-key")).rejects.toMatchObject({ status: 409 });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 120_000);

  it("ends a merged worship roster entry and accommodation and restores them on reversal", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO worship_departments(id, name, slug, sort_order, created_by_user_id)
          VALUES ('${DEPARTMENT}', 'Transfer Department', 'transfer-department', 1, '${ADMIN}');
          INSERT INTO worship_roster_entries(id, department_id, user_id, display_name, active, created_by_user_id)
          VALUES
            ('wre_source', '${DEPARTMENT}', '${SOURCE}', 'Source Singer', TRUE, '${ADMIN}'),
            ('wre_destination', '${DEPARTMENT}', '${DESTINATION}', 'Destination Singer', TRUE, '${ADMIN}');
          INSERT INTO worship_accommodations(
            id, subject_user_id, department_id, encrypted_payload, encryption_iv,
            encryption_auth_tag, encryption_key_version, updated_by_user_id
          )
          VALUES
            ('wac_source', '${SOURCE}', '${DEPARTMENT}', decode(repeat('c3', 24), 'hex'),
             decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, '${ADMIN}'),
            ('wac_destination', '${DESTINATION}', '${DEPARTMENT}', decode(repeat('c3', 24), 'hex'),
             decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, '${ADMIN}');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("worship roster merge", "roster-entry-preview-key");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "worship_roster_entry", action: "merge", collisionPolicy: "destination_wins" }),
      ]));
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "roster-entry-apply-key");

      // The same predicate src/lib/worship/service.ts reads the roster with.
      const visible = await rows<{ id: string }>(
        database,
        "SELECT id FROM worship_roster_entries WHERE department_id = $1 AND archived_at IS NULL ORDER BY id",
        [DEPARTMENT],
      );
      expect(visible).toEqual([{ id: "wre_destination" }]);
      const endedEntry = await one<{ user_id: string; active: boolean; archived_at: string | null; archived_by_user_id: string | null }>(
        database,
        "SELECT user_id, active, archived_at, archived_by_user_id FROM worship_roster_entries WHERE id = 'wre_source'",
      );
      expect(endedEntry.user_id).toBe(SOURCE);
      expect(endedEntry.active).toBe(false);
      expect(endedEntry.archived_at).not.toBeNull();
      expect(endedEntry.archived_by_user_id).toBe(ADMIN);
      const destinationEntry = await one<{ user_id: string; active: boolean; archived_at: string | null }>(
        database,
        "SELECT user_id, active, archived_at FROM worship_roster_entries WHERE id = 'wre_destination'",
      );
      expect(destinationEntry).toMatchObject({ user_id: DESTINATION, active: true, archived_at: null });
      const accommodations = await rows<{ id: string; subject_user_id: string; archived_at: string | null }>(
        database,
        "SELECT id, subject_user_id, archived_at FROM worship_accommodations WHERE archived_at IS NULL ORDER BY id",
      );
      expect(accommodations).toEqual([{ id: "wac_destination", subject_user_id: DESTINATION, archived_at: null }]);

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the roster merge" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
      const reversalBody = reversalPreview.body as { reversalRevision: number };
      await reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: reversalBody.reversalRevision,
        reason: "undo the roster merge",
      }, "roster-entry-reverse-key");
      setPartnerDbForTests(null);

      const restoredEntry = await one<{ user_id: string; active: boolean; archived_at: string | null }>(
        database,
        "SELECT user_id, active, archived_at FROM worship_roster_entries WHERE id = 'wre_source'",
      );
      expect(restoredEntry).toMatchObject({ user_id: SOURCE, active: true, archived_at: null });
      const restoredAccommodation = await one<{ subject_user_id: string; archived_at: string | null }>(
        database,
        "SELECT subject_user_id, archived_at FROM worship_accommodations WHERE id = 'wac_source'",
      );
      expect(restoredAccommodation).toMatchObject({ subject_user_id: SOURCE, archived_at: null });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("stops an anchored accommodation when the destination is not on that department", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO worship_departments(id, name, slug, sort_order, created_by_user_id)
          VALUES ('${DEPARTMENT}', 'Transfer Department', 'transfer-department', 1, '${ADMIN}');
          INSERT INTO worship_roster_entries(id, department_id, user_id, display_name, active, created_by_user_id)
          VALUES ('wre_source', '${DEPARTMENT}', '${SOURCE}', 'Source Singer', TRUE, '${ADMIN}');
          INSERT INTO worship_accommodations(
            id, subject_user_id, roster_entry_id, department_id, encrypted_payload, encryption_iv,
            encryption_auth_tag, encryption_key_version, updated_by_user_id
          )
          VALUES ('wac_source', '${SOURCE}', 'wre_source', '${DEPARTMENT}', decode(repeat('c3', 24), 'hex'),
                 decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, '${ADMIN}');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("unanchorable accommodation", "accommodation-anchor-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.blockers).toContain("unsupported_accommodation_anchor");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "worship_accommodation", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "accommodation-anchor-apply-key",
      )).rejects.toMatchObject({ status: 409 });

      setPartnerDbForTests(null);
      const unchanged = await one<{ subject_user_id: string; roster_entry_id: string; archived_at: string | null }>(
        database,
        "SELECT subject_user_id, roster_entry_id, archived_at FROM worship_accommodations WHERE id = 'wac_source'",
      );
      expect(unchanged).toMatchObject({ subject_user_id: SOURCE, roster_entry_id: "wre_source", archived_at: null });
      const entry = await one<{ user_id: string; active: boolean }>(database, "SELECT user_id, active FROM worship_roster_entries WHERE id = 'wre_source'");
      expect(entry).toMatchObject({ user_id: SOURCE, active: true });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("restores an empty destination display name instead of writing null into it", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `UPDATE partner_profiles SET display_name = '' WHERE id = '${DESTINATION}';`,
      });
      await useDatabase(database);

      const previewed = await preview("fill the empty display name", "empty-display-name-preview-key");
      expect(previewed.canApply).toBe(true);
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "empty-display-name-apply-key");
      const filled = await one<{ display_name: string }>(database, "SELECT display_name FROM partner_profiles WHERE id = $1", [DESTINATION]);
      expect(filled.display_name).toBe("Source Member");

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the display name fill" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
      const reversalBody = reversalPreview.body as { reversalRevision: number };
      await reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: reversalBody.reversalRevision,
        reason: "undo the display name fill",
      }, "empty-display-name-reverse-key");
      setPartnerDbForTests(null);
      const restored = await one<{ display_name: string }>(database, "SELECT display_name FROM partner_profiles WHERE id = $1", [DESTINATION]);
      expect(restored.display_name).toBe("");
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("keeps one department accommodation on the destination when both accounts hold one", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO worship_departments(id, name, slug, sort_order, created_by_user_id)
          VALUES ('${DEPARTMENT}', 'Transfer Department', 'transfer-department', 1, '${ADMIN}');
          INSERT INTO worship_roster_entries(id, department_id, user_id, display_name, active, created_by_user_id)
          VALUES
            ('wre_source', '${DEPARTMENT}', '${SOURCE}', 'Source Singer', TRUE, '${ADMIN}'),
            ('wre_destination', '${DEPARTMENT}', '${DESTINATION}', 'Destination Singer', TRUE, '${ADMIN}');
          INSERT INTO worship_accommodations(
            id, subject_user_id, roster_entry_id, department_id, encrypted_payload, encryption_iv,
            encryption_auth_tag, encryption_key_version, updated_by_user_id
          )
          VALUES
            ('wac_source', '${SOURCE}', 'wre_source', '${DEPARTMENT}', decode(repeat('c3', 24), 'hex'),
             decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, '${ADMIN}'),
            ('wac_destination', '${DESTINATION}', 'wre_destination', '${DEPARTMENT}', decode(repeat('c3', 24), 'hex'),
             decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, '${ADMIN}');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("shared department accommodation", "accommodation-merge-preview-key");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "worship_accommodation", action: "merge", collisionPolicy: "destination_wins" }),
      ]));
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "accommodation-merge-apply-key");

      // The worship day-of reader predicate at src/lib/worship/service.ts.
      const visible = await rows<{ id: string; subject_user_id: string }>(
        database,
        "SELECT id, subject_user_id FROM worship_accommodations WHERE archived_at IS NULL AND roster_entry_id = ANY($1::TEXT[]) ORDER BY id",
        [["wre_source", "wre_destination"]],
      );
      expect(visible).toEqual([{ id: "wac_destination", subject_user_id: DESTINATION }]);

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the accommodation merge" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
      const reversalBody = reversalPreview.body as { reversalRevision: number };
      await reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: reversalBody.reversalRevision,
        reason: "undo the accommodation merge",
      }, "accommodation-merge-reverse-key");
      setPartnerDbForTests(null);
      const restored = await one<{ subject_user_id: string; roster_entry_id: string; archived_at: string | null }>(
        database,
        "SELECT subject_user_id, roster_entry_id, archived_at FROM worship_accommodations WHERE id = 'wac_source'",
      );
      expect(restored).toMatchObject({ subject_user_id: SOURCE, roster_entry_id: "wre_source", archived_at: null });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("keeps an anchored accommodation out of the move even when the destination is on that department", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO worship_departments(id, name, slug, sort_order, created_by_user_id)
          VALUES
            ('${DEPARTMENT}', 'Transfer Department', 'transfer-department', 1, '${ADMIN}'),
            ('${SECOND_DEPARTMENT}', 'Second Department', 'second-department', 2, '${ADMIN}');
          INSERT INTO worship_roster_entries(id, department_id, user_id, display_name, active, created_by_user_id)
          VALUES
            ('wre_source_a', '${SECOND_DEPARTMENT}', '${SOURCE}', 'Source Singer A', TRUE, '${ADMIN}'),
            ('wre_source_b', '${DEPARTMENT}', '${SOURCE}', 'Source Singer B', TRUE, '${ADMIN}'),
            ('wre_destination', '${DEPARTMENT}', '${DESTINATION}', 'Destination Singer', TRUE, '${ADMIN}');
          INSERT INTO worship_accommodations(
            id, subject_user_id, roster_entry_id, department_id, encrypted_payload, encryption_iv,
            encryption_auth_tag, encryption_key_version, updated_by_user_id
          )
          VALUES ('wac_source', '${SOURCE}', 'wre_source_b', '${DEPARTMENT}', decode(repeat('c3', 24), 'hex'),
                 decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, '${ADMIN}');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("anchored accommodation stays", "accommodation-anchored-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.blockers).toContain("unsupported_accommodation_anchor");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "worship_accommodation", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "accommodation-anchored-apply-key",
      )).rejects.toMatchObject({ status: 409 });

      setPartnerDbForTests(null);
      // The higher-id anchor is untouched, so no lowest-id re-derivation ran.
      const unchanged = await one<{ subject_user_id: string; roster_entry_id: string }>(
        database,
        "SELECT subject_user_id, roster_entry_id FROM worship_accommodations WHERE id = 'wac_source'",
      );
      expect(unchanged).toMatchObject({ subject_user_id: SOURCE, roster_entry_id: "wre_source_b" });
      const entries = await rows<{ id: string; active: boolean }>(database, "SELECT id, active FROM worship_roster_entries WHERE user_id = $1 ORDER BY id", [SOURCE]);
      expect(entries).toEqual([{ id: "wre_source_a", active: true }, { id: "wre_source_b", active: true }]);
      // wre_source_a sorts lower, so a lowest-id re-derivation would have moved
      // the anchor. The anchor is untouched because the row never moves.
      expect(unchanged.roster_entry_id).not.toBe("wre_source_a");
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("refuses a reversal after a moved accommodation gains a roster anchor", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO worship_departments(id, name, slug, sort_order, created_by_user_id)
          VALUES ('${DEPARTMENT}', 'Transfer Department', 'transfer-department', 1, '${ADMIN}');
          INSERT INTO worship_roster_entries(id, department_id, user_id, display_name, active, created_by_user_id)
          VALUES ('wre_destination', '${DEPARTMENT}', '${DESTINATION}', 'Destination Singer', TRUE, '${ADMIN}');
          INSERT INTO worship_accommodations(
            id, subject_user_id, department_id, encrypted_payload, encryption_iv,
            encryption_auth_tag, encryption_key_version, updated_by_user_id
          )
          VALUES ('wac_source', '${SOURCE}', '${DEPARTMENT}', decode(repeat('c3', 24), 'hex'),
                 decode(repeat('d4', 12), 'hex'), decode(repeat('e5', 16), 'hex'), 1, '${ADMIN}');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("unanchored accommodation moves", "accommodation-drift-preview-key");
      expect(previewed.canApply).toBe(true);
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "accommodation-drift-apply-key");
      const moved = await one<{ subject_user_id: string; roster_entry_id: string | null }>(
        database,
        "SELECT subject_user_id, roster_entry_id FROM worship_accommodations WHERE id = 'wac_source'",
      );
      expect(moved).toMatchObject({ subject_user_id: DESTINATION, roster_entry_id: null });

      setPartnerDbForTests(null);
      await database.query("UPDATE worship_accommodations SET roster_entry_id = $1 WHERE id = 'wac_source'", ["wre_destination"]);
      await useDatabase(database);

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo after the anchor changed" });
      const body = reversalPreview.body as { canReverse: boolean; reversalRevision: number; blockers: string[] };
      expect(body.canReverse).toBe(false);
      expect(body.blockers).toContain("accommodation_anchor_drift");
      await expect(reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: body.reversalRevision,
        reason: "undo after the anchor changed",
      }, "accommodation-drift-reverse-key")).rejects.toMatchObject({ code: "stale_reversal", status: 409 });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("stops a supervised assistant overseer appointment for manual review", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, supervising_overseer_appointment_id, started_at, appointed_by_user_id, appointment_reason)
          VALUES
            ('gra_admin_overseer', '${ADMIN}', 'overseer', NULL, CURRENT_TIMESTAMP, '${ADMIN}', 'Supervising overseer fixture'),
            ('gra_source_assistant', '${SOURCE}', 'assistant_overseer', 'gra_admin_overseer', CURRENT_TIMESTAMP, '${ADMIN}', 'Source assistant fixture');
        `,
      });
      await useDatabase(database);

      const previewed = await preview("supervised assistant appointment", "assistant-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.blockers).toContain("unsupported_supervised_role");
      expect(previewed.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceKind: "global_role", action: "manual_review", collisionPolicy: "manual_review_required" }),
      ]));
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "assistant-apply-key",
      )).rejects.toMatchObject({ status: 409 });

      setPartnerDbForTests(null);
      const appointment = await one<{ user_id: string; ended_at: string | null }>(
        database,
        "SELECT user_id, ended_at FROM partner_global_role_appointments WHERE id = 'gra_source_assistant'",
      );
      expect(appointment).toMatchObject({ user_id: SOURCE, ended_at: null });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 180_000);

  it("fails closed against a database older than the transfer schema", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database);
      await database.query("DELETE FROM partner_schema_migrations WHERE version >= $1", [1046]);
      const remaining = await one<{ version: number }>(database, "SELECT MAX(version) AS version FROM partner_schema_migrations");
      expect(Number(remaining.version)).toBe(1045);
      await useDatabase(database);
      await expect(preview("older schema", "old-schema-preview-key")).rejects.toMatchObject({ code: "transfer_schema_unavailable", status: 503 });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 120_000);

  it("counts the quorum subject the way the database does when it holds no password credential", async () => {
    // (b) The source administrator holds only a PIN, so it is not an
    // authenticating administrator and the acting administrator is the only
    // capable one left. The database would raise; preview refuses first.
    const blocked = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(blocked, {
        adminCredential: true,
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_source_admin', '${SOURCE}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Source administrator fixture');
          INSERT INTO partner_pin_credentials(user_id, pin_salt, pin_hash, algorithm, created_at, updated_at)
          VALUES ('${SOURCE}', ${CREDENTIAL_VALUES});
        `,
      });
      await useDatabase(blocked);
      const previewed = await preview("pin only source administrator", "pin-source-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.blockers).toContain("last_app_admin");
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "pin-source-apply-key",
      )).rejects.toMatchObject({ status: 409 });
    } finally {
      setPartnerDbForTests(null);
      await blocked.close();
    }

    // (a) The destination holds only a PIN, so the recreated child the reversal
    // would end is not an authenticating administrator either.
    const reversal = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(reversal, {
        adminCredential: true,
        destinationCredential: "pin",
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_source_admin', '${SOURCE}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Source administrator fixture');
          INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${SOURCE}', ${CREDENTIAL_VALUES});
        `,
      });
      await useDatabase(reversal);
      const previewed = await preview("move authority to a pin only destination", "pin-destination-preview-key");
      expect(previewed.canApply).toBe(true);
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "pin-destination-apply-key");

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the pin destination move" });
      const body = reversalPreview.body as { canReverse: boolean; reversalRevision: number; blockers: string[] };
      expect(body.canReverse).toBe(false);
      expect(body.blockers).toContain("last_app_admin");
      await expect(reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: body.reversalRevision,
        reason: "undo the pin destination move",
      }, "pin-destination-reverse-key")).rejects.toMatchObject({ status: 409 });
    } finally {
      setPartnerDbForTests(null);
      await reversal.close();
    }
  }, 180_000);

  it("transfers an administrator when a credentialed third administrator remains", async () => {
    // The production-shaped allowed case: the acting administrator is a
    // credentialed third app_admin and the destination holds none of its own.
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        adminCredential: true,
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_source_admin', '${SOURCE}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Source administrator fixture');
          INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${SOURCE}', ${CREDENTIAL_VALUES});
        `,
      });
      await useDatabase(database);
      const previewed = await preview("move administrator to duplicate", "third-admin-preview-key");
      expect(previewed.blockers).not.toContain("last_app_admin");
      expect(previewed.canApply).toBe(true);
      const applied = await applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "third-admin-apply-key",
      );
      expect(applied.body).toMatchObject({ state: "applied" });
      setPartnerDbForTests(null);

      const sourceRole = await one<{ user_id: string; ended_at: string | null }>(database, "SELECT user_id, ended_at FROM partner_global_role_appointments WHERE id = 'gra_source_admin'");
      expect(sourceRole.user_id).toBe(SOURCE);
      expect(sourceRole.ended_at).not.toBeNull();
      const destinationRoles = await rows<{ ended_at: string | null }>(
        database,
        "SELECT ended_at FROM partner_global_role_appointments WHERE user_id = $1 AND role = 'app_admin'",
        [DESTINATION],
      );
      expect(destinationRoles).toEqual([{ ended_at: null }]);
      const sourceProfile = await one<{ active: number; lifecycle_state: string }>(database, "SELECT active, lifecycle_state FROM partner_profiles WHERE id = $1", [SOURCE]);
      expect(sourceProfile).toMatchObject({ active: 0, lifecycle_state: "deactivated" });
    } finally {
      setPartnerDbForTests(null);
      await database.close();
    }
  }, 120_000);

  it("refuses the last authenticating administrator unless the destination already holds administrator authority", async () => {
    // Both variants below use a non-credentialed acting administrator. That is
    // the only reachable shape for the refusal: the acting administrator must
    // hold app_admin, so a credentialed one would itself satisfy the quorum.
    // Allowed: the source and the destination are the only two authenticating
    // administrators, so the destination already holds active authority. The
    // acting administrator is a third appointment with no password credential,
    // which the canonical quorum does not count, because an administrator
    // cannot be the destination of its own transfer: apply advances the
    // destination authority revision, which invalidates that actor's session
    // before the source tombstone.
    const allowed = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(allowed, {
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES
            ('gra_source_admin', '${SOURCE}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Source administrator fixture'),
            ('gra_destination_admin', '${DESTINATION}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Destination administrator fixture');
          INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${SOURCE}', ${CREDENTIAL_VALUES});
        `,
      });
      await useDatabase(allowed);
      const previewed = await preview("administrator already at destination", "destination-admin-preview-key");
      expect(previewed.blockers).not.toContain("last_app_admin");
      expect(previewed.canApply).toBe(true);
      const applied = await applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "destination-admin-apply-key",
      );
      expect(applied.body).toMatchObject({ state: "applied" });
      setPartnerDbForTests(null);

      const appointments = await rows<{ id: string; user_id: string; ended_at: string | null }>(
        allowed,
        "SELECT id, user_id, ended_at FROM partner_global_role_appointments WHERE role = 'app_admin' ORDER BY id",
      );
      expect(appointments).toEqual([
        expect.objectContaining({ id: "gra_destination_admin", user_id: DESTINATION, ended_at: null }),
        expect.objectContaining({ id: "gra_source_admin", user_id: SOURCE, ended_at: expect.anything() }),
        expect.objectContaining({ id: "gra_transfer_admin", user_id: ADMIN, ended_at: null }),
      ]);
      const destinationProfile = await one<{ active: number; lifecycle_state: string }>(
        allowed,
        "SELECT active, lifecycle_state FROM partner_profiles WHERE id = $1",
        [DESTINATION],
      );
      expect(destinationProfile).toMatchObject({ active: 1, lifecycle_state: "operational" });
    } finally {
      setPartnerDbForTests(null);
      await allowed.close();
    }

    // Refused: the source is the only authenticating administrator and the
    // destination holds no administrator authority.
    const blocked = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(blocked, {
        extra: `
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_source_admin', '${SOURCE}', 'app_admin', CURRENT_TIMESTAMP, '${ADMIN}', 'Source administrator fixture');
          INSERT INTO partner_password_credentials(${CREDENTIAL_COLUMNS}) VALUES ('${SOURCE}', ${CREDENTIAL_VALUES});
        `,
      });
      await useDatabase(blocked);
      const previewed = await preview("last administrator review", "last-admin-preview-key");
      expect(previewed.state).toBe("blocked");
      expect(previewed.blockers).toContain("last_app_admin");
      await expect(applyAccountTransfer(
        actor,
        { transferId: previewed.transferId, transferRevision: previewed.transferRevision },
        "last-admin-apply-key",
      )).rejects.toMatchObject({ status: 409 });
      const sourceRole = await one<{ ended_at: string | null }>(blocked, "SELECT ended_at FROM partner_global_role_appointments WHERE id = 'gra_source_admin'");
      expect(sourceRole.ended_at).toBeNull();
    } finally {
      setPartnerDbForTests(null);
      await blocked.close();
    }
  }, 180_000);

  it("revokes source sessions and pending tokens, keeps destination credentials, and tombstones the source last", async () => {
    const database = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(database, {
        sourceSession: true,
        extra: `
          INSERT INTO partner_email_auth_tokens(
            id, token_hash, user_id, purpose, email_lookup_hash, auth_generation, expires_at
          )
          SELECT 'eat_source_signin', decode(repeat('7a', 32), 'hex'), id, 'sign_in',
                 decode(repeat('9b', 32), 'hex'), auth_generation, CURRENT_TIMESTAMP + INTERVAL '1 hour'
            FROM partner_profiles WHERE id = '${SOURCE}';
        `,
      });
      const before = await one<{ digest: string }>(
        database,
        "SELECT encode(password_hash, 'hex') AS digest FROM partner_password_credentials WHERE user_id = $1",
        [DESTINATION],
      );
      await useDatabase(database);

      const previewed = await preview("source cleanup review", "cleanup-preview-key");
      expect(previewed.canApply).toBe(true);
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "cleanup-apply-key");
      setPartnerDbForTests(null);

      const sourceSession = await one<{ revoked_at: string | null }>(database, "SELECT revoked_at FROM partner_sessions WHERE id = $1", [SOURCE_SESSION]);
      expect(sourceSession.revoked_at).not.toBeNull();
      const token = await one<{ invalidated_at: string | null }>(database, "SELECT invalidated_at FROM partner_email_auth_tokens WHERE id = 'eat_source_signin'");
      expect(token.invalidated_at).not.toBeNull();

      const after = await one<{ digest: string }>(
        database,
        "SELECT encode(password_hash, 'hex') AS digest FROM partner_password_credentials WHERE user_id = $1",
        [DESTINATION],
      );
      expect(after.digest).toBe(before.digest);

      const sourceProfile = await one<{ active: number; lifecycle_state: string; transfer_in_progress: boolean; login_name_normalized: string | null }>(
        database,
        "SELECT active, lifecycle_state, transfer_in_progress, login_name_normalized FROM partner_profiles WHERE id = $1",
        [SOURCE],
      );
      expect(sourceProfile).toMatchObject({ active: 0, lifecycle_state: "deactivated", transfer_in_progress: true });
      // Tombstoned uniqueness is retained on the deactivated source row.
      expect(sourceProfile.login_name_normalized).toBe("source member");

      const tombstones = await rows<{ resource_id: string }>(database, "SELECT resource_id FROM partner_deletion_tombstones WHERE resource_type = 'member'");
      expect(tombstones).toEqual([{ resource_id: SOURCE }]);

      const redirect = await one<{ source_user_id: string; destination_user_id: string; event_type: string }>(
        database,
        "SELECT source_user_id, destination_user_id, event_type FROM partner_account_transfer_redirects WHERE transfer_id = $1",
        [previewed.transferId],
      );
      expect(redirect).toMatchObject({ source_user_id: SOURCE, destination_user_id: DESTINATION, event_type: "created" });

      // The redirect is informational only: no authentication module reads it.
      const authModules = (await readdir(new URL(".", import.meta.url)))
        .filter((name) => name.endsWith(".ts") && !name.includes(".test."))
        .filter((name) => /auth|session|login|recover|passkey|pin|password|sign/i.test(name));
      expect(authModules.length).toBeGreaterThan(5);
      for (const name of authModules) {
        const text = await readFile(new URL(`./${name}`, import.meta.url), "utf8");
        expect(text).not.toContain("partner_account_transfer_redirects");
      }
    } finally {
      await database.close();
    }
  }, 120_000);

  it("reverses a verified transfer from the journal and refuses a reversal after a moved row changed", async () => {
    const reversible = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(reversible, {
        extra: `
          INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id, started_at)
          VALUES ('mg_source_rooms', '${SOURCE}', 'rooms', '${ADMIN}', CURRENT_TIMESTAMP);
          INSERT INTO partner_global_role_appointments(id, user_id, role, started_at, appointed_by_user_id, appointment_reason)
          VALUES ('gra_source_overseer', '${SOURCE}', 'overseer', CURRENT_TIMESTAMP, '${ADMIN}', 'Source overseer fixture');
        `,
      });
      await useDatabase(reversible);
      const previewed = await preview("reversal review", "reversal-preview-key");
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "reversal-apply-key");

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo the transfer" });
      expect(reversalPreview.body).toMatchObject({ canReverse: true });
      const reversalBody = reversalPreview.body as { reversalRevision: number };
      const reversed = await reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: reversalBody.reversalRevision,
        reason: "undo the transfer",
      }, "reversal-reverse-key");
      expect(reversed.body).toMatchObject({ state: "reversed" });
      setPartnerDbForTests(null);

      const grant = await one<{ user_id: string; ended_at: string | null }>(reversible, "SELECT user_id, ended_at FROM partner_module_grants WHERE id = 'mg_source_rooms'");
      expect(grant).toMatchObject({ user_id: SOURCE, ended_at: null });
      // An ended global appointment is immutable, so reversal restores the
      // source with one fresh active appointment and keeps the ended history.
      const historicalRole = await one<{ user_id: string; ended_at: string | null }>(reversible, "SELECT user_id, ended_at FROM partner_global_role_appointments WHERE id = 'gra_source_overseer'");
      expect(historicalRole.user_id).toBe(SOURCE);
      expect(historicalRole.ended_at).not.toBeNull();
      const sourceRoles = await rows<{ id: string; ended_at: string | null }>(
        reversible,
        "SELECT id, ended_at FROM partner_global_role_appointments WHERE user_id = $1 AND role = 'overseer' AND ended_at IS NULL",
        [SOURCE],
      );
      expect(sourceRoles).toHaveLength(1);
      expect(sourceRoles[0].id).not.toBe("gra_source_overseer");
      const destinationRoles = await rows<{ ended_at: string | null }>(
        reversible,
        "SELECT ended_at FROM partner_global_role_appointments WHERE user_id = $1 AND role = 'overseer'",
        [DESTINATION],
      );
      expect(destinationRoles).toHaveLength(1);
      expect(destinationRoles[0].ended_at).not.toBeNull();
      const sourceProfile = await one<{ active: number; lifecycle_state: string; transfer_in_progress: boolean }>(
        reversible,
        "SELECT active, lifecycle_state, transfer_in_progress FROM partner_profiles WHERE id = $1",
        [SOURCE],
      );
      expect(sourceProfile).toMatchObject({ active: 1, lifecycle_state: "operational", transfer_in_progress: false });
      const transfer = await one<{ state: string }>(reversible, "SELECT state FROM partner_account_transfers WHERE id = $1", [previewed.transferId]);
      expect(transfer.state).toBe("reversed");
    } finally {
      setPartnerDbForTests(null);
      await reversible.close();
    }

    const drifted = await freshDatabase();
    process.env.LV_ZION_ACCOUNT_TRANSFER_ENABLED = "true";
    try {
      await seed(drifted, {
        extra: `
          INSERT INTO partner_module_grants(id, user_id, module, granted_by_user_id, started_at)
          VALUES ('mg_source_rooms', '${SOURCE}', 'rooms', '${ADMIN}', CURRENT_TIMESTAMP);
        `,
      });
      await useDatabase(drifted);
      const previewed = await preview("drift reversal review", "drift-preview-key");
      await applyAccountTransfer(actor, { transferId: previewed.transferId, transferRevision: previewed.transferRevision }, "drift-apply-key");
      setPartnerDbForTests(null);
      await drifted.query("UPDATE partner_module_grants SET user_id = $1 WHERE id = 'mg_source_rooms'", [ADMIN]);
      await useDatabase(drifted);

      const reversalPreview = await previewAccountTransferReversal(actor, { transferId: previewed.transferId, reason: "undo after drift" });
      const body = reversalPreview.body as { canReverse: boolean; reversalRevision: number; blockers: string[] };
      expect(body.canReverse).toBe(false);
      expect(body.blockers.length).toBeGreaterThan(0);
      await expect(reverseAccountTransfer(actor, {
        transferId: previewed.transferId,
        transferRevision: previewed.transferRevision,
        reversalRevision: body.reversalRevision,
        reason: "undo after drift",
      }, "drift-reverse-key")).rejects.toMatchObject({ code: "stale_reversal", status: 409 });
    } finally {
      setPartnerDbForTests(null);
      await drifted.close();
    }
  }, 180_000);
});
