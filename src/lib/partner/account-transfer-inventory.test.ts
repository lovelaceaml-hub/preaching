import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { loadPartnerMigrations } from "../../../scripts/partner-migration-manifest.mjs";
import { applyPartnerMigrationsToPGlite } from "../../../scripts/check-partner-migrations.mjs";
import {
  ACCOUNT_TRANSFER_INVENTORY_DIGEST,
  ACCOUNT_TRANSFER_REVERSIBLE_TARGETS,
  ACCOUNT_TRANSFER_EXPECTED_POLICY_FIXTURE,
  ACCOUNT_TRANSFER_REQUIRED_POLICY_ANCHORS,
  ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAMES,
  ACCOUNT_TRANSFER_REVIEWED_MANIFEST_DIGEST,
  accountTransferInventoryDigest,
  buildAccountTransferInventory,
  expectedAccountTransferPolicy,
  expectedAccountTransferAction,
  loadAccountTransferInventory,
  serializeAccountTransferInventory,
  type TransferInventoryItem,
} from "./account-transfer-inventory";

const projectRoot = process.cwd();
const migrationPath = join(projectRoot, "migrations", "partner", "045_account_transfers.sql");
const researchPath = join(projectRoot, "docs", "LV-ZION-RESEARCH-REVIEW-2026-08-30.md");

async function migratedDatabase(): Promise<PGlite> {
  const db = new PGlite();
  const legacyPath = join(projectRoot, "migrations", "legacy");
  for (const filename of (await readdir(legacyPath)).filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()) {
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
  await applyPartnerMigrationsToPGlite(db, await loadPartnerMigrations());
  return db;
}

async function expectRejected(
  db: PGlite,
  sql: string,
  expected: { code?: string; message?: RegExp } = {},
): Promise<void> {
  const result = await db.exec(`BEGIN;\n${sql}\nCOMMIT;`).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(result).toBeDefined();
  const error = result as { code?: string; message?: string };
  if (expected.code) expect(error.code).toBe(expected.code);
  if (expected.message) expect(error.message ?? String(result)).toMatch(expected.message);
  await db.exec("ROLLBACK;");
}

function assertPolicy(item: TransferInventoryItem): void {
  expect(item.key).toMatch(/\S/);
  expect(item.migration).toMatch(/^\d{3}_[a-z0-9_]+\.sql$/);
  expect(item.table).toMatch(/\S/);
  expect(item.columns.length).toBeGreaterThan(0);
  expect(item.policyClass).toMatch(/^(subject_current|subject_phone|subject_role|subject_grant|subject_denial|actor_history|terminal_history|secret_open|secret_terminal|pending_workflow|revision)$/);
  expect(item.action).toMatch(/^(move|merge|preserve|preserve_history|revoke|reissue|cancel|end|manual_review|tombstone)$/);
  for (const field of ["collisionRule", "historyRule", "lockRule", "freezeRule", "reversalRule"] as const) {
    expect(item[field]).toMatch(/\S/);
  }
}

describe("account transfer inventory", () => {
  it("classifies each direct FK and denormalized identity carrier exactly once", async () => {
    const inventory = await loadAccountTransferInventory();
    const keys = inventory.map((item) => item.key);
    expect(inventory.length).toBeGreaterThan(150);
    expect(new Set(keys).size).toBe(keys.length);
    inventory.forEach(assertPolicy);
    const actualPolicies = new Map(inventory.map((item) => [item.key, item]));
    const reversibleTargets = new Set(ACCOUNT_TRANSFER_REVERSIBLE_TARGETS.map(([table, column]) => `${table}:${column}`));
    for (const item of inventory.filter((candidate) => ["move", "merge", "end"].includes(candidate.action))) {
      expect(reversibleTargets.has(`${item.table}:${item.columns.join(",")}`)).toBe(true);
    }
    const resolvedReversibleTargets = new Set(
      inventory
        .filter((item) => ["move", "merge", "end"].includes(item.action))
        .map((item) => `${item.table}:${item.columns.join(",")}`),
    );
    expect(resolvedReversibleTargets).toEqual(reversibleTargets);
    expect(new Set(ACCOUNT_TRANSFER_EXPECTED_POLICY_FIXTURE.map((fixture) => fixture.key)).size)
      .toBe(ACCOUNT_TRANSFER_EXPECTED_POLICY_FIXTURE.length);
    for (const fixture of ACCOUNT_TRANSFER_EXPECTED_POLICY_FIXTURE) {
      expect(actualPolicies.get(fixture.key)).toMatchObject(fixture);
    }
    for (const required of ACCOUNT_TRANSFER_REQUIRED_POLICY_ANCHORS) {
      expect(keys).toContain(required);
    }
    expect(accountTransferInventoryDigest(inventory)).toBe(ACCOUNT_TRANSFER_INVENTORY_DIGEST);
    expect(accountTransferInventoryDigest(inventory)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("keeps the machine inventory tied to the durable transfer matrix", async () => {
    const [inventory, research] = await Promise.all([
      loadAccountTransferInventory(),
      readFile(researchPath, "utf8"),
    ]);
    expect(research).toContain("## Complete duplicate-account transfer classification");
    for (const marker of [
      "leader appointments",
      "module denials",
      "current availability",
      "reminders",
      "notifications",
      "feeds",
      "song visibility",
      "presiders",
      "open requests",
      "suspensions",
      "Suggestion candidate array",
      "Invitation recipient contact hashes",
      "Polymorphic resource IDs",
      "Song history free text",
    ]) {
      expect(research.toLowerCase()).toContain(marker.toLowerCase());
    }
    expect(inventory.some((item) => item.carrierKind === "direct_fk" && item.migration === "045_account_transfers.sql")).toBe(true);
    expect(inventory.some((item) => item.carrierKind === "revision" && item.migration === "045_account_transfers.sql")).toBe(true);
    expect(inventory.find((item) => item.table === "rooms_calendar_exports")?.action).toBe("preserve_history");
    expect(inventory.find((item) => item.table === "rooms_restoration_holds" && item.columns.includes("displaced_user_id"))?.action).toBe("manual_review");
    expect(inventory.find((item) => item.table === "rooms_restoration_holds" && item.columns.includes("claimed_reservation_id"))?.action).toBe("preserve_history");
    expect(inventory.find((item) => item.key === "000:partner-profiles-tombstone")?.action).toBe("tombstone");
    expect(inventory.find((item) => item.key === "000:pending-invitations")?.action).toBe("cancel");
    expect(inventory.find((item) => item.key === "044:pending-lifecycle-reviews")?.action).toBe("manual_review");
    expect(inventory.find((item) => item.key === "044:terminal-lifecycle-reviews")?.action).toBe("preserve_history");
    expect(inventory.find((item) => item.table === "partner_invitations" && item.columns.some((column) => /(?:recipient|intended).*hash/i.test(column)))?.action).toBe("manual_review");
    for (const column of ["inviter_user_id", "accepted_by_user_id", "revoked_by_user_id"]) {
      const item = inventory.find((candidate) => candidate.table === "partner_invitations" && candidate.columns.includes(column));
      expect(item?.action).toBe("preserve_history");
      expect(item?.policyClass).toBe("actor_history");
    }
    expect(inventory.find((item) => item.table === "partner_phone_identities" && item.columns.includes("user_id"))?.action).toBe("merge");
    expect(inventory.find((item) => item.table === "partner_phone_verification_attempts" && item.columns.includes("user_id"))?.action).toBe("revoke");
    expect(expectedAccountTransferPolicy({ table: "partner_profiles", columns: ["display_name"], carrierKind: "free_text" })).toMatchObject({
      policyClass: "subject_current",
      action: "move",
    });
    expect(expectedAccountTransferPolicy({ table: "partner_profiles", columns: ["login_name_normalized"], carrierKind: "free_text" })).toMatchObject({
      policyClass: "subject_current",
      action: "move",
    });
    expect(inventory.find((item) => /(?:leader|scoped|global).*appointment/i.test(item.table) && item.columns.includes("user_id"))?.action).toBe("end");
    expect(inventory.find((item) => item.table === "partner_module_grants" && item.columns.includes("user_id"))?.action).toBe("merge");
    expect(inventory.find((item) => item.table === "partner_module_denials" && item.columns.includes("user_id"))?.action).toBe("manual_review");
    expect(inventory.find((item) => item.table === "partner_module_denials" && item.columns.includes("denied_by_user_id"))?.action).toBe("preserve_history");
    expect(inventory.find((item) => item.table === "partner_email_auth_tokens" && item.columns.includes("user_id"))?.action).toBe("revoke");
    expect(expectedAccountTransferPolicy({ table: "partner_email_auth_tokens", columns: ["token_hash"], carrierKind: "secret_adjacent" })).toMatchObject({
      policyClass: "secret_open",
      action: "revoke",
    });
    expect(expectedAccountTransferPolicy({ table: "partner_email_auth_tokens", columns: ["token_hash", "consumed_at"], carrierKind: "secret_adjacent" })).toMatchObject({
      policyClass: "secret_terminal",
      action: "preserve_history",
    });
    for (const table of ["partner_password_credentials", "partner_sessions", "partner_webauthn_credentials", "partner_pin_credentials", "partner_push_subscriptions"]) {
      expect(expectedAccountTransferPolicy({ table, columns: ["user_id"], carrierKind: "direct_fk" }).action).toBe("revoke");
    }
    expect(expectedAccountTransferPolicy({ table: "partner_calendar_feeds", columns: ["user_id"], carrierKind: "direct_fk" })).toMatchObject({
      policyClass: "pending_workflow",
      action: "manual_review",
    });
    expect(expectedAccountTransferPolicy({ table: "worship_calendar_feeds", columns: ["user_id"], carrierKind: "direct_fk" })).toMatchObject({
      policyClass: "pending_workflow",
      action: "manual_review",
    });
    expect(expectedAccountTransferPolicy({ table: "partner_leader_appointments", columns: ["appointed_by_user_id"], carrierKind: "direct_fk" })).toMatchObject({
      policyClass: "actor_history",
      action: "preserve_history",
    });
    expect(expectedAccountTransferPolicy({ table: "partner_module_grants", columns: ["granted_by_user_id"], carrierKind: "direct_fk" })).toMatchObject({
      policyClass: "actor_history",
      action: "preserve_history",
    });
    expect(expectedAccountTransferPolicy({ table: "partner_internal.lifecycle_event_effects", columns: ["user_id"], carrierKind: "direct_fk" })).toMatchObject({
      policyClass: "terminal_history",
      action: "preserve_history",
    });
    for (const item of inventory.filter((candidate) => !ACCOUNT_TRANSFER_REQUIRED_POLICY_ANCHORS.includes(candidate.key))) {
      const policy = expectedAccountTransferPolicy(item);
      expect(item.action).toBe(policy.action);
      expect(item.policyClass).toBe(policy.policyClass);
      expect(item.action).toBe(expectedAccountTransferAction(item));
    }
  });

  it("never lets a support session or its audit be moved to another account", async () => {
    const inventory = await loadAccountTransferInventory();
    const supportItems = inventory.filter(
      (item) => item.migration === "047_admin_support_sessions.sql",
    );
    expect(supportItems.length).toBeGreaterThan(0);
    for (const item of supportItems) {
      // A support credential is revoked, and a support audit row is history.
      // Neither may ever be re-pointed at a different member.
      expect(["revoke", "preserve_history"], item.key).toContain(item.action);
    }
    expect(supportItems.map((item) => item.key)).toContain(
      "047_admin_support_sessions.sql:fk:partner_support_session_activity:subject_user_id->partner_profiles(id)",
    );
    expect(supportItems.map((item) => item.key)).toContain(
      "047_admin_support_sessions.sql:carrier:partner_support_sessions:token_hash",
    );
  });

  it("pins the pure reviewed carrier inventory independently of the migration manifest", async () => {
    const sources = await Promise.all(ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAMES.map(async (filename) => ({
      filename,
      sql: await readFile(join(projectRoot, "migrations", "partner", filename), "utf8"),
    })));
    const inventory = buildAccountTransferInventory(sources, {
      reviewedMigrationFilenames: new Set(ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAMES),
    });
    expect(inventory).toHaveLength(980);
    expect(accountTransferInventoryDigest(inventory)).toBe(ACCOUNT_TRANSFER_INVENTORY_DIGEST);
  });

  it("hashes every canonical carrier and policy field, not only stable keys", async () => {
    const inventory = await loadAccountTransferInventory();
    const changed = inventory.map((item, index) => index === 0
      ? { ...item, collisionRule: `${item.collisionRule} changed` }
      : item);
    expect(serializeAccountTransferInventory(changed)).not.toBe(serializeAccountTransferInventory(inventory));
    expect(accountTransferInventoryDigest(changed)).not.toBe(accountTransferInventoryDigest(inventory));
  });

  it("enforces phase, revision, item, redirect, journal, snapshot, and ACL boundaries in PGlite", async () => {
    const db = await migratedDatabase();
    const digest = "decode(repeat('11', 32), 'hex')";
    try {
      await db.exec(`
        INSERT INTO partner_profiles(id, display_name, created_at, updated_at, transfer_in_progress)
        VALUES
          ('transfer_source', 'Transfer Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, TRUE),
          ('transfer_destination', 'Transfer Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('transfer_actor', 'Transfer Actor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('target_source', 'Target Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, TRUE),
          ('target_destination', 'Target Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('target_actor', 'Target Actor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('missing_source', 'Missing Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, TRUE),
          ('missing_destination', 'Missing Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('missing_actor', 'Missing Actor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('manual_source', 'Manual Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, TRUE),
          ('manual_destination', 'Manual Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('manual_actor', 'Manual Actor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('drift_source', 'Drift Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('drift_destination', 'Drift Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('drift_actor', 'Drift Actor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('redirect_source', 'Redirect Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, TRUE),
          ('redirect_destination', 'Redirect Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('redirect_actor', 'Redirect Actor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE);
        INSERT INTO partner_account_transfers(
          id, source_user_id, destination_user_id, actor_user_id, reason,
          request_fingerprint_hash, preview_revision, preview_digest,
          source_account_revision, destination_account_revision
        ) VALUES (
          'transfer_one', 'transfer_source', 'transfer_destination', 'transfer_actor', 'Duplicate account merge',
          ${digest}, 1, ${digest}, 1, 1
        );
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision,
          collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy, before_digest
        ) VALUES (
          'transfer_one', 1, 'profile.member_title', 'profile', 'transfer_source', 'partner_profiles',
          'transfer_source', 'member_title', 'move', 1,
          'Destination wins exact collision', 'Source history remains immutable',
          'Lock source and destination profiles', 'Reject source writes while frozen',
          'Restore only matching journal state', ${digest}
        );
        INSERT INTO partner_internal.account_transfer_before_values(
          transfer_id, item_key, value_version, table_name, row_id, column_name, action,
          preview_revision, value_kind, text_value, value_digest
        ) VALUES (
          'transfer_one', 'profile.member_title', 1, 'partner_profiles', 'transfer_source',
          'member_title', 'move', 1, 'text', 'Transfer Source', ${digest}
        );
        COMMIT;
      `);

      await db.exec(`
        INSERT INTO partner_account_transfers(
          id, source_user_id, destination_user_id, actor_user_id, reason,
          request_fingerprint_hash, preview_revision, preview_digest,
          source_account_revision, destination_account_revision
        ) VALUES
          ('transfer_stale', 'transfer_source', 'transfer_destination', 'transfer_actor', 'Fresh preview while prior preview is stale', ${digest}, 1, ${digest}, 1, 1),
          ('transfer_target', 'target_source', 'target_destination', 'target_actor', 'Target binding proof', ${digest}, 1, ${digest}, 1, 1),
          ('transfer_missing', 'missing_source', 'missing_destination', 'missing_actor', 'Missing snapshot proof', ${digest}, 1, ${digest}, 1, 1),
          ('transfer_manual', 'manual_source', 'manual_destination', 'manual_actor', 'Manual review proof', ${digest}, 1, ${digest}, 1, 1),
          ('transfer_drift', 'drift_source', 'drift_destination', 'drift_actor', 'Revision drift proof', ${digest}, 1, ${digest}, 1, 1),
          ('transfer_redirect_missing', 'redirect_source', 'redirect_destination', 'redirect_actor', 'Redirect omission proof', ${digest}, 1, ${digest}, 1, 1);
      `);
      const stalePreviewCount = await db.query<{ count: string }>(`
        SELECT count(*)::TEXT AS count
          FROM partner_account_transfers
         WHERE source_user_id = 'transfer_source' AND state = 'previewed'
      `);
      expect(stalePreviewCount.rows).toEqual([{ count: "2" }]);
      await db.exec(`
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_drift', 'drift_source',
          'drift_destination', 'drift_actor', 'preview', 1, 1
        );
        INSERT INTO partner_internal.profile_update_effects(
          transaction_id, user_id, effect_sequence, old_active, new_active,
          old_lifecycle_state, new_lifecycle_state, old_lifecycle_version,
          new_lifecycle_version, old_lifecycle_changed_at, new_lifecycle_changed_at,
          old_account_revision, new_account_revision, old_auth_generation,
          new_auth_generation, reason_code
        )
        SELECT partner_internal.transaction_id(), id, 1, active, active,
          lifecycle_state, lifecycle_state, lifecycle_version, lifecycle_version,
          lifecycle_changed_at, lifecycle_changed_at, account_revision,
          account_revision + 1, auth_generation, auth_generation, 'security_response'
          FROM partner_profiles
         WHERE id = 'drift_source';
        UPDATE partner_profiles SET account_revision = account_revision + 1 WHERE id = 'drift_source';
        COMMIT;
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_drift', 'drift_source',
          'drift_destination', 'drift_actor', 'apply', 1, 1
        );
      `, { code: "P0001", message: /revisions are stale/i });
      await db.exec(`
        INSERT INTO partner_account_transfers(
          id, source_user_id, destination_user_id, actor_user_id, reason,
          request_fingerprint_hash, preview_revision, preview_digest,
          source_account_revision, destination_account_revision
        ) VALUES (
          'transfer_drift_fresh', 'drift_source', 'drift_destination', 'drift_actor',
          'Fresh revision preview', ${digest}, 2, ${digest}, 2, 1
        );
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_drift_fresh', 'drift_source',
          'drift_destination', 'drift_actor', 'preview', 2, 1
        );
        COMMIT;
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_target', 'target_source',
          'target_destination', 'target_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy,
          before_digest
        ) VALUES (
          'transfer_target', 1, 'profile.updated_at', 'profile', 'target_source', 'partner_profiles',
          'target_source', 'updated_at', 'move', 1, 'Destination wins exact collision',
          'Source history remains immutable', 'Lock both profile rows', 'Reject source writes while frozen',
          'Restore only matching journal state', ${digest}
        );
      `, { code: "P0001", message: /not an allowlisted reversible pair/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_target', 'target_source',
          'target_destination', 'target_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy,
          before_digest
        ) VALUES (
          'transfer_target', 1, 'profile.member_title', 'profile', 'target_source', 'partner_profiles',
          'target_source', 'member_title', 'move', 1, 'Destination wins exact collision',
          'Source history remains immutable', 'Lock both profile rows', 'Reject source writes while frozen',
          'Restore only matching journal state', ${digest}
        );
        INSERT INTO partner_internal.account_transfer_before_values(
          transfer_id, item_key, value_version, table_name, row_id, column_name, action,
          preview_revision, value_kind, text_value, value_digest
        ) VALUES (
          'transfer_target', 'profile.member_title', 1, 'partner_profiles', 'target_source',
          'display_name', 'move', 1, 'text', 'wrong target', ${digest}
        );
      `, { code: "P0001", message: /not bound to a reversible preview item/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_target', 'target_source',
          'target_destination', 'target_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy,
          before_digest
        ) VALUES (
          'transfer_target', 1, 'profile.member_title', 'profile', 'target_source', 'partner_profiles',
          'target_source', 'member_title', 'move', 1, 'Destination wins exact collision',
          'Source history remains immutable', 'Lock both profile rows', 'Reject source writes while frozen',
          'Restore only matching journal state', ${digest}
        );
        INSERT INTO partner_internal.account_transfer_before_values(
          transfer_id, item_key, value_version, table_name, row_id, column_name, action,
          preview_revision, value_kind, text_value, value_digest
        ) VALUES (
          'transfer_target', 'profile.member_title', 1, 'partner_profiles', 'target_source',
          'member_title', 'move', 1, 'text', 'Forged value', decode(repeat('22', 32), 'hex')
        );
      `, { code: "P0001", message: /digest/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_target', 'target_source',
          'target_destination', 'target_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy,
          before_digest
        ) VALUES (
          'transfer_target', 1, 'profile.member_title', 'profile', 'target_source', 'partner_profiles',
          'target_source', 'member_title', 'move', 1, 'Destination wins exact collision',
          'Source history remains immutable', 'Lock both profile rows', 'Reject source writes while frozen',
          'Restore only matching journal state', ${digest}
        );
        INSERT INTO partner_internal.account_transfer_before_values(
          transfer_id, item_key, value_version, table_name, row_id, column_name, action,
          preview_revision, value_kind, text_value, value_digest
        ) VALUES
          ('transfer_target', 'profile.member_title', 1, 'partner_profiles', 'target_source',
           'member_title', 'move', 1, 'text', 'First value', ${digest}),
          ('transfer_target', 'profile.member_title', 2, 'partner_profiles', 'target_source',
           'member_title', 'move', 1, 'text', 'Second value', ${digest});
      `, { code: "23505", message: /duplicate key/i });
      await db.exec(`
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_missing', 'missing_source',
          'missing_destination', 'missing_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy,
          before_digest
        ) VALUES (
          'transfer_missing', 1, 'profile.member_title', 'profile', 'missing_source', 'partner_profiles',
          'missing_source', 'member_title', 'move', 1, 'Destination wins exact collision',
          'Source history remains immutable', 'Lock both profile rows', 'Reject source writes while frozen',
          'Restore only matching journal state', ${digest}
        );
        COMMIT;
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_missing', 'missing_source',
          'missing_destination', 'missing_actor', 'apply', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'transfer_missing';
        INSERT INTO partner_internal.account_transfer_journal(
          transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision,
          phase, action, before_digest
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_missing', 1, 'profile.member_title',
          'partner_profiles', 'missing_source', 'member_title', 1, 'apply', 'move', ${digest}
        );
        UPDATE partner_account_transfers
           SET state = 'applied', post_digest = ${digest}, applied_at = CURRENT_TIMESTAMP,
               applied_source_account_revision = 1, applied_destination_account_revision = 1,
               applied_source_lifecycle_version = 1, applied_destination_lifecycle_version = 1,
               applied_source_auth_generation = 1, applied_destination_auth_generation = 1
         WHERE id = 'transfer_missing';
      `, { code: "P0001", message: /before-values are incomplete/i });
      await db.exec(`
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_redirect_missing', 'redirect_source',
          'redirect_destination', 'redirect_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy,
          before_digest
        ) VALUES (
          'transfer_redirect_missing', 1, 'profile.member_title', 'profile', 'redirect_source', 'partner_profiles',
          'redirect_source', 'member_title', 'move', 1, 'Destination wins exact collision',
          'Source history remains immutable', 'Lock both profile rows', 'Reject source writes while frozen',
          'Restore only matching journal state', ${digest}
        );
        INSERT INTO partner_internal.account_transfer_before_values(
          transfer_id, item_key, value_version, table_name, row_id, column_name, action,
          preview_revision, value_kind, text_value, value_digest
        ) VALUES (
          'transfer_redirect_missing', 'profile.member_title', 1, 'partner_profiles', 'redirect_source',
          'member_title', 'move', 1, 'text', 'Redirect Source', ${digest}
        );
        COMMIT;
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_redirect_missing', 'redirect_source',
          'redirect_destination', 'redirect_actor', 'apply', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'transfer_redirect_missing';
        INSERT INTO partner_internal.account_transfer_journal(
          transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision,
          phase, action, before_digest
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_redirect_missing', 1, 'profile.member_title',
          'partner_profiles', 'redirect_source', 'member_title', 1, 'apply', 'move', ${digest}
        );
        UPDATE partner_account_transfers
           SET state = 'applied', post_digest = ${digest}, applied_at = CURRENT_TIMESTAMP,
               applied_source_account_revision = 1, applied_destination_account_revision = 1,
               applied_source_lifecycle_version = 1, applied_destination_lifecycle_version = 1,
               applied_source_auth_generation = 1, applied_destination_auth_generation = 1
         WHERE id = 'transfer_redirect_missing';
      `, { code: "P0001", message: /redirect history is incomplete/i });

      await db.exec(`
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_manual', 'manual_source',
          'manual_destination', 'manual_actor', 'preview', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision, collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy
        ) VALUES (
          'transfer_manual', 1, 'manual.review', 'workflow', 'manual_source', 'partner_profiles',
          'manual_source', 'display_name', 'manual_review', 1, 'Manual collision decision',
          'Preserve source history', 'Lock source and destination', 'Freeze source writes', 'Fresh preview after review'
        );
        COMMIT;
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_manual', 'manual_source',
          'manual_destination', 'manual_actor', 'apply', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'transfer_manual';
        INSERT INTO partner_internal.account_transfer_journal(
          transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision,
          phase, action
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_manual', 1, 'manual.review',
          'partner_profiles', 'manual_source', 'display_name', 1, 'apply', 'manual_review'
        );
        UPDATE partner_account_transfers
           SET state = 'applied', post_digest = ${digest}, applied_at = CURRENT_TIMESTAMP,
               applied_source_account_revision = 1, applied_destination_account_revision = 1,
               applied_source_lifecycle_version = 1, applied_destination_lifecycle_version = 1,
               applied_source_auth_generation = 1, applied_destination_auth_generation = 1
         WHERE id = 'transfer_manual';
      `, { code: "P0001", message: /manual-review item/i });
      await db.exec(`
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_manual', 'manual_source',
          'manual_destination', 'manual_actor', 'apply', 1, 1
        );
        ROLLBACK;
      `);

      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'preview', 1, 1
        );
      `, { code: "23505", message: /duplicate key/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'preview', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'transfer_one';
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 1, 1
        );
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'apply', 2, 1
        );
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'bogus', 1, 1
        );
      `);
      await expectRejected(db, `UPDATE partner_account_transfers SET state = 'reversed' WHERE id = 'transfer_one';`, {
        code: "P0001",
        message: /state requires its transaction context/i,
      });
      await expectRejected(db, `UPDATE partner_account_transfers SET reason = 'Changed preview' WHERE id = 'transfer_one';`);
      await expectRejected(db, `UPDATE partner_account_transfer_items SET action = 'merge' WHERE transfer_id = 'transfer_one' AND item_key = 'profile.member_title';`);
      await expectRejected(db, `UPDATE partner_account_transfers SET source_account_revision = 2 WHERE id = 'transfer_one';`, {
        code: "P0001",
        message: /identity and preview are immutable/i,
      });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'apply', 1, 1
        );
        INSERT INTO partner_account_transfer_items(
          transfer_id, ordinal, item_key, resource_kind, resource_id, table_name, row_id, column_name,
          action, preview_revision,
          collision_policy, history_policy, lock_policy, freeze_policy, reversal_policy
        ) VALUES (
          'transfer_one', 2, 'profile.updated_at', 'profile', 'transfer_source', 'partner_profiles',
          'transfer_source', 'updated_at', 'preserve_history', 1,
          'Keep source value', 'Retain immutable history', 'Lock source and destination',
          'Reject source writes', 'No history rewrite'
        );
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_before_values(
          transfer_id, item_key, value_version, table_name, row_id, column_name, action,
          preview_revision, value_kind, text_value, value_digest
        ) VALUES (
          'transfer_one', 'profile.member_title', 2, 'partner_sessions', 'transfer_source',
          'token_hash', 'move', 1, 'text', 'not a secret', ${digest}
        );
      `);

      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'apply', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'transfer_one';
        INSERT INTO partner_internal.account_transfer_journal(
          transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision,
          phase, action, before_digest
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 1, 'profile.member_title',
          'partner_profiles', 'transfer_source', 'member_title', 1, 'apply', 'preserve', ${digest}
        );
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'apply', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'transfer_one';
        INSERT INTO partner_account_transfer_redirects(
          id, transfer_id, event_sequence, event_type, source_user_id, destination_user_id,
          source_account_revision, destination_account_revision, event_digest
        ) VALUES (
          'redirect_bad', 'transfer_one', 1, 'created', 'transfer_destination',
          'transfer_source', 1, 1, ${digest}
        );
      `);

      await db.exec(`
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'apply', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'transfer_one';
        INSERT INTO partner_internal.profile_update_effects(
          transaction_id, user_id, effect_sequence, old_active, new_active,
          old_lifecycle_state, new_lifecycle_state, old_lifecycle_version,
          new_lifecycle_version, old_lifecycle_changed_at, new_lifecycle_changed_at,
          old_account_revision, new_account_revision, old_auth_generation,
          new_auth_generation, reason_code
        )
        SELECT partner_internal.transaction_id(), id, 1, active, active,
          lifecycle_state, lifecycle_state, lifecycle_version,
          CASE WHEN id = 'transfer_source' THEN lifecycle_version + 1 ELSE lifecycle_version END,
          lifecycle_changed_at,
          CASE WHEN id = 'transfer_source' THEN CURRENT_TIMESTAMP ELSE lifecycle_changed_at END,
          account_revision, account_revision + 1, auth_generation,
          CASE WHEN id = 'transfer_source' THEN auth_generation + 1 ELSE auth_generation END,
          'security_response'
          FROM partner_profiles
         WHERE id IN ('transfer_source', 'transfer_destination');
        UPDATE partner_profiles
           SET lifecycle_version = CASE
                 WHEN id = 'transfer_source' THEN lifecycle_version + 1
                 ELSE lifecycle_version
               END,
               lifecycle_changed_at = CASE
                 WHEN id = 'transfer_source' THEN CURRENT_TIMESTAMP
                 ELSE lifecycle_changed_at
               END,
               account_revision = account_revision + 1,
               auth_generation = CASE
                 WHEN id = 'transfer_source' THEN auth_generation + 1
                 ELSE auth_generation
               END
         WHERE id IN ('transfer_source', 'transfer_destination');
        INSERT INTO partner_internal.account_transfer_journal(
          transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision,
          phase, action, before_digest
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 1, 'profile.member_title',
          'partner_profiles', 'transfer_source', 'member_title', 1, 'apply', 'move', ${digest}
        );
        INSERT INTO partner_account_transfer_redirects(
          id, transfer_id, event_sequence, event_type, source_user_id, destination_user_id,
          source_account_revision, destination_account_revision, event_digest
        ) VALUES (
          'redirect_one', 'transfer_one', 1, 'created', 'transfer_source',
          'transfer_destination', 1, 1, ${digest}
        );
        UPDATE partner_account_transfers
           SET state = 'applied', post_digest = ${digest}, applied_at = CURRENT_TIMESTAMP,
               applied_source_account_revision = 2, applied_destination_account_revision = 2,
               applied_source_lifecycle_version = 2, applied_destination_lifecycle_version = 1,
               applied_source_auth_generation = 2, applied_destination_auth_generation = 1
         WHERE id = 'transfer_one';
        COMMIT;
      `);

      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'apply', 1, 1
        );
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 1
        );
      `);
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 2
        );
        UPDATE partner_profiles SET transfer_in_progress = FALSE WHERE id = 'transfer_source';
        UPDATE partner_account_transfers
           SET state = 'reversed', reversed_at = CURRENT_TIMESTAMP
         WHERE id = 'transfer_one';
      `, { code: "P0001", message: /exact post-apply account revisions/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 2
        );
        INSERT INTO partner_internal.profile_update_effects(
          transaction_id, user_id, effect_sequence, old_active, new_active,
          old_lifecycle_state, new_lifecycle_state, old_lifecycle_version,
          new_lifecycle_version, old_lifecycle_changed_at, new_lifecycle_changed_at,
          old_account_revision, new_account_revision, old_auth_generation,
          new_auth_generation, reason_code
        )
        SELECT partner_internal.transaction_id(), id, 1, active, active,
          lifecycle_state, lifecycle_state, lifecycle_version, lifecycle_version,
          lifecycle_changed_at, lifecycle_changed_at, account_revision,
          account_revision + 1, auth_generation, auth_generation, 'security_response'
          FROM partner_profiles
         WHERE id = 'transfer_source';
        UPDATE partner_profiles SET account_revision = 3 WHERE id = 'transfer_source';
        UPDATE partner_account_transfers
           SET state = 'reversed', reversed_at = CURRENT_TIMESTAMP
         WHERE id = 'transfer_one';
      `, { code: "P0001", message: /exact post-apply account revisions/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 2
        );
        INSERT INTO partner_internal.profile_update_effects(
          transaction_id, user_id, effect_sequence, old_active, new_active,
          old_lifecycle_state, new_lifecycle_state, old_lifecycle_version,
          new_lifecycle_version, old_lifecycle_changed_at, new_lifecycle_changed_at,
          old_account_revision, new_account_revision, old_auth_generation,
          new_auth_generation, reason_code
        )
        SELECT partner_internal.transaction_id(), id, 1, active, active,
          lifecycle_state, lifecycle_state, lifecycle_version, lifecycle_version + 1,
          lifecycle_changed_at, CURRENT_TIMESTAMP, account_revision, account_revision + 1,
          auth_generation, auth_generation + 1, 'security_response'
          FROM partner_profiles
         WHERE id = 'transfer_source';
        UPDATE partner_profiles
           SET lifecycle_version = lifecycle_version + 1,
               lifecycle_changed_at = CURRENT_TIMESTAMP,
               account_revision = account_revision + 1,
               auth_generation = auth_generation + 1
         WHERE id = 'transfer_source';
        UPDATE partner_account_transfers
           SET state = 'reversed', reversed_at = CURRENT_TIMESTAMP
         WHERE id = 'transfer_one';
      `, { code: "P0001", message: /exact post-apply account revisions/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 2
        );
        UPDATE partner_account_transfers
           SET state = 'reversed', reversed_at = CURRENT_TIMESTAMP
         WHERE id = 'transfer_one';
      `, { code: "P0001", message: /reverse journal is incomplete/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 2
        );
        INSERT INTO partner_internal.account_transfer_journal(
          transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision,
          phase, action, before_digest
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 1, 'profile.member_title',
          'partner_profiles', 'transfer_source', 'member_title', 1, 'reverse', 'move', ${digest}
        );
        UPDATE partner_account_transfers
           SET state = 'reversed', reversed_at = CURRENT_TIMESTAMP
         WHERE id = 'transfer_one';
      `, { code: "P0001", message: /redirect history is incomplete/i });
      await expectRejected(db, `
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 2
        );
        INSERT INTO partner_account_transfer_redirects(
          id, transfer_id, event_sequence, event_type, source_user_id, destination_user_id,
          source_account_revision, destination_account_revision, previous_event_id, event_digest
        ) VALUES (
          'redirect_bad_revision', 'transfer_one', 2, 'reversed', 'transfer_source',
          'transfer_destination', 2, 1, 'redirect_one', ${digest}
        );
      `);

      await db.exec(`
        BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 'transfer_source',
          'transfer_destination', 'transfer_actor', 'reverse', 2, 2
        );
        INSERT INTO partner_internal.account_transfer_journal(
          transaction_id, transfer_id, ordinal, item_key, table_name, row_id, column_name, preview_revision,
          phase, action, before_digest
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'transfer_one', 1, 'profile.member_title',
          'partner_profiles', 'transfer_source', 'member_title', 1, 'reverse', 'move', ${digest}
        );
        INSERT INTO partner_account_transfer_redirects(
          id, transfer_id, event_sequence, event_type, source_user_id, destination_user_id,
          source_account_revision, destination_account_revision, previous_event_id, event_digest
        ) VALUES (
          'redirect_two', 'transfer_one', 2, 'reversed', 'transfer_source',
          'transfer_destination', 2, 2, 'redirect_one', ${digest}
        );
        UPDATE partner_account_transfers
           SET state = 'reversed', reversed_at = CURRENT_TIMESTAMP
         WHERE id = 'transfer_one';
        COMMIT;
      `);
      const retainedAuthState = await db.query<{
        source_lifecycle_version: number;
        source_auth_generation: number;
        destination_lifecycle_version: number;
        destination_auth_generation: number;
      }>(`
        SELECT
          (SELECT lifecycle_version FROM partner_profiles WHERE id = 'transfer_source') AS source_lifecycle_version,
          (SELECT auth_generation FROM partner_profiles WHERE id = 'transfer_source') AS source_auth_generation,
          (SELECT lifecycle_version FROM partner_profiles WHERE id = 'transfer_destination') AS destination_lifecycle_version,
          (SELECT auth_generation FROM partner_profiles WHERE id = 'transfer_destination') AS destination_auth_generation
      `);
      expect(retainedAuthState.rows).toEqual([{
        source_lifecycle_version: 2,
        source_auth_generation: 2,
        destination_lifecycle_version: 1,
        destination_auth_generation: 1,
      }]);
      await expectRejected(db, `DELETE FROM partner_account_transfer_redirects WHERE id = 'redirect_one';`);
      await expectRejected(db, `DELETE FROM partner_internal.account_transfer_before_values WHERE transfer_id = 'transfer_one';`);
      await db.exec(`
        INSERT INTO partner_account_transfers(
          id, source_user_id, destination_user_id, actor_user_id, reason,
          request_fingerprint_hash, preview_revision, preview_digest,
          source_account_revision, destination_account_revision,
          source_lifecycle_version, destination_lifecycle_version,
          source_auth_generation, destination_auth_generation
        ) VALUES (
          'transfer_two', 'transfer_source', 'transfer_destination', 'transfer_actor', 'Later correction transfer',
          ${digest}, 2, ${digest}, 2, 2, 2, 1, 2, 1
        );
      `);

      const tableSecurity = await db.query<{ name: string; rls_enabled: boolean }>(`
        SELECT n.nspname || '.' || c.relname AS name, c.relrowsecurity AS rls_enabled
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE (n.nspname = 'public' AND c.relname = ANY($1))
            OR (n.nspname = 'partner_internal' AND c.relname = ANY($2))
      `, [["partner_account_transfers", "partner_account_transfer_items", "partner_account_transfer_redirects"], ["account_transfer_contexts", "account_transfer_journal", "account_transfer_before_values"]]);
      expect(tableSecurity.rows).toHaveLength(6);
      expect(tableSecurity.rows.every((row) => row.rls_enabled)).toBe(true);
      const policies = await db.query(`SELECT 1 FROM pg_policies WHERE schemaname IN ('public', 'partner_internal') AND tablename LIKE '%account_transfer%'`);
      expect(policies.rows).toHaveLength(0);
      const publicGrants = await db.query(`SELECT 1 FROM information_schema.role_table_grants WHERE grantee = 'PUBLIC' AND ((table_schema = 'public' AND table_name LIKE 'partner_account_transfer%') OR (table_schema = 'partner_internal' AND table_name LIKE 'account_transfer%'))`);
      expect(publicGrants.rows).toHaveLength(0);
      const browserRoleGrants = await db.query(`SELECT grantee FROM information_schema.role_table_grants WHERE grantee IN ('anon', 'authenticated', 'service_role') AND ((table_schema = 'public' AND table_name LIKE 'partner_account_transfer%') OR (table_schema = 'partner_internal' AND table_name LIKE 'account_transfer%'))`);
      expect(browserRoleGrants.rows).toHaveLength(0);
      const functionShape = await db.query<{ signature: string }>(`
        SELECT p.oid::regprocedure::TEXT AS signature
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'partner_internal'
           AND p.proname = 'transfer_context_matches'
      `);
      expect(functionShape.rows.map((row) => row.signature)).toEqual([
        "partner_internal.transfer_context_matches(text,text)",
      ]);
      const functionPrivileges = await db.query<{ role_name: string; can_execute: boolean }>(`
        SELECT role_name,
          has_function_privilege(role_name, 'partner_internal.transfer_context_matches(text,text)', 'EXECUTE') AS can_execute
          FROM (VALUES ('anon'::name), ('authenticated'::name), ('service_role'::name)) roles(role_name)
         ORDER BY role_name
      `);
      expect(functionPrivileges.rows).toEqual([
        { role_name: "anon", can_execute: false },
        { role_name: "authenticated", can_execute: false },
        { role_name: "service_role", can_execute: false },
      ]);
      const tablePrivileges = await db.query<{ role_name: string; can_select: boolean }>(`
        SELECT role_name,
          has_table_privilege(role_name, 'public.partner_account_transfers', 'SELECT') AS can_select
          FROM (VALUES ('anon'::name), ('authenticated'::name), ('service_role'::name)) roles(role_name)
         ORDER BY role_name
      `);
      expect(tablePrivileges.rows).toEqual([
        { role_name: "anon", can_select: false },
        { role_name: "authenticated", can_select: false },
        { role_name: "service_role", can_select: false },
      ]);
    } finally {
      await db.close();
    }
  }, 30_000);

  it("fails closed when a future migration adds an unreviewed carrier", async () => {
    const currentMigration = await readFile(migrationPath, "utf8");
    const futureMigration = {
      filename: "050_future_identity.sql",
      sql: "CREATE TABLE future_identity (user_id TEXT NOT NULL REFERENCES partner_profiles(id), identity_payload JSONB NOT NULL);",
    };
    expect(() => buildAccountTransferInventory([
      { filename: "045_account_transfers.sql", sql: currentMigration },
      futureMigration,
    ], { reviewedMigrationFilenames: new Set(["045_account_transfers.sql"]) })).toThrow(/unreviewed identity carriers/);
    expect(() => buildAccountTransferInventory([
      { filename: "045_account_transfers.sql", sql: currentMigration },
      futureMigration,
    ], { reviewedMigrationFilenames: new Set(["045_account_transfers.sql", "050_future_identity.sql"]) })).toThrow(/unreviewed identity carriers/);
    expect(() => buildAccountTransferInventory([
      {
        filename: "045_account_transfers.sql",
        sql: `${currentMigration}\nCREATE TABLE future_identity (user_id TEXT NOT NULL REFERENCES partner_profiles(id));`,
      },
    ], { reviewedMigrationFilenames: new Set(["045_account_transfers.sql"]) })).toThrow(/carrier-policy fixture/);
    expect(() => buildAccountTransferInventory([futureMigration])).toThrow(/unreviewed identity carriers/);

    const directory = await mkdtemp(join(tmpdir(), "account-transfer-inventory-"));
    try {
      const migrations = await loadPartnerMigrations();
      expect(migrations.map((migration) => migration.filename)).toEqual([...ACCOUNT_TRANSFER_REVIEWED_MIGRATION_FILENAMES]);
      await Promise.all(migrations.map((migration) => cp(
        join(projectRoot, "migrations", "partner", migration.filename),
        join(directory, migration.filename),
      )));
      await writeFile(join(directory, futureMigration.filename), `BEGIN;
CREATE TABLE future_identity (
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  identity_payload JSONB NOT NULL
);
INSERT INTO partner_schema_migrations(version, applied_at) VALUES (1050, CURRENT_TIMESTAMP);
COMMIT;
`);
      await expect(loadAccountTransferInventory(directory)).rejects.toThrow(/manifest is not explicitly reviewed|unreviewed migration filenames/i);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("freezes before apply and rejects post-preview child and queue writes", async () => {
    const db = await migratedDatabase();
    const digest = "decode(repeat('11', 32), 'hex')";
    try {
      await db.exec(`
        INSERT INTO partner_profiles(id, display_name, created_at, updated_at, transfer_in_progress)
        VALUES
          ('freeze_source', 'Freeze Source', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('freeze_destination', 'Freeze Destination', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE),
          ('freeze_actor', 'Freeze Actor', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT, FALSE);
        INSERT INTO partner_sessions(
          id, token_hash, user_id, expires_at, created_at, last_seen_at
        ) VALUES (
          'freeze_session', 'freeze-session-token-hash', 'freeze_source',
          CURRENT_TIMESTAMP + INTERVAL '1 day', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        );
        INSERT INTO partner_account_transfers(
          id, source_user_id, destination_user_id, actor_user_id, reason,
          request_fingerprint_hash, preview_revision, preview_digest,
          source_account_revision, destination_account_revision
        ) VALUES (
          'freeze_transfer', 'freeze_source', 'freeze_destination', 'freeze_actor', 'Freeze boundary',
          ${digest}, 1, ${digest}, 1, 1
        );
      `);
      const subjectColumns = [
        "user_id", "subject_user_id", "owner_user_id", "requester_user_id",
        "recipient_user_id", "inviter_user_id", "displaced_user_id", "appellant_user_id",
        "requested_by_user_id", "created_by_user_id", "target_user_id", "offered_by_user_id",
        "offered_to_user_id", "accepted_by_user_id", "responded_by_user_id", "organizer_user_id",
        "coordinator_user_id", "presider_user_id", "member_user_id", "addressed_user_id",
        "requested_user_id", "reviewed_by_user_id", "decided_by_user_id", "cancelled_by_user_id",
        "revoked_by_user_id", "deleted_by_user_id", "source_user_id", "destination_user_id",
      ];
      // Base tables only. A view is not a write target and cannot carry a row
      // trigger, so including one here would assert something Postgres cannot
      // do; the tables the view reads from are each checked on their own.
      const unguardedTables = await db.query<{ table_name: string }>(`
        SELECT DISTINCT columns.table_name
          FROM information_schema.columns columns
          JOIN information_schema.tables tables
            ON tables.table_schema = columns.table_schema
           AND tables.table_name = columns.table_name
           AND tables.table_type = 'BASE TABLE'
         WHERE columns.table_schema = 'public'
           AND (columns.column_name = ANY($1) OR columns.table_name = 'partner_profiles')
           AND columns.table_name NOT IN (
             'partner_account_transfers', 'partner_account_transfer_items',
             'partner_account_transfer_redirects'
           )
           AND NOT EXISTS (
             SELECT 1
               FROM pg_trigger trigger
               JOIN pg_class table_record ON table_record.oid = trigger.tgrelid
               JOIN pg_namespace schema_record ON schema_record.oid = table_record.relnamespace
              WHERE schema_record.nspname = columns.table_schema
                AND table_record.relname = columns.table_name
                AND trigger.tgname = 'trg_partner_transfer_source_freeze'
           )
         ORDER BY columns.table_name
      `, [subjectColumns]);
      expect(unguardedTables.rows).toEqual([]);
      await db.exec(`BEGIN;
        SELECT partner_internal.freeze_transfer_source('freeze_transfer', 'freeze_source', 'freeze_actor', 1);
        COMMIT;`);
      const frozen = await db.query<{ transfer_in_progress: boolean }>(
        "SELECT transfer_in_progress FROM partner_profiles WHERE id = 'freeze_source'",
      );
      expect(frozen.rows).toEqual([{ transfer_in_progress: true }]);
      const revokedSession = await db.query<{ revoked_at: string | null; revocation_reason_code: string | null }>(
        "SELECT revoked_at, revocation_reason_code FROM partner_sessions WHERE id = 'freeze_session'",
      );
      expect(revokedSession.rows[0]?.revoked_at).not.toBeNull();
      expect(revokedSession.rows[0]?.revocation_reason_code).toBe("security_response");

      await expectRejected(db, `
        UPDATE partner_profiles SET display_name = 'Unauthorized change'
         WHERE id = 'freeze_source';
      `, { code: "P0001", message: /source is frozen/i });
      await expectRejected(db, `
        INSERT INTO partner_availability_preferences(user_id, updated_by_user_id)
        VALUES ('freeze_source', 'freeze_actor');
      `, { code: "P0001", message: /source is frozen/i });
      await expectRejected(db, `
        INSERT INTO partner_outbox(
          id, user_id, dedupe_hash, event_type, template, workflow_reference
        ) VALUES (
          'freeze_outbox', 'freeze_source', ${digest}, 'account_lifecycle_notice',
          'lifecycle_notice', 'freeze-boundary'
        );
      `, { code: "P0001", message: /source is frozen/i });
      await expectRejected(db, `
        INSERT INTO rooms_audit_events(
          id, actor_user_id, action, resource_type, resource_id, before_json, after_json
        ) VALUES (
          'freeze_json_audit', 'freeze_actor', 'transfer_test', 'account',
          'freeze_json_audit', '{}'::JSONB, '{"subject_user_id":"freeze_source"}'::JSONB
        );
      `, { code: "P0001", message: /source is frozen/i });
      const childRows = await db.query<{ count: string }>(
        "SELECT count(*)::TEXT AS count FROM partner_availability_preferences WHERE user_id = 'freeze_source'",
      );
      const queueRows = await db.query<{ count: string }>(
        "SELECT count(*)::TEXT AS count FROM partner_outbox WHERE id = 'freeze_outbox'",
      );
      expect(childRows.rows).toEqual([{ count: "0" }]);
      expect(queueRows.rows).toEqual([{ count: "0" }]);

      await db.exec(`BEGIN;
        INSERT INTO partner_internal.account_transfer_contexts(
          transaction_id, transfer_id, source_user_id, destination_user_id, actor_user_id,
          phase, locked_source_account_revision, locked_destination_account_revision
        ) VALUES (
          partner_internal.transfer_transaction_id(), 'freeze_transfer', 'freeze_source',
          'freeze_destination', 'freeze_actor', 'apply', 1, 1
        );
        UPDATE partner_account_transfers SET state = 'applying' WHERE id = 'freeze_transfer';
        INSERT INTO partner_availability_preferences(user_id, updated_by_user_id)
        VALUES ('freeze_source', 'freeze_actor');
        COMMIT;`);
      const applyRows = await db.query<{ count: string }>(
        "SELECT count(*)::TEXT AS count FROM partner_availability_preferences WHERE user_id = 'freeze_source'",
      );
      expect(applyRows.rows).toEqual([{ count: "1" }]);
      await expectRejected(db, `
        UPDATE partner_availability_preferences
           SET user_id = 'freeze_destination'
         WHERE user_id = 'freeze_source';
      `, { code: "P0001", message: /source is frozen/i });
    } finally {
      await db.close();
    }
  }, 30_000);

  it("requires a private additive migration with no caller GUC bypass or secret-bearing journal fields", async () => {
    const migration = await readFile(migrationPath, "utf8");
    expect((migration.match(/\bBEGIN\s*;/gi) ?? [])).toHaveLength(1);
    expect((migration.match(/\bCOMMIT\s*;/gi) ?? [])).toHaveLength(1);
    expect(migration).not.toMatch(/\b(?:DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b/i);
    expect(migration).not.toMatch(/\b(?:current_setting|set_config)\s*\(/i);
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS partner_account_transfers");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS partner_account_transfer_items");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS partner_account_transfer_redirects");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_contexts");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_journal");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_before_values");
    expect(migration).toContain("locked_source_account_revision BIGINT NOT NULL");
    expect(migration).toContain("locked_destination_account_revision BIGINT NOT NULL");
    expect(migration).toContain("source_lifecycle_version BIGINT NOT NULL");
    expect(migration).toContain("source_auth_generation BIGINT NOT NULL");
    expect(migration).toContain("applied_source_lifecycle_version BIGINT");
    expect(migration).toContain("applied_destination_lifecycle_version BIGINT");
    expect(migration).toContain("applied_source_auth_generation BIGINT");
    expect(migration).toContain("applied_destination_auth_generation BIGINT");
    expect(migration).toContain("phase TEXT NOT NULL CHECK (phase IN ('preview', 'apply', 'reverse'))");
    expect(migration).toContain("UNIQUE (transfer_id, phase)");
    expect(migration).toContain("event_sequence INTEGER NOT NULL");
    expect(migration).toContain("previous_event_id TEXT REFERENCES partner_account_transfer_redirects(id)");
    expect(migration).toContain("value_kind TEXT NOT NULL");
    expect(migration).toContain("FOREIGN KEY (transfer_id, item_key)");
    expect(migration).toContain("FOREIGN KEY (transaction_id)");
    expect(migration).toContain("transfer_target_is_reversible");
    expect(migration).toContain("Account transfer apply journal is incomplete");
    expect(migration).toContain("Account transfer before-values are incomplete");
    expect(migration).toContain("Account transfer reverse journal is incomplete");
    expect(migration).toContain("Applied transfer cannot contain a manual-review item");
    expect(migration).toContain("Account transfer applying is blocked by a manual-review item");
    expect(migration).toContain("UNIQUE (transfer_id, item_key, column_name)");
    expect(migration).toContain("NEW.value_digest IS DISTINCT FROM item.before_digest");
    expect(migration).toContain("ALTER TABLE partner_account_transfers ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("ALTER TABLE partner_internal.account_transfer_journal ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("trg_partner_account_transfer_context_guard");
    expect(migration).toContain("preserve_history");
    expect(migration).toContain("REVOKE ALL ON TABLE partner_account_transfers");
    expect(migration).toContain("REVOKE ALL ON FUNCTION partner_internal.transfer_context_matches(TEXT, TEXT)");
    expect(migration).not.toMatch(/transfer_context_matches\(TEXT\)\s+FROM/i);
    expect(migration).not.toMatch(/p_phase\s+TEXT\s+DEFAULT/i);
    expect(migration).toContain("FROM service_role");
    expect(migration).toContain("Account transfer history is retained");
    expect(migration).toContain("Account transfer item history is append-only");
    expect(migration).toContain("Account transfer redirect history is informational and immutable");

    const journalDdl = migration.slice(
      migration.indexOf("CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_journal"),
      migration.indexOf("CREATE TABLE IF NOT EXISTS partner_internal.account_transfer_before_values"),
    );
    expect(journalDdl).not.toMatch(/\b(?:password|plaintext|raw_address|encrypted|ciphertext|notification_body|provider_response|feed_value)\b/i);
    expect(journalDdl).toContain("before_digest BYTEA");
    expect(journalDdl).toContain("after_digest BYTEA");
    expect(journalDdl).toContain("column_name TEXT NOT NULL");
    expect(journalDdl).not.toContain("JSON");
  });

  it("pins the current ordered manifest as the reviewed inventory boundary", () => {
    expect(ACCOUNT_TRANSFER_REVIEWED_MANIFEST_DIGEST).toBe("87bed9b0d1448e078ac78fd84eee69476129a396da0cecbf2f28e26c0752a5cd");
  });
});
