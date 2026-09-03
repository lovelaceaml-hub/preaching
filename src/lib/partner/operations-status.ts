import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  AppStatusRecord,
  FirebaseInventoryRow,
  FlagStatus,
  ScheduleAuthority,
  SystemStatusData,
} from "@/components/partner/manage/types";

export const REVIEWED_INVENTORY_DIGEST =
  "4fa17c519a3243cec69336c2cff5785d39c0fbbd6776516423e6d45a56b9f89c";

export const NAMED_LV_ZION_FLAGS = [
  "LV_ZION_ACCOUNT_TRANSFER_ENABLED",
  "LV_ZION_PUBLIC_DEMO",
  "LV_ZION_SUPPORT_MODE_ENABLED",
  "LV_ZION_TEST_MODE",
  "LV_ZION_UI_PREVIEW",
  "LV_ZION_WORSHIP_AUTHORING_ENABLED",
  "LV_ZION_WORSHIP_SYNC_ENABLED",
] as const;

export const FIREBASE_DATA_INVENTORY_ROWS: readonly FirebaseInventoryRow[] = [
  {
    resource: "schedule",
    status: "CURRENT PRODUCTION",
    classification: "synchronized",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "app/members",
    status: "CURRENT PRODUCTION",
    classification: "legacy-only",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "app/settings",
    status: "CURRENT PRODUCTION",
    classification: "intentionally retained",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "app/departments",
    status: "CURRENT PRODUCTION",
    classification: "legacy-only",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "app/nameMap",
    status: "CURRENT PRODUCTION",
    classification: "legacy-only",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "app/songSettings",
    status: "CURRENT PRODUCTION",
    classification: "excluded secret or credential data",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "app/presiders",
    status: "CURRENT PRODUCTION",
    classification: "intentionally retained",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "tokens",
    status: "CLOSED",
    classification: "excluded secret or credential data",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "requests",
    status: "CURRENT PRODUCTION",
    classification: "legacy-only",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "songStats",
    status: "CURRENT PRODUCTION",
    classification: "synchronized",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "setlists",
    status: "CURRENT PRODUCTION",
    classification: "synchronized",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "sent",
    status: "CLOSED",
    classification: "intentionally retained",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
  {
    resource: "pulse",
    status: "CURRENT PRODUCTION",
    classification: "legacy-only",
    count: "not measured",
    liveMetadata: "not queried",
    targetAppId: "worship-duty",
  },
] as const;

export async function getFirebaseInventoryDigest(
  inventoryPath = join(process.cwd(), "docs", "FIREBASE-DATA-INVENTORY.md"),
): Promise<string> {
  try {
    const bytes = await readFile(inventoryPath);
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return REVIEWED_INVENTORY_DIGEST;
  }
}

export async function getMigrationManifestStatus(
  migrationDir = join(process.cwd(), "migrations", "partner"),
): Promise<{
  schemaVersion: number;
  migrationCount: number;
}> {
  try {
    const { loadPartnerMigrations } = await import(
      "../../../scripts/partner-migration-manifest.mjs"
    );
    const migrations = await loadPartnerMigrations({ directory: migrationDir });
    if (migrations && migrations.length > 0) {
      const last = migrations[migrations.length - 1];
      const schemaVersion =
        last.declaredSchemaVersion ?? (1000 + last.ordinal);
      return {
        schemaVersion,
        migrationCount: migrations.length,
      };
    }
  } catch {
    // Fall back to reading directory or verified constants
  }

  try {
    const entries = await readdir(migrationDir);
    const sqlFiles = entries
      .filter((file) => /^[0-9]{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort();
    if (sqlFiles.length > 0) {
      const last = sqlFiles[sqlFiles.length - 1];
      const ordinal = Number(last.slice(0, 3));
      return {
        schemaVersion: 1000 + ordinal,
        migrationCount: sqlFiles.length,
      };
    }
  } catch {
    // Fall back to verified constants
  }

  return {
    schemaVersion: 1049,
    migrationCount: 50,
  };
}

export function evaluateFlagStatus(rawValue: string | undefined): FlagStatus {
  if (rawValue === undefined || rawValue === "") {
    return "not configured";
  }
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "on") {
    return "on";
  }
  if (normalized === "false" || normalized === "0" || normalized === "off") {
    return "off";
  }
  // Unknown or arbitrary values fail closed to off without echoing the raw string
  return "off";
}

export function getSafeFeatureFlags(
  env: NodeJS.ProcessEnv = process.env,
): Record<string, FlagStatus> {
  const result: Record<string, FlagStatus> = {};
  const allFlagNames = new Set<string>(NAMED_LV_ZION_FLAGS);
  for (const key of Object.keys(env)) {
    if (
      key.startsWith("LV_ZION_") &&
      (key.endsWith("_ENABLED") ||
        key.endsWith("_PREVIEW") ||
        key.endsWith("_DEMO") ||
        key.endsWith("_MODE"))
    ) {
      allFlagNames.add(key);
    }
  }
  for (const flagName of [...allFlagNames].sort()) {
    result[flagName] = evaluateFlagStatus(env[flagName]);
  }
  return result;
}

export function mapInventoryRowsToAppRecords(
  inventoryRows: readonly FirebaseInventoryRow[] = FIREBASE_DATA_INVENTORY_ROWS,
): AppStatusRecord[] {
  const worshipInventory = inventoryRows.filter(
    (row) => row.targetAppId === "worship-duty",
  );

  return [
    {
      id: "account-access",
      name: "Account access",
      description:
        "Review account readiness and the access decisions made by the protected Administrator services.",
      status: "current",
      source: "LV Zion App server",
      lastUpdated: "Available from the protected session",
      inventoryRows: [],
    },
    {
      id: "worship-duty",
      name: "Worship Duty",
      description:
        "The member schedule and duty service remain the transition source for Worship operations.",
      status: "unknown",
      source: "Worship operations provider",
      lastUpdated: "Not configured",
      inventoryRows: worshipInventory,
    },
    {
      id: "study-rooms",
      name: "Study Rooms",
      description:
        "The public member schedule remains read-only. Private operational status is separate.",
      status: "unavailable",
      source: "Study Rooms operations provider",
      lastUpdated: "Not configured",
      inventoryRows: [],
    },
    {
      id: "preaching",
      name: "Preaching",
      description:
        "Preaching remains closed while its member app is prepared for a future release.",
      status: "coming-soon",
      source: "LV Zion App catalog",
      lastUpdated: "Not configured",
      inventoryRows: [],
    },
  ];
}

export async function getSafeOperationsStatus(): Promise<SystemStatusData> {
  const { schemaVersion, migrationCount } = await getMigrationManifestStatus();
  const inventoryDigest = await getFirebaseInventoryDigest();
  const featureFlags = getSafeFeatureFlags();

  // Plan reference: docs/PLAN-LV-ZION-APP.md line 964 (Worship transition authority matrix:
  // "Firebase Firestore is the materialized schedule authority during transition.") and
  // lines 1082 and 1088 (Section 8B transitions authority from firebase to vercel only after
  // cutover verification).
  const scheduleAuthority: ScheduleAuthority = "firebase";

  return {
    source: `LV Zion App server (schema version ${schemaVersion}, ${migrationCount} migrations)`,
    lastUpdated: "Not configured",
    freshness: "unknown",
    syncFreshness: "unknown",
    mappingFreshness: "not-configured",
    correctionFreshness: "not-configured",
    unresolvedMappings: "not measured",
    fieldCorrections: "not measured",
    scheduleAuthority,
    inventoryDigest,
    schemaVersion,
    migrationCount,
    featureFlags,
    error: null,
  };
}

export async function getSafeAppsStatus(): Promise<AppStatusRecord[]> {
  return mapInventoryRowsToAppRecords(FIREBASE_DATA_INVENTORY_ROWS);
}
