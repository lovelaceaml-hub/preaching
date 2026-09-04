import { keyedDoNotContactPhoneHash } from "@/lib/partner/dnc";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { decryptMinistryPayload } from "@/lib/partner/ministry-crypto";

import { WORSHIP_SYNC_SOURCE } from "./firebase-sync";
import { matchWorshipFirebaseNamesToRosterAsSystem } from "./reconciliation";

type Row = Record<string, unknown>;

const DEFAULT_DATABASE_BUDGET_BYTES = 500 * 1024 * 1024;

export { keyedDoNotContactPhoneHash } from "@/lib/partner/dnc";

function optionalUsageValue(name: string): number | null {
  const raw = process.env[name];
  if (!raw) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function processContactRetentionJobs(
  db: PartnerSql,
  maximumJobs = 25,
): Promise<{ claimed: number; prepared: number; failed: number }> {
  const rows = await db.all<Row>(
    "SELECT * FROM partner_claim_contact_retention_jobs(?)",
    [maximumJobs],
  );
  let prepared = 0;
  let failed = 0;
  for (const row of rows) {
    const contactId = String(row.contact_id);
    try {
      const payload = decryptMinistryPayload(
        {
          ciphertext: Buffer.from(row.encrypted_payload as Uint8Array),
          iv: Buffer.from(row.encryption_iv as Uint8Array),
          authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
          keyVersion: Number(row.encryption_key_version),
        },
        `contact:${contactId}`,
      );
      const phone = typeof payload.phone === "string" && payload.phone.trim()
        ? payload.phone
        : null;
      const isDoNotContact = row.contact_status === "dnc";
      const phoneHash = isDoNotContact && phone
        ? keyedDoNotContactPhoneHash(phone)
        : null;
      await db.run(
        "SELECT partner_mark_contact_retention_prepared(?, ?, ?)",
        [contactId, Boolean(phone), phoneHash],
      );
      prepared += 1;
    } catch (error) {
      const code =
        error instanceof Error &&
        /key|required|decrypt|encrypted|phone/i.test(error.message)
          ? "retention_data_unavailable"
          : "retention_worker_failed";
      await db.run(
        "SELECT partner_fail_contact_retention_job(?, ?)",
        [contactId, code],
      );
      failed += 1;
    }
  }
  return { claimed: rows.length, prepared, failed };
}

export interface LvZionMaintenanceResult {
  skipped: boolean;
  worshipServicesPurged: number;
  worshipUsageRowsPurged: number;
  worshipUsageVisitorRowsPurged: number;
  worshipFirebaseNamesMatched: number;
  worshipFirebaseNamesAlreadyMapped: number;
  worshipFirebaseNamesUnmatched: number;
  contactWarningsCreated: number;
  contactJobsClaimed: number;
  contactJobsPrepared: number;
  contactJobsFailed: number;
  contactsErased: number;
  usageSnapshotId: number | null;
  cleanup: Record<string, unknown>;
}

export async function runLvZionMaintenance(): Promise<LvZionMaintenanceResult> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return {
      skipped: true,
      worshipServicesPurged: 0,
      worshipUsageRowsPurged: 0,
      worshipUsageVisitorRowsPurged: 0,
      worshipFirebaseNamesMatched: 0,
      worshipFirebaseNamesAlreadyMapped: 0,
      worshipFirebaseNamesUnmatched: 0,
      contactWarningsCreated: 0,
      contactJobsClaimed: 0,
      contactJobsPrepared: 0,
      contactJobsFailed: 0,
      contactsErased: 0,
      usageSnapshotId: null,
      cleanup: {},
    };
  }

  const worship = await db.get<Row>(
    "SELECT worship_purge_expired_history() AS count",
  );
  const worshipUsage = await db.get<Row>(
    "SELECT worship_prune_usage_daily_retention() AS count",
  );
  const worshipUsageVisitors = await db.get<Row>(
    "SELECT worship_prune_usage_daily_visitors() AS count",
  );
  // Run here, not in firebase-sync.ts's ingestion path: migration 048 records
  // as a design decision that a mapping is created by an Administrator and
  // never by the receiver. This job runs later and separately from the
  // receiver, so matching here closes the queue without anyone opening the
  // Administrator screen while still honoring that boundary. Guarded on its
  // own so a matching failure never takes down the rest of this job.
  let worshipFirebaseNamesMatched = 0;
  let worshipFirebaseNamesAlreadyMapped = 0;
  let worshipFirebaseNamesUnmatched = 0;
  try {
    const nameMatch = await matchWorshipFirebaseNamesToRosterAsSystem(
      WORSHIP_SYNC_SOURCE,
      db,
    );
    worshipFirebaseNamesMatched = nameMatch.matched;
    worshipFirebaseNamesAlreadyMapped = nameMatch.alreadyMapped;
    worshipFirebaseNamesUnmatched = nameMatch.unmatched;
  } catch (error) {
    console.error("lv_zion_maintenance_firebase_name_match_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
  }

  const warnings = await db.get<Row>(
    "SELECT partner_prepare_contact_retention_notices() AS count",
  );
  const contactJobs = await processContactRetentionJobs(db);
  const erased = await db.get<Row>(
    "SELECT partner_finalize_contact_retention(?) AS count",
    [50],
  );
  const databaseBudgetMegabytes =
    optionalUsageValue("LV_ZION_DATABASE_BUDGET_MB");
  const databaseBudget =
    optionalUsageValue("LV_ZION_DATABASE_BUDGET_BYTES") ??
    (
      databaseBudgetMegabytes !== null
        ? databaseBudgetMegabytes * 1024 * 1024
        : DEFAULT_DATABASE_BUDGET_BYTES
    );
  const usage = await db.get<Row>(
    "SELECT lv_zion_record_usage_snapshot(?, ?, ?, ?, ?) AS id",
    [
      databaseBudget,
      optionalUsageValue("LV_ZION_FUNCTION_INVOCATIONS"),
      optionalUsageValue("LV_ZION_FUNCTION_BUDGET"),
      optionalUsageValue("LV_ZION_BANDWIDTH_BYTES"),
      optionalUsageValue("LV_ZION_BANDWIDTH_BUDGET_BYTES"),
    ],
  );
  const cleanup = await db.get<Row>(
    "SELECT lv_zion_cleanup_expired_records() AS result",
  );

  return {
    skipped: false,
    worshipServicesPurged: Number(worship?.count ?? 0),
    worshipUsageRowsPurged: Number(worshipUsage?.count ?? 0),
    worshipUsageVisitorRowsPurged: Number(worshipUsageVisitors?.count ?? 0),
    worshipFirebaseNamesMatched,
    worshipFirebaseNamesAlreadyMapped,
    worshipFirebaseNamesUnmatched,
    contactWarningsCreated: Number(warnings?.count ?? 0),
    contactJobsClaimed: contactJobs.claimed,
    contactJobsPrepared: contactJobs.prepared,
    contactJobsFailed: contactJobs.failed,
    contactsErased: Number(erased?.count ?? 0),
    usageSnapshotId: usage?.id === null || usage?.id === undefined
      ? null
      : Number(usage.id),
    cleanup:
      cleanup?.result && typeof cleanup.result === "object"
        ? cleanup.result as Record<string, unknown>
        : {},
  };
}
