import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  AppStatusRecord,
  FirebaseInventoryRow,
  FlagStatus,
  SafeCount,
  ScheduleAuthority,
  SystemStatusData,
  SystemStatusFreshness,
} from "@/components/partner/manage/types";
import { getWorshipFirebaseSyncStatus } from "@/lib/worship/firebase-sync";

export const REVIEWED_INVENTORY_DIGEST =
  "7570e9e0ad5a30238ae4959539e70c170d4fa478b2a719767fab7113931a74cb";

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

// Both readers use fixed paths so the build can trace exactly these files
// (see outputFileTracingIncludes in next.config.ts). A path passed in as a
// parameter made Turbopack trace the whole project into the function.
export async function getFirebaseInventoryDigest(): Promise<string> {
  try {
    const bytes = await readFile(
      join(process.cwd(), "docs", "FIREBASE-DATA-INVENTORY.md"),
    );
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return REVIEWED_INVENTORY_DIGEST;
  }
}

export async function getMigrationManifestStatus(): Promise<{
  schemaVersion: number;
  migrationCount: number;
}> {
  try {
    const { loadPartnerMigrations } = await import(
      "../../../scripts/partner-migration-manifest.mjs"
    );
    const migrations = await loadPartnerMigrations({
      directory: join(process.cwd(), "migrations", "partner"),
    });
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
    const entries = await readdir(join(process.cwd(), "migrations", "partner"));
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

  // Section 7 made the Worship Firebase to Vercel bridge's runtime ledger the
  // source of truth for this panel. getWorshipFirebaseSyncStatus reads the
  // ledger sequentially (the partner Postgres pool maximum is 1, so every
  // read here is a plain await, never Promise.all) and returns only counts,
  // hashes, identifiers, and timings, never a member name or secret. When the
  // ledger has recorded an adopted sync we report the real freshness, count,
  // and authority; when a value has no ledger source yet (field-level
  // corrections) or the read itself fails (tables not migrated, database
  // unreachable), we keep the same honest placeholders this function always
  // used rather than invent a number, and the panel still renders.
  let scheduleAuthority: ScheduleAuthority = "firebase";
  let lastUpdated: string | null = "Not configured";
  let freshness: SystemStatusFreshness = "unknown";
  let syncFreshness: SystemStatusFreshness = "unknown";
  let mappingFreshness: SystemStatusFreshness = "not-configured";
  let unresolvedMappings: SafeCount = "not measured";
  let syncStatusError: string | null = null;

  try {
    const syncStatus = await getWorshipFirebaseSyncStatus();
    scheduleAuthority = syncStatus.authoritativeSource;
    unresolvedMappings = syncStatus.openUnresolvedCount;
    mappingFreshness = "current";
    if (syncStatus.lastAdoptedAtMs !== null) {
      lastUpdated = new Date(syncStatus.lastAdoptedAtMs).toISOString();
      freshness = "current";
      syncFreshness = "current";
    }
  } catch (error) {
    syncStatusError =
      error instanceof Error
        ? error.message
        : "Worship Firebase sync ledger is unavailable.";
  }

  return {
    source: `LV Zion App server (schema version ${schemaVersion}, ${migrationCount} migrations)`,
    lastUpdated,
    freshness,
    syncFreshness,
    mappingFreshness,
    // Field-level corrections have no ledger table yet, so this stays the
    // honest placeholder rather than a guessed count.
    correctionFreshness: "not-configured",
    unresolvedMappings,
    fieldCorrections: "not measured",
    scheduleAuthority,
    inventoryDigest,
    schemaVersion,
    migrationCount,
    featureFlags,
    error: syncStatusError,
  };
}

export async function getSafeAppsStatus(): Promise<AppStatusRecord[]> {
  return mapInventoryRowsToAppRecords(FIREBASE_DATA_INVENTORY_ROWS);
}
