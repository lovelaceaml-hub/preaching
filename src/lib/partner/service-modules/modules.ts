import { newId } from "../crypto";
import { getPartnerDb, type PartnerSql } from "../db";
import { PartnerError, UNVERIFIED_MODULE_GRANT_ERROR, type PartnerActor } from "../types";
import {
  canActivateModuleCatalogEntry,
  DEFAULT_MODULE_CATALOG,
  APPROVED_MODULE_ICON_KEYS,
  isModuleCatalogKey,
  MODULE_CATALOG_KEYS,
  type ModuleCatalogEntry,
} from "../../module-access";
import {
  type Row,
  now,
  truthy,
  requiredId,
  mapModuleCatalogRow,
  activeModuleCatalog,
  moduleDenialsAvailable,
  audit,
  lockUserAuthority,
  requireAdmin,
} from "./shared";

type ModuleGrantView = {
  id: string;
  startedAt: string;
  grantReason: string | null;
};

type ModuleDenialView = {
  id: string;
  startedAt: string;
  denialReason: string | null;
};

function moduleDenialView(row: Row): ModuleDenialView {
  return {
    id: String(row.id),
    startedAt: String(row.started_at),
    denialReason: row.denial_reason ? String(row.denial_reason) : null,
  };
}

async function requireModuleGrantsTable(db: PartnerSql): Promise<void> {
  const relation = db.dialect === "postgres"
    ? await db.get<Row>("SELECT to_regclass('public.partner_module_grants') AS relation_name")
    : await db.get<Row>(
      "SELECT name AS relation_name FROM sqlite_master WHERE type = 'table' AND name = 'partner_module_grants'",
    );
  if (!relation?.relation_name) {
    throw new PartnerError(
      "module_grants_unavailable",
      "Member access controls are not available on this deployment yet.",
      503,
    );
  }
}

async function requireModuleCatalogTable(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "module_catalog_unavailable",
      "Module catalog administration requires PostgreSQL.",
      503,
    );
  }
  const relation = await db.get<Row>(
    "SELECT to_regclass('public.partner_module_catalog') AS relation_name",
  );
  if (!relation?.relation_name) {
    throw new PartnerError(
      "module_catalog_unavailable",
      "Module catalog is not available on this deployment yet.",
      503,
    );
  }
}

async function requireModuleDenialsTable(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "module_denials_unavailable",
      "Module denial administration requires PostgreSQL.",
      503,
    );
  }
  const relation = await db.get<Row>(
    "SELECT to_regclass('public.partner_module_denials') AS relation_name",
  );
  if (!relation?.relation_name) {
    throw new PartnerError(
      "module_denials_unavailable",
      "Module access controls are not available on this deployment yet.",
      503,
    );
  }
}

function moduleGrantView(row: Row): ModuleGrantView {
  return {
    id: String(row.id),
    startedAt: String(row.started_at),
    grantReason: row.grant_reason ? String(row.grant_reason) : null,
  };
}

async function databaseNow(db: PartnerSql): Promise<string> {
  const row = await db.get<Row>("SELECT CURRENT_TIMESTAMP AS current_timestamp");
  const value = row?.current_timestamp;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value) return value;
  throw new PartnerError("database_time_unavailable", "The database clock is unavailable.", 503);
}

export async function listModuleGrants(actor: PartnerActor) {
  requireAdmin(actor);
  const db = getPartnerDb();
  await requireModuleGrantsTable(db);
  const catalog = await activeModuleCatalog(db) ?? [...DEFAULT_MODULE_CATALOG];
  const denialsAvailable = await moduleDenialsAvailable(db);

  const emailColumns = db.dialect === "postgres"
    ? "p.email_masked, p.email_verified_at,"
    : "NULL AS email_masked,";
  const appAdminExpression = db.dialect === "postgres"
    ? `EXISTS (
          SELECT 1 FROM partner_global_role_appointments app_role
           WHERE app_role.user_id = p.id
             AND app_role.role = 'app_admin'
             AND app_role.ended_at IS NULL
        )`
    : "m.role = 'app_admin'";
  const profiles = await db.all<Row>(
    `SELECT p.id, p.display_name, ${emailColumns}
            m.role, m.age_group_id, m.group_id, m.unit_id,
            g.name AS group_name, u.name AS unit_name,
            ${appAdminExpression} AS is_app_admin
       FROM partner_profiles p
       LEFT JOIN partner_memberships m
         ON m.user_id = p.id AND m.active = 1
       LEFT JOIN partner_groups g ON g.id = m.group_id
       LEFT JOIN partner_units u ON u.id = m.unit_id
      WHERE p.active = 1 AND p.deleted_at IS NULL
      ORDER BY p.display_name, p.id`,
  );
  const grants = await db.all<Row>(
    `SELECT id, user_id, module, started_at, grant_reason
      FROM partner_module_grants
      WHERE started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
      ORDER BY started_at, id`,
  );
  const denials = denialsAvailable
    ? await db.all<Row>(
      `SELECT id, user_id, module, started_at, denial_reason
         FROM partner_module_denials
        WHERE started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        ORDER BY started_at, id`,
    )
    : [];
  const catalogByKey = new Map(catalog.map((entry) => [entry.key, entry]));
  const emptyGrantSlots = (): Record<string, ModuleGrantView | null> => {
    const slots: Record<string, ModuleGrantView | null> = {};
    for (const entry of catalog) slots[entry.key] = null;
    return slots;
  };
  const grantsByUser = new Map<string, Record<string, ModuleGrantView | null>>();
  const denialsByUser = new Map<string, Record<string, ModuleDenialView | null>>();
  for (const grant of grants) {
    const userId = String(grant.user_id);
    const moduleName = grant.module;
    if (!isModuleCatalogKey(moduleName)) continue;
    if (!catalogByKey.has(moduleName)) continue;
    const current = grantsByUser.get(userId) ?? emptyGrantSlots();
    current[moduleName] = moduleGrantView(grant);
    grantsByUser.set(userId, current);
  }
  for (const denial of denials) {
    const userId = String(denial.user_id);
    const moduleName = denial.module;
    if (!isModuleCatalogKey(moduleName) || !catalogByKey.has(moduleName)) continue;
    const current = denialsByUser.get(userId) ?? {};
    current[moduleName] = moduleDenialView(denial);
    denialsByUser.set(userId, current);
  }

  return {
    viewerUserId: actor.user.id,
    members: profiles.map((profile) => {
      const isAppAdmin = truthy(profile.is_app_admin);
      const role = isAppAdmin ? "app_admin" : profile.role ? String(profile.role) : null;
      const groupName = profile.group_name ? String(profile.group_name) : null;
      const unitName = profile.unit_name ? String(profile.unit_name) : null;
      const access = grantsByUser.get(String(profile.id)) ?? emptyGrantSlots();
      const denial = denialsByUser.get(String(profile.id)) ?? {};
      return {
        id: String(profile.id),
        displayName: String(profile.display_name),
        role,
        placementLabel: groupName
          ? `${groupName}${unitName ? ` · ${unitName}` : ""}`
          : "No roster placement",
        isAppAdmin,
        emailMasked: profile.email_masked ? String(profile.email_masked) : null,
        // The legacy SQLite schema predates open email registration and has no
        // email columns. Those accounts are compatibility-verified.
        emailVerified: db.dialect === "sqlite" || Boolean(profile.email_verified_at),
        grants: access,
        denials: Object.fromEntries(
          catalog.map((entry) => [entry.key, denial[entry.key] ?? null]),
        ),
      };
    }),
    modules: catalog.map((entry) => ({
      ...entry,
      canActivate: canActivateModuleCatalogEntry(entry),
    })),
  };
}

async function setLegacyModuleGrantDuringCatalogMigration(
  db: PartnerSql,
  actor: PartnerActor,
  input: { userId: string; moduleName: string; enabled: boolean; reason: string },
) {
  if (input.moduleName !== "worship" && input.moduleName !== "rooms") {
    throw new PartnerError("module_not_found", "That module is not available before the catalog migration.", 404);
  }
  return db.transaction(async (tx) => {
    await lockUserAuthority(tx, input.userId);
    // Legacy SQLite has no email verification column, so verified-only enforcement is PostgreSQL.
    const profile = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT id, email_verified_at FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL FOR UPDATE`
        : `SELECT id FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
      [input.userId],
    );
    if (!profile) throw new PartnerError("not_found", "Resource not found.", 404);
    if (input.enabled && tx.dialect === "postgres" && !profile.email_verified_at) {
      throw new PartnerError(
        UNVERIFIED_MODULE_GRANT_ERROR.code,
        UNVERIFIED_MODULE_GRANT_ERROR.message,
        UNVERIFIED_MODULE_GRANT_ERROR.status,
      );
    }
    const current = await tx.get<Row>(
      `SELECT id, user_id, module, started_at, grant_reason
         FROM partner_module_grants
        WHERE user_id = ? AND module = ?
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [input.userId, input.moduleName],
    );
    if (input.enabled && current) {
      return {
        userId: input.userId,
        module: input.moduleName,
        enabled: true,
        changed: false,
        grant: moduleGrantView(current),
        denial: null,
        suppressedSources: [],
      };
    }
    if (!input.enabled && !current) {
      return {
        userId: input.userId,
        module: input.moduleName,
        enabled: false,
        changed: false,
        grant: null,
        denial: null,
        suppressedSources: [],
      };
    }
    const authorityTime = await databaseNow(tx);
    if (input.enabled) {
      const grantId = newId("mgt");
      await tx.run(
        `INSERT INTO partner_module_grants
          (id, user_id, module, started_at, granted_by_user_id, grant_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [grantId, input.userId, input.moduleName, authorityTime, actor.user.id, input.reason, authorityTime],
      );
      await audit(tx, actor.user.id, null, "module_grant.grant", "module_grant", grantId, null, {
        userId: input.userId,
        module: input.moduleName,
        startedAt: authorityTime,
        reason: input.reason,
        migrationCompatibility: true,
      });
      return {
        userId: input.userId,
        module: input.moduleName,
        enabled: true,
        changed: true,
        grant: { id: grantId, startedAt: authorityTime, grantReason: input.reason },
        denial: null,
        suppressedSources: [],
      };
    }
    const ended = await tx.run(
      `UPDATE partner_module_grants
          SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?
        WHERE id = ? AND ended_at IS NULL`,
      [authorityTime, actor.user.id, input.reason, current?.id],
    );
    if (ended.changes !== 1) {
      throw new PartnerError("stale_module_grant", "This access changed. Refresh and try again.", 409);
    }
    await audit(tx, actor.user.id, null, "module_grant.end", "module_grant", String(current?.id), {
      userId: input.userId,
      module: input.moduleName,
      startedAt: current?.started_at,
      reason: current?.grant_reason ?? null,
    }, {
      userId: input.userId,
      module: input.moduleName,
      endedAt: authorityTime,
      reason: input.reason,
      migrationCompatibility: true,
    });
    return {
      userId: input.userId,
      module: input.moduleName,
      enabled: false,
      changed: true,
      grant: null,
      denial: null,
      suppressedSources: ["direct_grant"],
    };
  });
}

export async function setModuleGrant(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const userId = requiredId(input.userId, "person");
  const moduleName = typeof input.module === "string" ? input.module : "";
  const enabled = input.enabled;
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  if (!isModuleCatalogKey(moduleName) || typeof enabled !== "boolean" || reason.length < 2) {
    throw new PartnerError(
      "invalid_request",
      "Choose a catalog module and record why the access is changing.",
    );
  }

  const db = getPartnerDb();
  await requireModuleGrantsTable(db);
  const catalog = await activeModuleCatalog(db);
  if (!catalog) {
    return setLegacyModuleGrantDuringCatalogMigration(db, actor, {
      userId,
      moduleName,
      enabled,
      reason,
    });
  }
  await requireModuleDenialsTable(db);
  return db.transaction(async (tx) => {
    await lockUserAuthority(tx, userId);
    // Legacy SQLite has no email verification column, so verified-only enforcement is PostgreSQL.
    const profile = await tx.get<Row>(
      tx.dialect === "postgres"
        ? `SELECT id, email_verified_at FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL FOR UPDATE`
        : `SELECT id FROM partner_profiles
            WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
      [userId],
    );
    if (!profile) throw new PartnerError("not_found", "Resource not found.", 404);
    const catalogRow = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog
        WHERE module_key = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [moduleName],
    );
    if (!catalogRow) {
      throw new PartnerError("module_not_found", "That module is not in the catalog.", 404);
    }
    const catalogEntry = mapModuleCatalogRow(catalogRow);
    if (enabled && !canActivateModuleCatalogEntry(catalogEntry)) {
      throw new PartnerError(
        "module_not_active",
        "That module is not available for private access.",
        409,
      );
    }
    if (enabled && tx.dialect === "postgres" && !profile.email_verified_at) {
      throw new PartnerError(
        UNVERIFIED_MODULE_GRANT_ERROR.code,
        UNVERIFIED_MODULE_GRANT_ERROR.message,
        UNVERIFIED_MODULE_GRANT_ERROR.status,
      );
    }
    const authorityTime = await databaseNow(tx);

    const current = await tx.get<Row>(
      `SELECT id, user_id, module, started_at, grant_reason
         FROM partner_module_grants
         WHERE user_id = ? AND module = ?
           AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [userId, moduleName],
    );
    const currentDenial = await tx.get<Row>(
      `SELECT id, user_id, module, started_at, denial_reason
         FROM partner_module_denials
        WHERE user_id = ? AND module = ?
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [userId, moduleName],
    );

    if (enabled) {
      let changed = false;
      let grant = current ? moduleGrantView(current) : null;
      if (!current) {
        const grantId = newId("mgt");
        const startedAt = authorityTime;
        await tx.run(
          `INSERT INTO partner_module_grants
            (id, user_id, module, started_at, granted_by_user_id, grant_reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [grantId, userId, moduleName, startedAt, actor.user.id, reason, startedAt],
        );
        grant = { id: grantId, startedAt, grantReason: reason };
        changed = true;
        await audit(tx, actor.user.id, null, "module_grant.grant", "module_grant", grantId, null, {
          userId,
          module: moduleName,
          startedAt,
          reason,
        });
      }
      if (currentDenial) {
        const endedAt = authorityTime;
        const cleared = await tx.run(
          `UPDATE partner_module_denials
              SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?, updated_at = ?
            WHERE id = ? AND ended_at IS NULL`,
          [endedAt, actor.user.id, reason, endedAt, currentDenial.id],
        );
        if (cleared.changes !== 1) {
          throw new PartnerError("stale_module_denial", "This access changed. Refresh and try again.", 409);
        }
        changed = true;
        await audit(
          tx,
          actor.user.id,
          null,
          "module_denial.clear",
          "module_denial",
          String(currentDenial.id),
          { userId, module: moduleName, denialReason: currentDenial.denial_reason ?? null },
          { userId, module: moduleName, endedAt, reason },
        );
      }
      return {
        userId,
        module: moduleName,
        enabled: true,
        changed,
        grant,
        denial: null,
        suppressedSources: [],
      };
    }

    const appAdminSource = await tx.get<Row>(
      `SELECT 1 AS present
         FROM partner_global_role_appointments
        WHERE user_id = ? AND role = 'app_admin'
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
        LIMIT 1`,
      [userId],
    );
    const worshipMembershipSource = moduleName === "worship"
      ? await tx.get<Row>(
        `SELECT 1 AS present
           FROM worship_department_memberships
          WHERE user_id = ?
            AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL
          LIMIT 1`,
        [userId],
      )
      : undefined;
    const suppressedSources: string[] = [];
    if (appAdminSource) suppressedSources.push("administrator");
    if (current) suppressedSources.push("direct_grant");
    if (worshipMembershipSource) suppressedSources.push("worship_department_membership");

    let changed = false;
    const endedAt = authorityTime;
    if (current) {
      const ended = await tx.run(
        `UPDATE partner_module_grants
            SET ended_at = ?, ended_by_user_id = ?, ending_reason = ?
          WHERE id = ? AND ended_at IS NULL`,
        [endedAt, actor.user.id, reason, current.id],
      );
      if (ended.changes !== 1) {
        throw new PartnerError("stale_module_grant", "This access changed. Refresh and try again.", 409);
      }
      changed = true;
      await audit(tx, actor.user.id, null, "module_grant.end", "module_grant", String(current.id), {
        userId,
        module: moduleName,
        startedAt: current.started_at,
        reason: current.grant_reason ?? null,
      }, {
        userId,
        module: moduleName,
        endedAt,
        reason,
      });
    }

    let denial: ModuleDenialView;
    if (currentDenial) {
      const updated = await tx.run(
        `UPDATE partner_module_denials
            SET denied_by_user_id = ?, denial_reason = ?, updated_at = ?
          WHERE id = ? AND ended_at IS NULL`,
        [actor.user.id, reason, endedAt, currentDenial.id],
      );
      if (updated.changes !== 1) {
        throw new PartnerError("stale_module_denial", "This access changed. Refresh and try again.", 409);
      }
      denial = {
        id: String(currentDenial.id),
        startedAt: String(currentDenial.started_at),
        denialReason: reason,
      };
      changed = true;
      await audit(
        tx,
        actor.user.id,
        null,
        "module_denial.update",
        "module_denial",
        String(currentDenial.id),
        { userId, module: moduleName, denialReason: currentDenial.denial_reason ?? null },
        { userId, module: moduleName, denialReason: reason },
      );
    } else {
      const denialId = newId("mdn");
      await tx.run(
        `INSERT INTO partner_module_denials
          (id, user_id, module, started_at, denied_by_user_id, denial_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [denialId, userId, moduleName, endedAt, actor.user.id, reason, endedAt, endedAt],
      );
      denial = { id: denialId, startedAt: endedAt, denialReason: reason };
      changed = true;
      await audit(tx, actor.user.id, null, "module_denial.create", "module_denial", denialId, null, {
        userId,
        module: moduleName,
        startedAt: endedAt,
        reason,
      });
    }
    return {
      userId,
      module: moduleName,
      enabled: false,
      changed,
      grant: null,
      denial,
      suppressedSources,
    };
  });
}

function moduleCatalogKey(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(value)) {
    throw new PartnerError("invalid_request", "Module key must use lowercase letters, numbers, and underscores.");
  }
  return value;
}

function moduleCatalogText(value: unknown, label: string, minimum: number, maximum: number): string {
  if (typeof value !== "string") {
    throw new PartnerError("invalid_request", `${label} is required.`);
  }
  const text = value.trim();
  if (text.length < minimum || text.length > maximum) {
    throw new PartnerError("invalid_request", `${label} must be between ${minimum} and ${maximum} characters.`);
  }
  return text;
}

function moduleCatalogIconKey(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const iconKey = moduleCatalogText(value, "Module icon key", 1, 80);
  if (!(APPROVED_MODULE_ICON_KEYS as readonly string[]).includes(iconKey)) {
    throw new PartnerError("invalid_request", "Choose an approved module icon.");
  }
  return iconKey;
}

function moduleCatalogRoute(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (
    typeof value !== "string" ||
    value.length > 200 ||
    !/^\/(?!\/)[A-Za-z0-9_./-]*$/.test(value)
  ) {
    throw new PartnerError("invalid_request", "Module route must be a local path.");
  }
  return value;
}

function moduleCatalogStatus(value: unknown, fallback: "active" | "coming_soon" | "archived" = "coming_soon") {
  if (value === undefined) return fallback;
  if (value !== "active" && value !== "coming_soon" && value !== "archived") {
    throw new PartnerError("invalid_request", "Choose active, coming soon, or archived for the module status.");
  }
  return value;
}

function moduleCatalogAccessPolicy(value: unknown, fallback: "private" | "public" = "private") {
  if (value === undefined) return fallback;
  if (value !== "private" && value !== "public") {
    throw new PartnerError("invalid_request", "Choose private or public for the module access policy.");
  }
  return value;
}

function moduleCatalogSortOrder(value: unknown, fallback = 0): number {
  if (value === undefined) return fallback;
  const sortOrder = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100_000) {
    throw new PartnerError("invalid_request", "Module order must be a whole number from 0 to 100000.");
  }
  return sortOrder;
}

function moduleCatalogResponse(entry: ModuleCatalogEntry) {
  return { ...entry, canActivate: canActivateModuleCatalogEntry(entry) };
}

export async function listModuleCatalog(actor: PartnerActor) {
  requireAdmin(actor);
  const db = getPartnerDb();
  await requireModuleCatalogTable(db);
  const rows = await db.all<Row>(
    `SELECT module_key, display_name, description, route, icon_key, status,
            access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
       FROM partner_module_catalog
      ORDER BY sort_order, module_key`,
  );
  return {
    viewerUserId: actor.user.id,
    modules: rows.map(mapModuleCatalogRow).map(moduleCatalogResponse),
  };
}

export async function createModuleCatalogEntry(actor: PartnerActor, input: Row) {
  requireAdmin(actor);
  const key = moduleCatalogKey(input.moduleKey ?? input.key);
  const displayName = moduleCatalogText(input.displayName ?? input.name, "Module name", 2, 120);
  const description = moduleCatalogText(input.description ?? "", "Module description", 0, 500);
  const route = moduleCatalogRoute(input.route ?? input.internalRoute);
  const iconKey = moduleCatalogIconKey(input.iconKey);
  const status = moduleCatalogStatus(input.status);
  const accessPolicy = moduleCatalogAccessPolicy(input.accessPolicy);
  const sortOrder = moduleCatalogSortOrder(input.sortOrder ?? input.order);
  const proposed = {
    key,
    displayName,
    description,
    route,
    iconKey,
    status,
    accessPolicy,
    sortOrder,
  };
  if (
    status === "active" &&
    (MODULE_CATALOG_KEYS as readonly string[]).includes(key) &&
    !canActivateModuleCatalogEntry(proposed)
  ) {
    throw new PartnerError(
      "module_route_unavailable",
      "An active module must use its exact registered private route.",
      409,
    );
  }
  const db = getPartnerDb();
  await requireModuleCatalogTable(db);
  return db.transaction(async (tx) => {
    const existing = await tx.get<Row>(
      `SELECT module_key FROM partner_module_catalog
        WHERE module_key = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [key],
    );
    if (existing) throw new PartnerError("duplicate_module", "That module key already exists.", 409);
    const createdAt = now();
    try {
      await tx.run(
        `INSERT INTO partner_module_catalog
          (module_key, display_name, description, route, icon_key, status,
           access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          key,
          displayName,
          description,
          route,
          iconKey,
          status,
          accessPolicy,
          sortOrder,
          createdAt,
          createdAt,
          status === "archived" ? createdAt : null,
          status === "archived" ? "coming_soon" : null,
        ],
      );
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
      const constraint = typeof error === "object" && error !== null && "constraint" in error
        ? String((error as { constraint?: unknown }).constraint)
        : "";
      if (code === "23505" || constraint === "partner_module_catalog_pkey") {
        throw new PartnerError("duplicate_module", "That module key already exists.", 409);
      }
      throw error;
    }
    await audit(tx, actor.user.id, null, "module_catalog.create", "module_catalog", key, null, {
      key,
      status,
      route,
    });
    const row = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog WHERE module_key = ?`,
      [key],
    );
    if (!row) throw new PartnerError("internal_error", "The module could not be read after creation.", 500);
    return moduleCatalogResponse(mapModuleCatalogRow(row));
  });
}

export async function updateModuleCatalogEntry(
  actor: PartnerActor,
  input: Row,
  options: { restoreArchivedState?: boolean } = {},
) {
  requireAdmin(actor);
  if (
    typeof input.key === "string" &&
    typeof input.moduleKey === "string" &&
    input.key !== input.moduleKey
  ) {
    throw new PartnerError("immutable_module_key", "Module keys cannot be changed.", 409);
  }
  const key = moduleCatalogKey(input.key ?? input.moduleKey);
  const db = getPartnerDb();
  await requireModuleCatalogTable(db);
  return db.transaction(async (tx) => {
    const currentRow = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog
        WHERE module_key = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [key],
    );
    if (!currentRow) throw new PartnerError("module_not_found", "That module is not in the catalog.", 404);
    const current = mapModuleCatalogRow(currentRow);
    const has = (name: string) => Object.prototype.hasOwnProperty.call(input, name);
    const nextDisplayName = has("displayName") || has("name")
      ? moduleCatalogText(input.displayName ?? input.name, "Module name", 2, 120)
      : current.displayName;
    const nextDescription = has("description")
      ? moduleCatalogText(input.description, "Module description", 0, 500)
      : current.description;
    const nextRoute = has("route") || has("internalRoute")
      ? moduleCatalogRoute(input.route ?? input.internalRoute)
      : current.route;
    const nextIconKey = has("iconKey")
      ? moduleCatalogIconKey(input.iconKey)
      : current.iconKey;
    const nextStatus = options.restoreArchivedState
      ? current.status === "archived"
        ? current.preArchiveStatus ?? "coming_soon"
        : current.status
      : has("status")
        ? moduleCatalogStatus(input.status, current.status)
        : current.status;
    const nextAccessPolicy = has("accessPolicy")
      ? moduleCatalogAccessPolicy(input.accessPolicy, current.accessPolicy)
      : current.accessPolicy;
    const nextSortOrder = has("sortOrder") || has("order")
      ? moduleCatalogSortOrder(input.sortOrder ?? input.order, current.sortOrder)
      : current.sortOrder;
    const isProtectedBuiltInModule = (MODULE_CATALOG_KEYS as readonly string[]).includes(key);
    if (nextStatus === "active" && isProtectedBuiltInModule && !canActivateModuleCatalogEntry({
      ...current,
      route: nextRoute,
      status: nextStatus,
      accessPolicy: nextAccessPolicy,
    })) {
      throw new PartnerError(
        "module_route_unavailable",
        "An active module must use its exact registered private route.",
        409,
      );
    }
    const updatedAt = now();
    const nextPreArchiveStatus = nextStatus === "archived"
      ? current.status === "archived"
        ? current.preArchiveStatus ?? "coming_soon"
        : current.status
      : null;
    await tx.run(
      `UPDATE partner_module_catalog
          SET display_name = ?, description = ?, route = ?, icon_key = ?, status = ?,
              access_policy = ?, sort_order = ?, updated_at = ?, archived_at = ?,
              pre_archive_status = ?
        WHERE module_key = ?`,
      [
        nextDisplayName,
        nextDescription,
        nextRoute,
        nextIconKey,
        nextStatus,
        nextAccessPolicy,
        nextSortOrder,
        updatedAt,
        nextStatus === "archived" ? (current.archivedAt ?? updatedAt) : null,
        nextPreArchiveStatus,
        key,
      ],
    );
    await audit(tx, actor.user.id, null, "module_catalog.update", "module_catalog", key, {
      status: current.status,
      route: current.route,
    }, {
      status: nextStatus,
      route: nextRoute,
    });
    const row = await tx.get<Row>(
      `SELECT module_key, display_name, description, route, icon_key, status,
              access_policy, sort_order, created_at, updated_at, archived_at, pre_archive_status
         FROM partner_module_catalog WHERE module_key = ?`,
      [key],
    );
    if (!row) throw new PartnerError("internal_error", "The module could not be read after update.", 500);
    return moduleCatalogResponse(mapModuleCatalogRow(row));
  });
}

export async function archiveModule(actor: PartnerActor, input: Row) {
  return updateModuleCatalogEntry(actor, {
    key: input.key ?? input.moduleKey,
    status: "archived",
  });
}

export async function restoreModule(actor: PartnerActor, input: Row) {
  return updateModuleCatalogEntry(actor, {
    key: input.key ?? input.moduleKey,
  }, { restoreArchivedState: true });
}
