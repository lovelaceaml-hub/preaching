import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";

import { WorshipDataError } from "./types";

export const WORSHIP_BACKUP_RECEIPT_FORMAT = "lv-zion-backup-receipt" as const;
export const WORSHIP_BACKUP_RECEIPT_VERSION = 1 as const;
export const WORSHIP_BACKUP_RECEIPT_SOURCE = "supabase-preaching" as const;
export const WORSHIP_BACKUP_RECEIPT_SECRET_ENV =
  "LV_ZION_BACKUP_RECEIPT_SECRET" as const;
export const WORSHIP_BACKUP_RECEIPT_MAX_AGE_MS = 30 * 60 * 1000;
export const WORSHIP_BACKUP_RECEIPT_SCHEMA_VERSION = 1042 as const;

const CANONICAL_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

type Row = Record<string, unknown>;

export interface WorshipBackupReceipt {
  format: typeof WORSHIP_BACKUP_RECEIPT_FORMAT;
  version: typeof WORSHIP_BACKUP_RECEIPT_VERSION;
  runId: string;
  source: typeof WORSHIP_BACKUP_RECEIPT_SOURCE;
  completedAt: string;
  verifiedAt: string;
  counts: {
    tables: number;
    rows: number;
    skipped: number;
  };
  encrypted: {
    bytes: number;
    sha256: string;
  };
  offsite: {
    verified: true;
    encryptedFileCount: number;
  };
}

export interface StoredWorshipBackupReceipt extends WorshipBackupReceipt {
  receivedAt: string;
  consumedAt: string | null;
  consumedByAuditId: string | null;
}

export interface WorshipBackupReceiptStatus {
  latest: {
    completedAt: string;
    verifiedAt: string;
    receivedAt: string;
    consumedAt: string | null;
    state: "fresh" | "stale" | "consumed";
    ageMinutes: number;
    availableForEntryRepair: boolean;
    counts: WorshipBackupReceipt["counts"];
    encrypted: WorshipBackupReceipt["encrypted"];
    offsite: WorshipBackupReceipt["offsite"];
  } | null;
}

export interface WorshipBackupReceiptIngestResult {
  duplicate: boolean;
  receipt: StoredWorshipBackupReceipt;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: unknown, expected: readonly string[]): boolean {
  if (!isRecord(value)) return false;
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function timestampMs(value: unknown): number | null {
  if (
    typeof value !== "string" ||
    !CANONICAL_TIMESTAMP_PATTERN.test(value)
  ) {
    return null;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString() === value ? parsed : null;
}

function invalidReceipt(message: string): WorshipDataError {
  return new WorshipDataError("invalid_backup_receipt", message, 400);
}

function assertReceiptShape(value: unknown): asserts value is WorshipBackupReceipt {
  if (!isRecord(value)) {
    throw invalidReceipt("Backup receipt must be a JSON object.");
  }
  if (
    !hasExactKeys(value, [
      "format",
      "version",
      "runId",
      "source",
      "completedAt",
      "verifiedAt",
      "counts",
      "encrypted",
      "offsite",
    ]) ||
    value.format !== WORSHIP_BACKUP_RECEIPT_FORMAT ||
    value.version !== WORSHIP_BACKUP_RECEIPT_VERSION ||
    typeof value.runId !== "string" ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(value.runId) ||
    value.source !== WORSHIP_BACKUP_RECEIPT_SOURCE
  ) {
    throw invalidReceipt("Backup receipt has an invalid top-level shape.");
  }

  const completedAt = timestampMs(value.completedAt);
  const verifiedAt = timestampMs(value.verifiedAt);
  if (
    completedAt === null ||
    verifiedAt === null ||
    verifiedAt < completedAt
  ) {
    throw invalidReceipt("Backup receipt has invalid timestamps.");
  }

  const counts = value.counts;
  if (
    !hasExactKeys(counts, ["tables", "rows", "skipped"]) ||
    !isRecord(counts) ||
    !isNonNegativeSafeInteger(counts.tables) ||
    !isNonNegativeSafeInteger(counts.rows) ||
    !isNonNegativeSafeInteger(counts.skipped)
  ) {
    throw invalidReceipt("Backup receipt has invalid snapshot counts.");
  }

  const encrypted = value.encrypted;
  if (
    !hasExactKeys(encrypted, ["bytes", "sha256"]) ||
    !isRecord(encrypted) ||
    !isPositiveSafeInteger(encrypted.bytes) ||
    typeof encrypted.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(encrypted.sha256)
  ) {
    throw invalidReceipt("Backup receipt has invalid encrypted-file evidence.");
  }

  const offsite = value.offsite;
  if (
    !hasExactKeys(offsite, ["verified", "encryptedFileCount"]) ||
    !isRecord(offsite) ||
    offsite.verified !== true ||
    !isPositiveSafeInteger(offsite.encryptedFileCount)
  ) {
    throw invalidReceipt("Backup receipt has invalid offsite evidence.");
  }
}

export function parseWorshipBackupReceipt(value: unknown): WorshipBackupReceipt {
  if (!isRecord(value)) {
    throw invalidReceipt("Backup receipt must be a JSON object.");
  }
  assertReceiptShape(value);
  return value;
}

export function validateWorshipBackupReceipt(value: unknown): value is WorshipBackupReceipt {
  parseWorshipBackupReceipt(value);
  return true;
}

function isoTimestamp(value: unknown, field: string): string {
  const parsed = new Date(value instanceof Date ? value : String(value));
  if (!Number.isFinite(parsed.getTime())) {
    throw new WorshipDataError(
      "backup_receipt_invalid",
      `Stored backup receipt has an invalid ${field}.`,
      503,
    );
  }
  return parsed.toISOString();
}

function storedReceiptFromRow(row: Row): StoredWorshipBackupReceipt {
  if (row.offsite_verified !== true && row.offsite_verified !== 1) {
    throw new WorshipDataError(
      "backup_receipt_invalid",
      "Stored backup receipt has invalid offsite verification.",
      503,
    );
  }
  const receipt: WorshipBackupReceipt = {
    format: String(row.format) as typeof WORSHIP_BACKUP_RECEIPT_FORMAT,
    version: Number(row.version) as typeof WORSHIP_BACKUP_RECEIPT_VERSION,
    runId: String(row.run_id),
    source: String(row.source) as typeof WORSHIP_BACKUP_RECEIPT_SOURCE,
    completedAt: isoTimestamp(row.completed_at, "completed_at"),
    verifiedAt: isoTimestamp(row.verified_at, "verified_at"),
    counts: {
      tables: Number(row.snapshot_table_count),
      rows: Number(row.snapshot_row_count),
      skipped: Number(row.snapshot_skipped_count),
    },
    encrypted: {
      bytes: Number(row.encrypted_bytes),
      sha256: String(row.encrypted_sha256),
    },
    offsite: {
      verified: true,
      encryptedFileCount: Number(row.offsite_encrypted_file_count),
    },
  };
  try {
    validateWorshipBackupReceipt(receipt);
  } catch {
    throw new WorshipDataError(
      "backup_receipt_invalid",
      "Stored backup receipt is invalid.",
      503,
    );
  }
  return {
    ...receipt,
    receivedAt: isoTimestamp(row.received_at, "received_at"),
    consumedAt: row.consumed_at ? isoTimestamp(row.consumed_at, "consumed_at") : null,
    consumedByAuditId: row.consumed_by_audit_id
      ? String(row.consumed_by_audit_id)
      : null,
  };
}

function receiptValues(receipt: WorshipBackupReceipt): unknown[] {
  return [
    receipt.runId,
    receipt.format,
    receipt.version,
    receipt.source,
    receipt.completedAt,
    receipt.verifiedAt,
    receipt.counts.tables,
    receipt.counts.rows,
    receipt.counts.skipped,
    receipt.encrypted.bytes,
    receipt.encrypted.sha256,
    receipt.offsite.verified,
    receipt.offsite.encryptedFileCount,
  ];
}

function sameReceipt(
  left: StoredWorshipBackupReceipt,
  right: WorshipBackupReceipt,
): boolean {
  return (
    left.format === right.format &&
    left.version === right.version &&
    left.runId === right.runId &&
    left.source === right.source &&
    left.completedAt === new Date(right.completedAt).toISOString() &&
    left.verifiedAt === new Date(right.verifiedAt).toISOString() &&
    left.counts.tables === right.counts.tables &&
    left.counts.rows === right.counts.rows &&
    left.counts.skipped === right.counts.skipped &&
    left.encrypted.bytes === right.encrypted.bytes &&
    left.encrypted.sha256 === right.encrypted.sha256 &&
    left.offsite.verified === right.offsite.verified &&
    left.offsite.encryptedFileCount === right.offsite.encryptedFileCount
  );
}

async function ensureBackupReceiptSchema(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new WorshipDataError(
      "backup_receipt_unavailable",
      "Backup receipt storage requires the shared PostgreSQL database.",
      503,
    );
  }
  let migration: Row | undefined;
  try {
    migration = await db.get<Row>(
      "SELECT version FROM partner_schema_migrations WHERE version = ?",
      [WORSHIP_BACKUP_RECEIPT_SCHEMA_VERSION],
    );
  } catch {
    throw new WorshipDataError(
      "backup_receipt_unavailable",
      "Backup receipt storage is not available.",
      503,
    );
  }
  if (!migration) {
    throw new WorshipDataError(
      "backup_receipt_unavailable",
      "Backup receipt storage is not available.",
      503,
    );
  }
}

const receiptSelect = `
  SELECT run_id, format, version, source, completed_at, verified_at,
         snapshot_table_count, snapshot_row_count, snapshot_skipped_count,
         encrypted_bytes, encrypted_sha256, offsite_verified,
         offsite_encrypted_file_count, received_at, consumed_at,
         consumed_by_audit_id
    FROM worship_backup_receipts`;

export async function ingestWorshipBackupReceipt(
  value: unknown,
  options: { db?: PartnerSql } = {},
): Promise<WorshipBackupReceiptIngestResult> {
  const receipt = parseWorshipBackupReceipt(value);
  const db = options.db ?? getPartnerDb();
  await ensureBackupReceiptSchema(db);
  return db.transaction(async (tx) => {
    const result = await tx.run(
      `INSERT INTO worship_backup_receipts
        (run_id, format, version, source, completed_at, verified_at,
         snapshot_table_count, snapshot_row_count, snapshot_skipped_count,
         encrypted_bytes, encrypted_sha256, offsite_verified,
         offsite_encrypted_file_count)
       VALUES (?, ?, ?, ?, ?::TIMESTAMPTZ, ?::TIMESTAMPTZ, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (run_id) DO NOTHING`,
      receiptValues(receipt),
    );
    const row = await tx.get<Row>(
      `${receiptSelect}
     WHERE run_id = ?`,
      [receipt.runId],
    );
    if (!row) {
      throw new WorshipDataError(
        "backup_receipt_unavailable",
        "The backup receipt could not be recorded.",
        503,
      );
    }
    const stored = storedReceiptFromRow(row);
    if (!sameReceipt(stored, receipt)) {
      throw new WorshipDataError(
        "backup_receipt_conflict",
        "A different backup receipt already uses this run ID.",
        409,
      );
    }
    return { duplicate: result.changes === 0, receipt: stored };
  });
}

function receiptIsFresh(
  receipt: StoredWorshipBackupReceipt,
  now: Date,
): boolean {
  const verifiedAt = timestampMs(receipt.verifiedAt);
  const nowMs = now.getTime();
  return (
    verifiedAt !== null &&
    Number.isFinite(nowMs) &&
    verifiedAt <= nowMs &&
    nowMs - verifiedAt <= WORSHIP_BACKUP_RECEIPT_MAX_AGE_MS
  );
}

function backupReceiptRequiredError(): WorshipDataError {
  return new WorshipDataError(
    "backup_receipt_required",
    "A fresh verified Mac backup receipt is required before changing August assignments.",
    409,
  );
}

function receiptNow(value: Date | undefined): Date {
  const now = value ?? new Date();
  if (!Number.isFinite(now.getTime())) {
    throw new WorshipDataError(
      "backup_receipt_unavailable",
      "Backup receipt time is invalid.",
      503,
    );
  }
  return now;
}

function statusFromReceipt(
  receipt: StoredWorshipBackupReceipt,
  now: Date,
): WorshipBackupReceiptStatus["latest"] {
  const verifiedAt = timestampMs(receipt.verifiedAt);
  const nowMs = now.getTime();
  const ageMinutes =
    verifiedAt === null || !Number.isFinite(nowMs)
      ? Number.POSITIVE_INFINITY
      : Math.max(0, Math.round((nowMs - verifiedAt) / 60_000));
  const fresh = receiptIsFresh(receipt, now);
  return {
    completedAt: receipt.completedAt,
    verifiedAt: receipt.verifiedAt,
    receivedAt: receipt.receivedAt,
    consumedAt: receipt.consumedAt,
    state: receipt.consumedAt ? "consumed" : fresh ? "fresh" : "stale",
    ageMinutes,
    availableForEntryRepair: receipt.consumedAt === null && fresh,
    counts: receipt.counts,
    encrypted: receipt.encrypted,
    offsite: receipt.offsite,
  };
}

export async function getLatestWorshipBackupReceiptStatus(
  options: { db?: PartnerSql; now?: Date } = {},
): Promise<WorshipBackupReceiptStatus> {
  const db = options.db ?? getPartnerDb();
  await ensureBackupReceiptSchema(db);
  const row = await db.get<Row>(
    `${receiptSelect}
   ORDER BY verified_at DESC, received_at DESC, run_id DESC
   LIMIT 1`,
  );
  if (!row) return { latest: null };
  return {
    latest: statusFromReceipt(storedReceiptFromRow(row), options.now ?? new Date()),
  };
}

export async function findFreshWorshipBackupReceipt(
  db: PartnerSql,
  options: { now?: Date; runId?: string } = {},
): Promise<StoredWorshipBackupReceipt> {
  await ensureBackupReceiptSchema(db);
  if (options.runId !== undefined && !/^[A-Za-z0-9_-]{8,128}$/.test(options.runId)) {
    throw new WorshipDataError("invalid_request", "The backup receipt run ID is invalid.");
  }
  const now = receiptNow(options.now);
  const cutoff = new Date(now.getTime() - WORSHIP_BACKUP_RECEIPT_MAX_AGE_MS);
  const runIdClause = options.runId === undefined ? "" : "\n     AND run_id = ?";
  const params: unknown[] = [cutoff.toISOString(), now.toISOString()];
  if (options.runId !== undefined) params.push(options.runId);
  const row = await db.get<Row>(
    `${receiptSelect}
   WHERE consumed_at IS NULL
     AND verified_at >= ?::TIMESTAMPTZ
     AND verified_at <= ?::TIMESTAMPTZ${runIdClause}
   ORDER BY verified_at DESC, received_at DESC, run_id DESC
   LIMIT 1
   FOR UPDATE`,
    params,
  );
  if (!row) throw backupReceiptRequiredError();
  const receipt = storedReceiptFromRow(row);
  if (!receiptIsFresh(receipt, now)) throw backupReceiptRequiredError();
  return receipt;
}

export async function consumeFreshWorshipBackupReceipt(
  db: PartnerSql,
  auditEventId: string,
  options: { now?: Date; runId?: string } = {},
): Promise<StoredWorshipBackupReceipt> {
  if (!/^[a-z][a-z0-9_-]{1,127}$/.test(auditEventId)) {
    throw new WorshipDataError("invalid_request", "The backup receipt audit link is invalid.");
  }
  const now = receiptNow(options.now);
  const receipt = await findFreshWorshipBackupReceipt(db, {
    now,
    runId: options.runId,
  });
  const result = await db.run(
    `UPDATE worship_backup_receipts
        SET consumed_at = ?::TIMESTAMPTZ,
            consumed_by_audit_id = ?
      WHERE run_id = ?
        AND consumed_at IS NULL`,
    [now.toISOString(), auditEventId, receipt.runId],
  );
  if (result.changes !== 1) {
    throw new WorshipDataError(
      "backup_receipt_required",
      "The backup receipt was consumed by another repair. Preview the repair again.",
      409,
    );
  }
  return {
    ...receipt,
    consumedAt: now.toISOString(),
    consumedByAuditId: auditEventId,
  };
}
