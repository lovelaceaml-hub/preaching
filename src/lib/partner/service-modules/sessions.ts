import { hashSecret, newId, newOpaqueToken } from "../crypto";
import { getPartnerDb, type PartnerSql } from "../db";
import { sessionLifetimeFor } from "../auth-policy";
import { derivePartnerCapabilities, type AuthorizationSnapshot } from "../capabilities";
import { cleanMemberTitle, normalizeLoginName } from "../titles";
import { validateUsername } from "../usernames";
import { isCompanionPilotAgeGroup } from "../companion-access";
import {
  PartnerError,
  type PartnerActor,
  type PartnerMembership,
  type PartnerProfile,
} from "../types";
import { PRIVATE_PILOT_SESSION_ID } from "../private-pilot";
import {
  DEFAULT_MODULE_CATALOG,
  deriveModuleAccessDecisions,
  deriveModuleAccess,
  type ModuleCatalogEntry,
} from "../../module-access";
import {
  type Row,
  now,
  truthy,
  cleanName,
  mapMembership,
  activeWorshipDepartmentRoles,
  activeModuleGrants,
  activeModuleCatalog,
  moduleDenialsAvailable,
  createRestrictedEnrollment,
  audit,
  compactNameWithinAgeGroup,
} from "./shared";

function mapProfile(row: Row): PartnerProfile {
  const lifecycleState = row.lifecycle_state === "operational" ||
    row.lifecycle_state === "suspended" ||
    row.lifecycle_state === "deletion_review" ||
    row.lifecycle_state === "deactivated"
    ? row.lifecycle_state
    : "operational";
  return {
    id: String(row.id),
    displayName: String(row.display_name),
    username: row.username ? String(row.username) : null,
    memberTitle: cleanMemberTitle(row.member_title, false),
    language: row.language === "es" ? "es" : "en",
    active: truthy(row.active),
    lifecycleState,
    lifecycleVersion: Number.isFinite(Number(row.lifecycle_version))
      ? Number(row.lifecycle_version)
      : 1,
    accountRevision: Number.isFinite(Number(row.account_revision))
      ? Number(row.account_revision)
      : 1,
    authGeneration: Number.isFinite(Number(row.auth_generation))
      ? Number(row.auth_generation)
      : 1,
    transferInProgress: truthy(row.transfer_in_progress),
    transferRevision: Number.isFinite(Number(row.transfer_revision))
      ? Number(row.transfer_revision)
      : 1,
  };
}

export async function actorDto(actor: PartnerActor) {
  const primaryAgeGroupId = actor.memberships.find(
    (membership) => membership.active && membership.ageGroupId,
  )?.ageGroupId;
  const companionEnabled = isCompanionPilotAgeGroup(primaryAgeGroupId);
  const compactDisplayName = primaryAgeGroupId
    ? await compactNameWithinAgeGroup(
      getPartnerDb(),
      actor.user.id,
      primaryAgeGroupId,
      actor.user.displayName,
    )
    : actor.user.displayName.trim().split(/\s+/)[0] || actor.user.displayName;
  return {
    user: {
      ...actor.user,
      compactDisplayName,
    },
    memberships: actor.memberships.map((membership) => ({
      id: membership.id,
      role: membership.role,
      ageGroupId: membership.ageGroupId,
      groupId: membership.groupId,
      unitId: membership.unitId,
    })),
    globalRoles: actor.capabilities.activeGlobalRoles.map((role) => ({
      id: role.id,
      role: role.role,
      supervisingOverseerAppointmentId: role.supervisingOverseerAppointmentId,
    })),
    scopes: {
      isAppAdmin: actor.isAppAdmin,
      modules: actor.modules,
      moduleDecisions: Object.fromEntries(
        Object.entries(actor.moduleDecisions ?? {})
          .filter(([key, decision]) => actor.isAppAdmin || key === "worship" || key === "rooms" || decision.granted)
          .map(([key, decision]) => [key, {
            key,
            granted: decision.granted,
            canActivate: decision.canActivate,
            status: decision.status,
          }]),
      ),
      ageGroupIds: actor.ageGroupIds,
      managedGroupIds: actor.managedGroupIds,
      managedUnitIds: actor.managedUnitIds,
      companionEnabled,
      companionAgeGroupId: companionEnabled ? primaryAgeGroupId : null,
      privatePilotAutoAdmin: actor.sessionId === PRIVATE_PILOT_SESSION_ID,
      canPublishAgeGroupIds: actor.capabilities.publish.all
        ? ["*"]
        : actor.capabilities.publish.ageGroupIds,
      canScheduleAgeGroupIds: actor.capabilities.scheduleDrafts.all
        ? ["*"]
        : actor.capabilities.scheduleDrafts.ageGroupIds,
    },
  };
}

function legacyAuthorizationSnapshot(
  userId: string,
  memberships: PartnerMembership[],
): AuthorizationSnapshot {
  const active = memberships.filter((membership) => membership.active);
  const placementMembership = active.find((membership) => membership.ageGroupId && membership.groupId);
  return {
    userId,
    rosterPlacements: placementMembership
      ? [{
        id: `legacy-${placementMembership.id}`,
        userId,
        ageGroupId: placementMembership.ageGroupId as string,
        groupId: placementMembership.groupId as string,
        unitId: placementMembership.unitId,
        startedAt: "1970-01-01T00:00:00.000Z",
        endedAt: null,
      }]
      : [],
    scopedRoles: active.flatMap((membership) =>
      membership.role === "group_leader" || membership.role === "unit_leader"
        ? [{
          id: `legacy-role-${membership.id}`,
          userId,
          role: membership.role,
          ageGroupId: membership.ageGroupId as string,
          groupId: membership.groupId as string,
          unitId: membership.unitId,
          startedAt: "1970-01-01T00:00:00.000Z",
          endedAt: null,
        }]
        : []),
    globalRoles: active.flatMap((membership) =>
      membership.role === "app_admin"
        ? [{
          id: `legacy-global-${membership.id}`,
          userId,
          role: "app_admin" as const,
          supervisingOverseerAppointmentId: null,
          supervisionActive: true,
          startedAt: "1970-01-01T00:00:00.000Z",
          endedAt: null,
        }]
        : []),
  };
}

async function canonicalAuthorizationSnapshot(
  db: PartnerSql,
  userId: string,
): Promise<AuthorizationSnapshot> {
  const rosterPlacements = await db.all<Row>(
    `SELECT id, user_id, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_roster_placements WHERE user_id = ?`,
    [userId],
  );
  const scopedRoles = await db.all<Row>(
    `SELECT id, user_id, role, age_group_id, group_id, unit_id, started_at, ended_at
       FROM partner_scoped_role_appointments WHERE user_id = ?`,
    [userId],
  );
  const globalRoles = await db.all<Row>(
    `SELECT appointment.id, appointment.user_id, appointment.role,
            appointment.supervising_overseer_appointment_id,
            appointment.started_at, appointment.ended_at,
            CASE
              WHEN appointment.role <> 'assistant_overseer' THEN TRUE
              WHEN supervisor.id IS NOT NULL AND supervisor.ended_at IS NULL THEN TRUE
              ELSE FALSE
            END AS supervision_active
       FROM partner_global_role_appointments appointment
       LEFT JOIN partner_global_role_appointments supervisor
         ON supervisor.id = appointment.supervising_overseer_appointment_id
      WHERE appointment.user_id = ?`,
    [userId],
  );
  return {
    userId,
    rosterPlacements: rosterPlacements.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      ageGroupId: String(row.age_group_id),
      groupId: String(row.group_id),
      unitId: row.unit_id ? String(row.unit_id) : null,
      startedAt: new Date(String(row.started_at)).toISOString(),
      endedAt: row.ended_at ? new Date(String(row.ended_at)).toISOString() : null,
    })),
    scopedRoles: scopedRoles.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      role: row.role as "group_leader" | "unit_leader",
      ageGroupId: String(row.age_group_id),
      groupId: String(row.group_id),
      unitId: row.unit_id ? String(row.unit_id) : null,
      startedAt: new Date(String(row.started_at)).toISOString(),
      endedAt: row.ended_at ? new Date(String(row.ended_at)).toISOString() : null,
    })),
    globalRoles: globalRoles.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      role: row.role as "app_admin" | "overseer" | "assistant_overseer",
      supervisingOverseerAppointmentId: row.supervising_overseer_appointment_id
        ? String(row.supervising_overseer_appointment_id)
        : null,
      supervisionActive: truthy(row.supervision_active),
      startedAt: new Date(String(row.started_at)).toISOString(),
      endedAt: row.ended_at ? new Date(String(row.ended_at)).toISOString() : null,
    })),
  };
}

/**
 * Values a caller has already read for this same user in this same call.
 * `actorFromSessionToken` needs the snapshot and the worship roles to decide
 * the session lifetime before it can build the actor; without this hand-off
 * the actor build repeats all five of those queries on every server render.
 * Only reused on the postgres path — sqlite derives its snapshot from the
 * memberships row instead.
 */
type PrecomputedActorAuthorization = {
  snapshot?: AuthorizationSnapshot;
  worshipRoles?: Array<"coordinator" | "member">;
};

async function buildActor(
  db: PartnerSql,
  profile: Row,
  sessionId: string,
  precomputed: PrecomputedActorAuthorization = {},
): Promise<PartnerActor | null> {
  const userId = String(profile.id);
  const memberships = (
    await db.all<Row>("SELECT * FROM partner_memberships WHERE user_id = ? AND active = 1", [userId])
  ).map(mapMembership);
  const snapshot = db.dialect === "postgres"
    ? precomputed.snapshot ?? await canonicalAuthorizationSnapshot(db, userId)
    : legacyAuthorizationSnapshot(userId, memberships);
  const capabilities = derivePartnerCapabilities(snapshot, now());
  const hasWorshipMembership =
    db.dialect === "postgres"
      ? (precomputed.worshipRoles ?? await activeWorshipDepartmentRoles(db, userId)).length > 0
      : false;
  const moduleCatalog = await activeModuleCatalog(db);
  const activeGrantedModules = await activeModuleGrants(db, userId);
  const activeDeniedModules = await activeModuleDenials(db, userId);
  const isAppAdmin = capabilities.canManageAllOrganization;
  // Open sign-up (2026-08-07): an account with no membership, no role, and no
  // worship row is still a signed-in account — returning null here used to
  // sign brand-new accounts straight back out. Its available apps are decided
  // by the derived module grants above.
  return {
    sessionId,
    sessionExpiresAt: profile.absolute_expires_at
      ? String(profile.absolute_expires_at)
      : profile.expires_at
        ? String(profile.expires_at)
        : undefined,
    sessionRenewedAt: profile.renewed_at
      ? String(profile.renewed_at)
      : profile.session_created_at
        ? String(profile.session_created_at)
        : undefined,
    user: mapProfile(profile),
    memberships,
    modules: deriveModuleAccess({
      isAppAdmin,
      hasWorshipDepartmentMembership: hasWorshipMembership,
      activeGrantedModules,
      activeDeniedModules,
      catalog: moduleCatalog ?? DEFAULT_MODULE_CATALOG,
    }),
    moduleDecisions: deriveModuleAccessDecisions({
      isAppAdmin,
      hasWorshipDepartmentMembership: hasWorshipMembership,
      activeGrantedModules,
      activeDeniedModules,
      catalog: moduleCatalog ?? DEFAULT_MODULE_CATALOG,
    }),
    isAppAdmin,
    ageGroupIds: capabilities.activeRosterPlacement
      ? [capabilities.activeRosterPlacement.ageGroupId]
      : [],
    managedGroupIds: [...capabilities.manageUnitsInGroupIds],
    managedUnitIds: [...capabilities.inviteIntoUnitIds],
    capabilities,
  };
}

/**
 * Member-home callers receive the live ordering and status when the catalog is
 * present. The seeded catalog keeps the pre-migration deployment readable,
 * while executable routes still come only from the source registry.
 */
export async function loadMemberHomeCatalog(): Promise<ModuleCatalogEntry[]> {
  const catalog = await activeModuleCatalog(getPartnerDb());
  return catalog ?? [...DEFAULT_MODULE_CATALOG];
}

async function activeModuleDenials(db: PartnerSql, userId: string): Promise<string[]> {
  if (!await moduleDenialsAvailable(db)) return [];
  const rows = await db.all<Row>(
    `SELECT module
       FROM partner_module_denials
      WHERE user_id = ?
        AND started_at <= CURRENT_TIMESTAMP
        AND ended_at IS NULL`,
    [userId],
  );
  return rows.flatMap((row) => typeof row.module === "string" ? [row.module] : []);
}

export async function actorFromSessionToken(token: string | undefined): Promise<PartnerActor | null> {
  if (!token) return null;
  const db = getPartnerDb();
  const current = now();
  const session = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT s.id AS session_id, s.expires_at, s.absolute_expires_at,
              s.renewed_at, s.last_seen_at,
              s.created_at AS session_created_at, p.*
         FROM partner_sessions s
         JOIN partner_profiles p ON p.id = s.user_id
        WHERE s.token_hash = ?
          AND s.revoked_at IS NULL
          AND s.expires_at::TIMESTAMPTZ > ?::TIMESTAMPTZ
          AND (s.absolute_expires_at IS NULL OR s.absolute_expires_at > ?::TIMESTAMPTZ)
          AND s.auth_generation = p.auth_generation
          AND s.profile_lifecycle_version = p.lifecycle_version
          AND p.active = 1
          AND p.lifecycle_state = 'operational'
          AND p.deleted_at IS NULL
          AND p.auth_locked_at IS NULL
          AND p.transfer_in_progress = FALSE`,
      [hashSecret(token), current, current],
    )
    : await db.get<Row>(
      `SELECT s.id AS session_id, s.expires_at, s.renewed_at,
              s.created_at AS session_created_at, p.*
         FROM partner_sessions s
         JOIN partner_profiles p ON p.id = s.user_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND p.active = 1`,
      [hashSecret(token), current],
    );
  if (!session) return null;
  let precomputed: PrecomputedActorAuthorization = {};
  if (db.dialect === "postgres") {
    // `session.id` is the joined `p.*` profile id — the same value `buildActor`
    // would read as `profile.id` — so both reads below are handed straight on.
    const authorization = await canonicalAuthorizationSnapshot(
      db,
      String(session.id),
    );
    const worshipRoles = await activeWorshipDepartmentRoles(
      db,
      String(session.id),
    );
    precomputed = { snapshot: authorization, worshipRoles };
    const lifetime = sessionLifetimeFor(
      authorization.globalRoles
        .filter((role) => !role.endedAt)
        .map((role) => role.role),
      [
        ...authorization.scopedRoles
          .filter((role) => !role.endedAt)
          .map((role) => role.role),
        ...(worshipRoles.includes("coordinator")
          ? (["group_leader"] as const)
          : []),
      ],
    );
    const policyAbsoluteExpiry =
      Date.parse(String(session.session_created_at)) + lifetime.absoluteTtlMs;
    const policyIdleExpiry =
      Date.parse(String(session.last_seen_at ?? session.session_created_at)) +
      lifetime.idleTtlMs;
    if (
      !Number.isFinite(policyAbsoluteExpiry) ||
      !Number.isFinite(policyIdleExpiry) ||
      Math.min(policyAbsoluteExpiry, policyIdleExpiry) <= Date.now()
    ) {
      await db.run(
        "UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
        [current, session.session_id],
      );
      return null;
    }
  }
  await db.run("UPDATE partner_sessions SET last_seen_at = ? WHERE id = ?", [current, session.session_id]);
  return buildActor(db, session, String(session.session_id), precomputed);
}

export async function activeActorForUser(
  db: PartnerSql,
  userId: string,
): Promise<PartnerActor | null> {
  const profile = db.dialect === "postgres"
    ? await db.get<Row>(
      `SELECT * FROM partner_profiles
        WHERE id = ? AND active = 1 AND lifecycle_state = 'operational'
          AND deleted_at IS NULL AND auth_locked_at IS NULL
          AND transfer_in_progress = FALSE`,
      [userId],
    )
    : await db.get<Row>("SELECT * FROM partner_profiles WHERE id = ? AND active = 1", [userId]);
  if (!profile) return null;
  return buildActor(db, profile, "");
}

export async function createSession(
  db: PartnerSql,
  userId: string,
  authenticationMethod = "passkey",
  credentialId: string | null = null,
): Promise<{ token: string; expiresAt: string }> {
  const token = newOpaqueToken();
  const createdAt = now();
  if (db.dialect === "postgres") {
    const profile = await db.get<Row>(
      `SELECT auth_generation, lifecycle_version, active, lifecycle_state,
              deleted_at, auth_locked_at, transfer_in_progress
         FROM partner_profiles
        WHERE id = ? AND active = 1 AND lifecycle_state = 'operational'
          AND deleted_at IS NULL AND auth_locked_at IS NULL
          AND transfer_in_progress = FALSE`,
      [userId],
    );
    if (!profile) {
      throw new PartnerError("account_unavailable", "The account is not available for sign-in.", 401);
    }
    const authorization = await canonicalAuthorizationSnapshot(db, userId);
    const worshipRoles = await activeWorshipDepartmentRoles(db, userId);
    const lifetime = sessionLifetimeFor(
      authorization.globalRoles
        .filter((role) => !role.endedAt)
        .map((role) => role.role),
      [
        ...authorization.scopedRoles
          .filter((role) => !role.endedAt)
          .map((role) => role.role),
        ...(worshipRoles.includes("coordinator")
          ? (["group_leader"] as const)
          : []),
      ],
    );
    const absoluteExpiresAt = new Date(Date.parse(createdAt) + lifetime.absoluteTtlMs).toISOString();
    const idleExpiresAt = new Date(
      Math.min(
        Date.parse(createdAt) + lifetime.idleTtlMs,
        Date.parse(absoluteExpiresAt),
      ),
    ).toISOString();
    await db.run(
      `INSERT INTO partner_sessions
       (id, token_hash, user_id, expires_at, created_at, last_seen_at,
         profile_lifecycle_version, auth_generation,
         authentication_method, idle_expires_at, absolute_expires_at, last_authenticated_at,
         credential_id, renewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId("ses"),
        hashSecret(token),
        userId,
        idleExpiresAt,
        createdAt,
        createdAt,
        Number(profile.lifecycle_version),
        Number(profile?.auth_generation ?? 1),
        authenticationMethod,
        idleExpiresAt,
        absoluteExpiresAt,
        createdAt,
        credentialId,
        createdAt,
      ],
    );
    return { token, expiresAt: idleExpiresAt };
  } else {
    const expiresAt = new Date(Date.parse(createdAt) + 400 * 24 * 60 * 60 * 1000).toISOString();
    await db.run(
      `INSERT INTO partner_sessions(id, token_hash, user_id, expires_at, created_at, last_seen_at, renewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId("ses"), hashSecret(token), userId, expiresAt, createdAt, createdAt, createdAt],
    );
    return { token, expiresAt };
  }
}

export async function renewSessionIfNeeded(
  actor: PartnerActor,
  token: string,
): Promise<string | null> {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") return null;
  const session = await db.get<Row>(
    `SELECT expires_at, absolute_expires_at, created_at
       FROM partner_sessions
      WHERE id = ? AND token_hash = ? AND revoked_at IS NULL`,
    [actor.sessionId, hashSecret(token)],
  );
  if (
    !session?.expires_at ||
    !session.absolute_expires_at ||
    !session.created_at
  ) return null;
  const authorization = await canonicalAuthorizationSnapshot(db, actor.user.id);
  const worshipRoles = await activeWorshipDepartmentRoles(db, actor.user.id);
  const lifetime = sessionLifetimeFor(
    authorization.globalRoles
      .filter((role) => !role.endedAt)
      .map((role) => role.role),
    [
      ...authorization.scopedRoles
        .filter((role) => !role.endedAt)
        .map((role) => role.role),
      ...(worshipRoles.includes("coordinator")
        ? (["group_leader"] as const)
        : []),
    ],
  );
  const currentExpiry = Date.parse(String(session.expires_at));
  const storedAbsoluteExpiry = Date.parse(String(session.absolute_expires_at));
  const policyAbsoluteExpiry =
    Date.parse(String(session.created_at)) + lifetime.absoluteTtlMs;
  const absoluteExpiry = Math.min(storedAbsoluteExpiry, policyAbsoluteExpiry);
  const renewWhenRemainingMs = Math.max(60 * 60 * 1000, lifetime.idleTtlMs / 4);
  if (
    !Number.isFinite(currentExpiry) ||
    !Number.isFinite(absoluteExpiry) ||
    !Number.isFinite(policyAbsoluteExpiry)
  ) return null;
  if (absoluteExpiry <= Date.now()) {
    await db.run(
      "UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND token_hash = ? AND revoked_at IS NULL",
      [now(), actor.sessionId, hashSecret(token)],
    );
    return null;
  }
  const tightenedExpiry = Math.min(
    currentExpiry,
    Date.now() + lifetime.idleTtlMs,
    absoluteExpiry,
  );
  const policyWasTightened =
    tightenedExpiry < currentExpiry ||
    policyAbsoluteExpiry < storedAbsoluteExpiry;
  if (
    !policyWasTightened &&
    currentExpiry - Date.now() > renewWhenRemainingMs
  ) return null;
  const renewed = now();
  const nextExpiryMs = Math.min(
    policyWasTightened
      ? tightenedExpiry
      : Date.parse(renewed) + lifetime.idleTtlMs,
    absoluteExpiry,
  );
  const expiresAt = new Date(nextExpiryMs).toISOString();
  await db.run(
    `UPDATE partner_sessions
        SET expires_at = ?, idle_expires_at = ?, absolute_expires_at = ?,
            renewed_at = ?
      WHERE id = ? AND token_hash = ? AND revoked_at IS NULL`,
    [
      expiresAt,
      expiresAt,
      new Date(absoluteExpiry).toISOString(),
      renewed,
      actor.sessionId,
      hashSecret(token),
    ],
  );
  return expiresAt;
}

export async function bootstrapAdmin(displayNameValue: unknown): Promise<{
  enrollment: { token: string; expiresAt: string };
}> {
  const displayName = cleanName(displayNameValue);
  const db = getPartnerDb();
  const result = await db.transaction(async (tx) => {
    if (tx.dialect === "postgres") {
      await tx.run("SELECT pg_advisory_xact_lock(?)", [728014520191]);
    }
    let admin = await tx.get<Row>(
      `SELECT p.* FROM partner_profiles p
       JOIN partner_memberships m ON m.user_id = p.id
       WHERE m.role = 'app_admin' AND m.active = 1 AND p.active = 1
       ORDER BY m.started_at LIMIT 1`
    );
    if (!admin) {
      const createdAt = now();
      const userId = newId("usr");
      await tx.run(
        `INSERT INTO partner_profiles
          (id, display_name, login_name_normalized, language, active, created_at, updated_at)
         VALUES (?, ?, ?, 'en', 1, ?, ?)`,
        [userId, displayName, normalizeLoginName(displayName), createdAt, createdAt]
      );
      await tx.run(
        `INSERT INTO partner_memberships
          (id, user_id, role, active, started_at, created_by)
         VALUES (?, ?, 'app_admin', 1, ?, ?)`,
        [newId("mem"), userId, createdAt, userId]
      );
      if (tx.dialect === "postgres") {
        await tx.run(
          `INSERT INTO partner_global_role_appointments
            (id, user_id, role, started_at, appointed_by_user_id, appointment_reason, created_at)
           VALUES (?, ?, 'app_admin', ?, ?, 'Initial administrator setup', ?)`,
          [newId("gra"), userId, createdAt, userId, createdAt],
        );
      }
      await audit(tx, userId, null, "admin.bootstrap", "profile", userId, null, { displayName });
      admin = await tx.get<Row>("SELECT * FROM partner_profiles WHERE id = ?", [userId]);
    }
    if (!admin) throw new PartnerError("bootstrap_failed", "Could not create the administrator.", 500);
    // The bootstrap door is open only while the first administrator holds NO
    // credential at all. Legacy PIN rows count: the existing administrator has
    // one and no password yet, and the door must not swing open for the whole
    // stretch until they set a password via "Forgot password".
    const credential = await tx.get<Row>(
      `SELECT user_id FROM partner_pin_credentials WHERE user_id = ?
       UNION ALL
       SELECT user_id FROM partner_password_credentials WHERE user_id = ?`,
      [admin.id, admin.id],
    );
    if (credential) {
      throw new PartnerError(
        "already_bootstrapped",
        "This administrator is already set up. Sign in with your username and password.",
        409,
      );
    }
    return {
      enrollment: await createRestrictedEnrollment(
        tx,
        String(admin.id),
        "bootstrap",
        null,
      ),
    };
  });
  return result;
}

export async function revokeSession(sessionId: string): Promise<void> {
  await getPartnerDb().run("UPDATE partner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [now(), sessionId]);
}

export async function revokeSessionToken(token: string | undefined): Promise<void> {
  if (!token) return;
  await getPartnerDb().run(
    "UPDATE partner_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    [now(), hashSecret(token)],
  );
}

/** A signed-in member without a username picks one; lived in pin-auth before it. */
export async function setUsername(actor: PartnerActor, value: unknown) {
  const username = validateUsername(value);
  const db = getPartnerDb();
  try {
    const changed = await db.run(
      `UPDATE partner_profiles
          SET username = ?, username_normalized = ?, username_set_at = ?, updated_at = ?
        WHERE id = ? AND active = 1`,
      [username.username, username.normalized, now(), now(), actor.user.id],
    );
    if (changed.changes !== 1) throw new PartnerError("not_found", "Account not found.", 404);
    return { username: username.username };
  } catch (error) {
    if (error instanceof PartnerError) throw error;
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("unique") || message.includes("duplicate")) {
      throw new PartnerError("username_taken", "That username is already in use. Choose another.", 409);
    }
    throw error;
  }
}
