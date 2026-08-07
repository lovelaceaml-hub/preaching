import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Pure envelope format, encryption, and validation. This module deliberately
// imports nothing but node:crypto so the offline restore rehearsal
// (scripts/rehearse-backup-restore.mjs) can reuse the exact production code
// instead of a second copy that could silently drift.

// Explicit identifiers only. Never accept a table name from a request.
export const CRITICAL_TABLES = [
  "clusters",
  "locations",
  "partner_profiles",
  "partner_identities",
  "partner_phone_identities",
  "partner_memberships",
  "partner_roster_placements",
  "partner_global_role_appointments",
  "partner_scoped_role_appointments",
  "partner_leader_appointments",
  "partner_pin_credentials",
  "partner_webauthn_credentials",
  "partner_age_groups",
  "partner_groups",
  "partner_units",
  "partner_invitations",
  "partner_invitation_contacts",
  "partner_restricted_enrollment_sessions",
  "partner_planning_weeks",
  "partner_assignments",
  "partner_assignment_members",
  "partner_assignment_versions",
  "partner_assignment_seat_versions",
  "partner_assignment_location_changes",
  "partner_assignment_member_confirmations",
  "partner_availability",
  "partner_availability_history",
  "partner_availability_preferences",
  "partner_availability_templates",
  "partner_availability_template_revisions",
  "partner_availability_template_confirmations",
  "partner_availability_week_revisions",
  "partner_notifications",
  "partner_contact_preferences",
  "partner_calendar_feeds",
  "partner_location_requests",
  "partner_location_capacity_warning_overrides",
  "partner_member_location_favorites",
  "partner_member_region_favorites",
  "partner_member_preaching_profiles",
  "partner_ministry_contacts",
  "partner_ministry_contact_collaborators",
  "partner_ministry_events",
  "partner_ministry_event_subjects",
  "partner_assignment_reports",
  "partner_assignment_report_members",
  "partner_assignment_report_contacts",
  "partner_preaching_count_events",
  "partner_group_join_links",
  "partner_group_join_applications",
  "partner_access_requests",
  "partner_suggestion_bridge_groups",
  "partner_suggestion_items",
  "partner_suggestion_item_members",
  "partner_suggestion_item_actions",
  "partner_share_events",
  "partner_deletion_tombstones",
  "partner_audit_events",
  "partner_support_requests",
  "worship_departments",
  "worship_duty_roles",
  "worship_compatible_role_pairs",
  "worship_roster_entries",
  "worship_department_memberships",
  "worship_roster_confirmations",
  "worship_accommodations",
  "worship_unavailability",
  "worship_department_rules",
  "worship_resource_links",
  "worship_invitations",
  "worship_enrollment_sessions",
  "worship_sheet_sources",
  "worship_seasonal_windows",
  "worship_services",
  "worship_unavailability_override_confirmations",
  "worship_unavailability_override_requests",
  "worship_publish_batches",
  "worship_assignments",
  "worship_change_requests",
  "worship_song_plans",
  "worship_song_plan_items",
  "worship_song_plan_visibility",
  "worship_push_subscriptions",
  "worship_push_deliveries",
  "worship_notifications",
  "worship_assignment_aggregates",
  "worship_song_usage_history",
  "worship_audit_events",
  "rooms_resource_units",
  "rooms_coordinator_appointments",
  "rooms_reservations",
  "rooms_reservation_allocations",
  "rooms_private_notes",
  "rooms_audit_events",
  "partner_contact_retention_jobs",
  "partner_ministry_dnc_blocks",
  "lv_zion_usage_snapshots",
  "partner_schema_migrations",
] as const;

export interface EncryptedBackupEnvelope {
  format: "lv-zion-backup";
  version: 1;
  createdAt: string;
  keyVersion: 1;
  iv: string;
  authTag: string;
  ciphertext: string;
  plaintextSha256: string;
}

export interface BackupPayload {
  format: "lv-zion-critical-data";
  version: 1;
  createdAt: string;
  databaseDialect: "sqlite" | "postgres";
  tables: Record<string, Array<Record<string, unknown>>>;
}

export function backupKey(): Buffer {
  const encoded = process.env.LV_ZION_BACKUP_ENCRYPTION_KEY_V1;
  if (!encoded) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("LV_ZION_BACKUP_ENCRYPTION_KEY_V1 is required.");
    }
    return createHash("sha256").update("lv-zion-local-backup-key").digest();
  }
  const value = Buffer.from(encoded, "base64");
  if (value.length !== 32) {
    throw new Error("LV_ZION_BACKUP_ENCRYPTION_KEY_V1 must decode to 32 bytes.");
  }
  return value;
}

export function encodeRowValue(value: unknown): unknown {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { $binary: Buffer.from(value).toString("base64") };
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(encodeRowValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
        key,
        encodeRowValue(nested),
      ]),
    );
  }
  return value;
}

export function encryptBackupPayload(payload: BackupPayload): EncryptedBackupEnvelope {
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", backupKey(), iv);
  cipher.setAAD(Buffer.from("lv-zion-backup:v1", "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    format: "lv-zion-backup",
    version: 1,
    createdAt: payload.createdAt,
    keyVersion: 1,
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    plaintextSha256: createHash("sha256").update(plaintext).digest("hex"),
  };
}

export function decryptBackupEnvelope(envelope: EncryptedBackupEnvelope): BackupPayload {
  if (
    envelope.format !== "lv-zion-backup" ||
    envelope.version !== 1 ||
    envelope.keyVersion !== 1
  ) {
    throw new Error("Unsupported LV Zion backup format.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    backupKey(),
    Buffer.from(envelope.iv, "base64"),
  );
  decipher.setAAD(Buffer.from("lv-zion-backup:v1", "utf8"));
  decipher.setAuthTag(Buffer.from(envelope.authTag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64")),
    decipher.final(),
  ]);
  const digest = createHash("sha256").update(plaintext).digest("hex");
  if (digest !== envelope.plaintextSha256) {
    throw new Error("LV Zion backup integrity check failed.");
  }
  return JSON.parse(plaintext.toString("utf8")) as BackupPayload;
}

function assertRestorableValue(value: unknown, path: string): void {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertRestorableValue(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") {
    throw new Error(`LV Zion backup contains an unsupported value at ${path}.`);
  }
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length === 1 && "$binary" in record) {
    if (
      typeof record.$binary !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        record.$binary,
      )
    ) {
      throw new Error(`LV Zion backup contains invalid binary data at ${path}.`);
    }
    return;
  }
  for (const [key, nested] of Object.entries(record)) {
    assertRestorableValue(nested, `${path}.${key}`);
  }
}

export function rehearseBackupRestore(
  envelope: EncryptedBackupEnvelope,
): { tableCount: number; rowCount: number } {
  const payload = decryptBackupEnvelope(envelope);
  if (
    payload.format !== "lv-zion-critical-data" ||
    payload.version !== 1 ||
    !Number.isFinite(Date.parse(payload.createdAt)) ||
    (payload.databaseDialect !== "postgres" && payload.databaseDialect !== "sqlite") ||
    !payload.tables ||
    typeof payload.tables !== "object" ||
    Array.isArray(payload.tables)
  ) {
    throw new Error("LV Zion backup payload cannot be restored.");
  }
  let rowCount = 0;
  for (const [table, rows] of Object.entries(payload.tables)) {
    if (!CRITICAL_TABLES.includes(table as (typeof CRITICAL_TABLES)[number])) {
      throw new Error("LV Zion backup contains an unexpected table.");
    }
    if (!Array.isArray(rows)) {
      throw new Error(`LV Zion backup table ${table} is invalid.`);
    }
    rows.forEach((row, index) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new Error(`LV Zion backup row ${table}[${index}] is invalid.`);
      }
      assertRestorableValue(row, `${table}[${index}]`);
    });
    rowCount += rows.length;
  }
  return { tableCount: Object.keys(payload.tables).length, rowCount };
}
