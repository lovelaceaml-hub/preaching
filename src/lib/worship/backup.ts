import { createHash, randomBytes } from "node:crypto";
import { JWT } from "google-auth-library";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import {
  CRITICAL_TABLES,
  encodeRowValue,
  encryptBackupPayload,
  rehearseBackupRestore,
  type BackupPayload,
  type EncryptedBackupEnvelope,
} from "@/lib/worship/backup-envelope";

export {
  CRITICAL_TABLES,
  decryptBackupEnvelope,
  encryptBackupPayload,
  rehearseBackupRestore,
  type BackupPayload,
  type EncryptedBackupEnvelope,
} from "@/lib/worship/backup-envelope";

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const BACKUP_FILE_PREFIX = "lv-zion-critical-";
const RETENTION_DAYS = 30;

/**
 * A restore depends on every table coming from one snapshot, so this read
 * cannot be split across transactions to fit the default 30s transaction
 * deadline — a hundred sequential `SELECT *`s on one serialized connection can
 * exceed it on round-trip time alone. It gets a longer deadline instead.
 *
 * The ceiling is the platform budget of the two entry points,
 * `/api/internal/lv-zion-backup` (the nightly cron) and
 * `/api/worship/administration/backup`. Both were raised to
 * `maxDuration = 120` for this, because 40s of snapshot does not fit inside 60s
 * once the work that follows the commit is counted honestly:
 *
 * - encrypting and rehearsing the payload, CPU over all 98 tables;
 * - `driveToken()`, which is **untimed** — `google-auth-library`'s
 *   `getAccessToken()` takes no timeout and no abort signal;
 * - the upload's own 20s `AbortSignal`;
 * - a **second** untimed `driveToken()` inside `pruneExpiredBackups`;
 * - the prune listing's 15s signal, plus 10s per delete.
 *
 * That is ~45s of declared timeout budget with two unbounded calls inside it,
 * so 120s is 40s of snapshot plus generous headroom rather than a tight fit —
 * the headroom exists specifically because those two token fetches can hang
 * without any limit of their own. Keeping the transaction deadline well under
 * the route budget is what makes a wedged read fail with the deadline's clean
 * error and client recycling instead of a platform kill that does neither.
 */
export const BACKUP_TRANSACTION_DEADLINE_MS = 40_000;

/**
 * Which of `CRITICAL_TABLES` this database actually has, in one round trip
 * rather than one per table. A missing table is skipped rather than fatal: the
 * list spans the whole app, and a database legitimately predates some of it.
 */
async function existingCriticalTables(db: PartnerSql): Promise<Set<string>> {
  if (db.dialect === "postgres") {
    const rows = await db.all<{ name: string }>(
      `SELECT candidate AS name
         FROM unnest(?::TEXT[]) AS candidate
        WHERE to_regclass('public.' || candidate) IS NOT NULL`,
      [[...CRITICAL_TABLES]],
    );
    return new Set(rows.map((row) => String(row.name)));
  }
  const rows = await db.all<{ name: string }>(
    `SELECT name FROM sqlite_master
      WHERE type = 'table'
        AND name IN (${CRITICAL_TABLES.map(() => "?").join(", ")})`,
    [...CRITICAL_TABLES],
  );
  return new Set(rows.map((row) => String(row.name)));
}

async function collectCriticalBackupSnapshot(
  db: PartnerSql,
  createdAt: string,
): Promise<BackupPayload> {
  const tables: BackupPayload["tables"] = {};
  const present = await existingCriticalTables(db);
  for (const table of CRITICAL_TABLES) {
    if (!present.has(table)) continue;
    const rows = await db.all<Record<string, unknown>>(
      `SELECT * FROM ${table}`,
    );
    tables[table] = rows.map((row) => encodeRowValue(row) as Record<string, unknown>);
  }
  return {
    format: "lv-zion-critical-data",
    version: 1,
    createdAt,
    databaseDialect: db.dialect,
    tables,
  };
}

export async function collectCriticalBackup(
  db: PartnerSql = getPartnerDb(),
): Promise<BackupPayload> {
  const createdAt = new Date().toISOString();
  return db.transaction(
    async (tx) => {
      if (tx.dialect === "postgres") {
        await tx.run(
          "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
        );
      }
      return collectCriticalBackupSnapshot(tx, createdAt);
    },
    { deadlineMs: BACKUP_TRANSACTION_DEADLINE_MS },
  );
}

/**
 * True when a Google Drive destination is fully configured. The destination is
 * optional: LV Zion's database is also covered by the separate church-data-backup
 * job on Anthony's Mac, so an unset LV_ZION_BACKUP_DRIVE_FOLDER_ID is a
 * deliberate state rather than a fault.
 */
export function isDriveBackupConfigured(): boolean {
  return Boolean(
    process.env.WORSHIP_GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() &&
      process.env.WORSHIP_GOOGLE_PRIVATE_KEY &&
      process.env.LV_ZION_BACKUP_DRIVE_FOLDER_ID?.trim(),
  );
}

function driveSettings() {
  const email = process.env.WORSHIP_GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = process.env.WORSHIP_GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  const folderId = process.env.LV_ZION_BACKUP_DRIVE_FOLDER_ID?.trim();
  if (!email || !privateKey || !folderId) {
    throw new Error("Google Drive backup settings are incomplete.");
  }
  if (!/^[a-zA-Z0-9_-]{10,200}$/.test(folderId)) {
    throw new Error("LV_ZION_BACKUP_DRIVE_FOLDER_ID is invalid.");
  }
  return { email, privateKey, folderId };
}

async function driveToken(): Promise<string> {
  const settings = driveSettings();
  const client = new JWT({
    email: settings.email,
    key: settings.privateKey,
    scopes: [DRIVE_FILE_SCOPE],
  });
  const response = await client.getAccessToken();
  if (!response.token) throw new Error("Google did not return a Drive access token.");
  return response.token;
}

export async function uploadEncryptedBackup(
  envelope: EncryptedBackupEnvelope,
  fetchImpl: typeof fetch = fetch,
): Promise<{ fileId: string }> {
  const settings = driveSettings();
  const token = await driveToken();
  const boundary = `lv_zion_${randomBytes(12).toString("hex")}`;
  const filename = `${BACKUP_FILE_PREFIX}${envelope.createdAt.slice(0, 10)}.json.enc`;
  const metadata = JSON.stringify({
    name: filename,
    parents: [settings.folderId],
    mimeType: "application/vnd.lv-zion.encrypted-backup+json",
    appProperties: {
      lv_zion_backup: "v1",
      created_at: envelope.createdAt,
    },
  });
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadata,
    `--${boundary}`,
    "Content-Type: application/vnd.lv-zion.encrypted-backup+json",
    "",
    JSON.stringify(envelope),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const response = await fetchImpl(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!response.ok) {
    throw new Error(`Google Drive upload failed with HTTP ${response.status}.`);
  }
  const result = await response.json() as { id?: string };
  if (!result.id) throw new Error("Google Drive did not return a backup file ID.");
  return { fileId: result.id };
}

export async function pruneExpiredBackups(
  fetchImpl: typeof fetch = fetch,
): Promise<{ deleted: number }> {
  const settings = driveSettings();
  const token = await driveToken();
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const baseQuery = new URLSearchParams({
    q: `'${settings.folderId}' in parents and trashed = false and appProperties has { key='lv_zion_backup' and value='v1' }`,
    fields: "nextPageToken,files(id,createdTime)",
    pageSize: "100",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  const files: Array<{ id?: string; createdTime?: string }> = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    const query = new URLSearchParams(baseQuery);
    if (pageToken) query.set("pageToken", pageToken);
    const listResponse = await fetchImpl(`${DRIVE_FILES_API}?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!listResponse.ok) {
      throw new Error(
        `Google Drive backup listing failed with HTTP ${listResponse.status}.`,
      );
    }
    const result = await listResponse.json() as {
      nextPageToken?: string;
      files?: Array<{ id?: string; createdTime?: string }>;
    };
    files.push(...(result.files ?? []));
    pageToken = result.nextPageToken;
    if (!pageToken) break;
    if (page === 99) {
      throw new Error("Google Drive backup listing exceeded 100 pages.");
    }
  }
  const expired = files.filter((file) => (
    file.id &&
    file.createdTime &&
    new Date(file.createdTime) < cutoff
  ));
  for (const file of expired) {
    const deleteResponse = await fetchImpl(
      `${DRIVE_FILES_API}/${encodeURIComponent(file.id!)}?supportsAllDrives=true`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!deleteResponse.ok && deleteResponse.status !== 404) {
      throw new Error(`Google Drive backup cleanup failed with HTTP ${deleteResponse.status}.`);
    }
  }
  return { deleted: expired.length };
}

export async function runDailyCriticalBackup(): Promise<{
  fileId: string;
  deletedExpiredBackups: number;
  tableCount: number;
}> {
  const payload = await collectCriticalBackup();
  const envelope = encryptBackupPayload(payload);
  const rehearsal = rehearseBackupRestore(envelope);
  const uploaded = await uploadEncryptedBackup(envelope);
  const pruned = await pruneExpiredBackups();
  return {
    fileId: uploaded.fileId,
    deletedExpiredBackups: pruned.deleted,
    tableCount: rehearsal.tableCount,
  };
}

export function backupIntegrityHash(envelope: EncryptedBackupEnvelope): string {
  return createHash("sha256").update(JSON.stringify(envelope)).digest("hex");
}

export async function runVerifiedCriticalBackupNow(): Promise<{
  completedAt: string;
  integrityHash: string;
  destinationStatus: "google_drive_verified";
  tableCount: number;
  rowCount: number;
}> {
  if (!isDriveBackupConfigured()) {
    throw new Error("The encrypted Google Drive backup destination is not configured.");
  }
  const payload = await collectCriticalBackup();
  const envelope = encryptBackupPayload(payload);
  const rehearsal = rehearseBackupRestore(envelope);
  const integrityHash = backupIntegrityHash(envelope);
  await uploadEncryptedBackup(envelope);
  await pruneExpiredBackups();
  return {
    completedAt: new Date().toISOString(),
    integrityHash,
    destinationStatus: "google_drive_verified",
    tableCount: rehearsal.tableCount,
    rowCount: rehearsal.rowCount,
  };
}
