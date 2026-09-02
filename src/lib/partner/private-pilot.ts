import type { NextRequest } from "next/server";
import { sqliteDb } from "../db/sqlite";
import { deriveModuleAccessDecisions } from "../module-access";
import { derivePartnerCapabilities } from "./capabilities";
import { newId } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import {
  privatePilotFixtureWeekStart,
  seedPrivatePilotFixtures,
} from "./private-pilot-fixtures";
import { cleanMemberTitle } from "./titles";
import type {
  PartnerActor,
  PartnerMembership,
  PartnerProfile,
} from "./types";

export const PRIVATE_PILOT_SESSION_ID = "private-pilot-auto-admin";

const PRIVATE_PILOT_USER_ID = "usr_f0000000000000000000000000000001";
const PRIVATE_PILOT_GROUP_ID = "grp_f0000000000000000000000000000001";
const PRIVATE_PILOT_UNIT_ID = "unt_f0000000000000000000000000000001";
const PRIVATE_PILOT_MEMBERSHIP_ID = "mem_f0000000000000000000000000000001";
const PRIVATE_PILOT_PLACEMENT_ID = "rpl_f0000000000000000000000000000001";
const PRIVATE_PILOT_ADMIN_GRANT_ID = "gra_f0000000000000000000000000000001";

let privatePilotActorCache: {
  ageGroupId: string;
  promise: Promise<PartnerActor | null>;
  weekStart: string;
} | null = null;

interface PrivatePilotEnvironment {
  autoAdmin?: string;
  databaseUrl?: string;
  hostHeader?: string | null;
  hostname: string;
  tailscaleUserLogin?: string | null;
  trustedTailscaleHost?: string;
  trustedTailscaleLogin?: string;
  vercel?: string;
  vercelEnv?: string;
}

function normalizedHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
}

function loopbackHostname(hostname: string): boolean {
  const normalized = normalizedHostname(hostname);
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

function hostHeaderHostname(hostHeader: string | null | undefined): string | null {
  if (!hostHeader) return null;
  try {
    return normalizedHostname(new URL(`http://${hostHeader}`).hostname);
  } catch {
    return null;
  }
}

function trustedTailscaleRequest(input: PrivatePilotEnvironment): boolean {
  const trustedHost = normalizedHostname(input.trustedTailscaleHost ?? "");
  const trustedLogin = input.trustedTailscaleLogin?.trim().toLowerCase() ?? "";
  const requestLogin = input.tailscaleUserLogin?.trim().toLowerCase() ?? "";
  return (
    trustedHost.endsWith(".ts.net") &&
    trustedLogin.length > 0 &&
    requestLogin === trustedLogin &&
    (
      normalizedHostname(input.hostname) === trustedHost ||
      loopbackHostname(input.hostname)
    ) &&
    hostHeaderHostname(input.hostHeader) === trustedHost
  );
}

export function privatePilotAutoAdminAllowed(input: PrivatePilotEnvironment): boolean {
  return (
    input.autoAdmin === "true" &&
    !input.databaseUrl &&
    input.vercel !== "1" &&
    input.vercelEnv !== "production" &&
    (
      (
        loopbackHostname(input.hostname) &&
        loopbackHostname(hostHeaderHostname(input.hostHeader) ?? "")
      ) ||
      trustedTailscaleRequest(input)
    )
  );
}

function pilotAgeGroupId(): string | null {
  const value = process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID?.trim() ?? "";
  return /^age_[a-f0-9]{32}$/.test(value) ? value : null;
}

async function insertPilotOrganization(
  tx: PartnerSql,
  ageGroupId: string,
  createdAt: string,
): Promise<void> {
  if (!await tx.get("SELECT id FROM partner_age_groups WHERE id = ?", [ageGroupId])) {
    await tx.run(
      `INSERT INTO partner_age_groups
        (id, name, sort_order, created_at, updated_at)
       VALUES (?, 'Male Young Adults', 1, ?, ?)`,
      [ageGroupId, createdAt, createdAt],
    );
  }
  if (!await tx.get("SELECT id FROM partner_groups WHERE id = ?", [PRIVATE_PILOT_GROUP_ID])) {
    await tx.run(
      `INSERT INTO partner_groups
        (id, age_group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, 'Private Pilot Group', 1, ?, ?)`,
      [PRIVATE_PILOT_GROUP_ID, ageGroupId, createdAt, createdAt],
    );
  }
  if (!await tx.get("SELECT id FROM partner_units WHERE id = ?", [PRIVATE_PILOT_UNIT_ID])) {
    await tx.run(
      `INSERT INTO partner_units
        (id, age_group_id, group_id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, 'Private Pilot Unit', 1, ?, ?)`,
      [
        PRIVATE_PILOT_UNIT_ID,
        ageGroupId,
        PRIVATE_PILOT_GROUP_ID,
        createdAt,
        createdAt,
      ],
    );
  }
}

async function insertPilotProfile(
  tx: PartnerSql,
  ageGroupId: string,
  createdAt: string,
): Promise<void> {
  const existingProfile = await tx.get<{ id: string; username: string | null }>(
    "SELECT id, username FROM partner_profiles WHERE id = ?",
    [PRIVATE_PILOT_USER_ID],
  );
  let username = existingProfile?.username ?? null;
  if (!username) {
    for (const candidate of ["anthony", "anthony.pilot", "anthony.pilot.2"]) {
      const owner = await tx.get<{ id: string }>(
        "SELECT id FROM partner_profiles WHERE username_normalized = ?",
        [candidate],
      );
      if (!owner || owner.id === PRIVATE_PILOT_USER_ID) {
        username = candidate;
        break;
      }
    }
  }
  if (!username) {
    throw new Error("The private pilot username could not be reserved safely.");
  }
  if (!existingProfile) {
    await tx.run(
      `INSERT INTO partner_profiles
        (id, display_name, member_title, login_name_normalized, username,
         username_normalized, username_set_at, language, active, created_at, updated_at)
       VALUES (?, 'Anthony', 'brother', 'anthony', ?, ?, ?, 'en', 1, ?, ?)`,
      [
        PRIVATE_PILOT_USER_ID,
        username,
        username,
        createdAt,
        createdAt,
        createdAt,
      ],
    );
  } else {
    await tx.run(
      `UPDATE partner_profiles
          SET active = 1,
              deleted_at = NULL,
              member_title = COALESCE(member_title, 'brother'),
              username = COALESCE(username, ?),
              username_normalized = COALESCE(username_normalized, ?),
              username_set_at = COALESCE(username_set_at, ?),
              updated_at = ?
        WHERE id = ?`,
      [username, username, createdAt, createdAt, PRIVATE_PILOT_USER_ID],
    );
  }

  const conflictingActiveMembership = await tx.get(
    `SELECT id FROM partner_memberships
      WHERE user_id = ? AND active = 1 AND id <> ?`,
    [PRIVATE_PILOT_USER_ID, PRIVATE_PILOT_MEMBERSHIP_ID],
  );
  if (conflictingActiveMembership) {
    throw new Error("The private pilot profile already has an active placement.");
  }
  const existingMembership = await tx.get(
    "SELECT id FROM partner_memberships WHERE id = ? AND user_id = ?",
    [PRIVATE_PILOT_MEMBERSHIP_ID, PRIVATE_PILOT_USER_ID],
  );
  if (!existingMembership) {
    await tx.run(
      `INSERT INTO partner_memberships
        (id, user_id, role, age_group_id, group_id, unit_id, active, started_at, created_by)
       VALUES (?, ?, 'member', ?, ?, ?, 1, ?, ?)`,
      [
        PRIVATE_PILOT_MEMBERSHIP_ID,
        PRIVATE_PILOT_USER_ID,
        ageGroupId,
        PRIVATE_PILOT_GROUP_ID,
        PRIVATE_PILOT_UNIT_ID,
        createdAt,
        PRIVATE_PILOT_USER_ID,
      ],
    );
  } else {
    await tx.run(
      `UPDATE partner_memberships
          SET role = 'member',
              age_group_id = ?,
              group_id = ?,
              unit_id = ?,
              active = 1,
              ended_at = NULL
        WHERE id = ? AND user_id = ?`,
      [
        ageGroupId,
        PRIVATE_PILOT_GROUP_ID,
        PRIVATE_PILOT_UNIT_ID,
        PRIVATE_PILOT_MEMBERSHIP_ID,
        PRIVATE_PILOT_USER_ID,
      ],
    );
  }

  if (!existingProfile) {
    await tx.run(
      `INSERT INTO partner_audit_events
        (id, actor_user_id, age_group_id, action, resource_type, resource_id,
         before_json, after_json, created_at)
       VALUES (?, ?, ?, 'private_pilot.bootstrap', 'profile', ?, NULL, ?, ?)`,
      [
        newId("aud"),
        PRIVATE_PILOT_USER_ID,
        ageGroupId,
        PRIVATE_PILOT_USER_ID,
        JSON.stringify({ localOnly: true, automaticAdministrator: true }),
        createdAt,
      ],
    );
  }
}

async function ensurePrivatePilotActor(ageGroupId: string): Promise<PartnerActor | null> {
  const db = getPartnerDb();
  if (db.dialect !== "sqlite") return null;
  const createdAt = new Date().toISOString();
  await db.transaction(async (tx) => {
    await insertPilotOrganization(tx, ageGroupId, createdAt);
    await insertPilotProfile(tx, ageGroupId, createdAt);
    await seedPrivatePilotFixtures(tx, ageGroupId, createdAt);
  });

  const profileRow = await db.get<{
    active: number | boolean;
    display_name: string;
    language: string;
    member_title: string | null;
    username: string | null;
  }>(
    `SELECT display_name, username, member_title, language, active
       FROM partner_profiles WHERE id = ?`,
    [PRIVATE_PILOT_USER_ID],
  );
  const membershipRow = await db.get<{
    active: number | boolean;
    age_group_id: string;
    group_id: string;
    id: string;
    role: PartnerMembership["role"];
    unit_id: string | null;
  }>(
    `SELECT id, role, age_group_id, group_id, unit_id, active
       FROM partner_memberships
      WHERE id = ? AND user_id = ?`,
    [PRIVATE_PILOT_MEMBERSHIP_ID, PRIVATE_PILOT_USER_ID],
  );
  if (!profileRow || !membershipRow) return null;
  const profile: PartnerProfile = {
    id: PRIVATE_PILOT_USER_ID,
    displayName: profileRow.display_name,
    username: profileRow.username,
    memberTitle: cleanMemberTitle(profileRow.member_title, false),
    language: profileRow.language === "es" ? "es" : "en",
    active: Number(profileRow.active) === 1 || profileRow.active === true,
  };
  const membership: PartnerMembership = {
    id: membershipRow.id,
    userId: PRIVATE_PILOT_USER_ID,
    role: membershipRow.role,
    ageGroupId: membershipRow.age_group_id,
    groupId: membershipRow.group_id,
    unitId: membershipRow.unit_id,
    active: Number(membershipRow.active) === 1 || membershipRow.active === true,
  };
  const capabilities = derivePartnerCapabilities({
    userId: PRIVATE_PILOT_USER_ID,
    rosterPlacements: [{
      id: PRIVATE_PILOT_PLACEMENT_ID,
      userId: PRIVATE_PILOT_USER_ID,
      ageGroupId,
      groupId: PRIVATE_PILOT_GROUP_ID,
      unitId: PRIVATE_PILOT_UNIT_ID,
      startedAt: "1970-01-01T00:00:00.000Z",
      endedAt: null,
    }],
    scopedRoles: [],
    globalRoles: [{
      id: PRIVATE_PILOT_ADMIN_GRANT_ID,
      userId: PRIVATE_PILOT_USER_ID,
      role: "app_admin",
      supervisingOverseerAppointmentId: null,
      supervisionActive: true,
      startedAt: "1970-01-01T00:00:00.000Z",
      endedAt: null,
    }],
  }, createdAt);

  return {
    sessionId: PRIVATE_PILOT_SESSION_ID,
    user: profile,
    memberships: [membership],
    modules: { worship: true, rooms: true },
    moduleDecisions: deriveModuleAccessDecisions({
      isAppAdmin: true,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: [],
    }),
    isAppAdmin: true,
    ageGroupIds: [ageGroupId],
    managedGroupIds: [...capabilities.manageUnitsInGroupIds],
    managedUnitIds: [...capabilities.inviteIntoUnitIds],
    capabilities,
  };
}

export async function privatePilotActorForRequest(
  request: NextRequest,
): Promise<PartnerActor | null> {
  if (!privatePilotAutoAdminAllowed({
    autoAdmin: process.env.PREACHING_PRIVATE_PILOT_AUTO_ADMIN,
    databaseUrl: process.env.DATABASE_URL,
    hostHeader: request.headers.get("host"),
    hostname: request.nextUrl.hostname,
    tailscaleUserLogin: request.headers.get("tailscale-user-login"),
    trustedTailscaleHost: process.env.PREACHING_PRIVATE_PILOT_TAILSCALE_HOST,
    trustedTailscaleLogin: process.env.PREACHING_PRIVATE_PILOT_TAILSCALE_LOGIN,
    vercel: process.env.VERCEL,
    vercelEnv: process.env.VERCEL_ENV,
  })) {
    return null;
  }
  const ageGroupId = pilotAgeGroupId();
  if (!ageGroupId) return null;
  const weekStart = privatePilotFixtureWeekStart();

  if (
    !privatePilotActorCache ||
    privatePilotActorCache.ageGroupId !== ageGroupId ||
    privatePilotActorCache.weekStart !== weekStart
  ) {
    const promise = (async () => {
      // A fresh pilot database also needs the shared scheduling foundation
      // before the combined Today, Schedule, and Places views can load.
      await sqliteDb.getDirectory();
      return ensurePrivatePilotActor(ageGroupId);
    })();
    privatePilotActorCache = { ageGroupId, promise, weekStart };
    promise.catch(() => {
      if (privatePilotActorCache?.promise === promise) {
        privatePilotActorCache = null;
      }
    });
  }
  return privatePilotActorCache.promise;
}
