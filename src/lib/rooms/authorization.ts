import type { PartnerActor } from "@/lib/partner/types";
import type { PartnerSql } from "@/lib/partner/db";
import { getPartnerDb } from "@/lib/partner/db";

import type { RoomCapabilities } from "./types";
import { RoomsDataError } from "./types";

type Row = Record<string, unknown>;

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

export async function getRoomCapabilities(
  userId: string,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomCapabilities> {
  if (db.dialect !== "postgres") {
    throw new Error("Study Rooms requires the shared PostgreSQL database.");
  }
  const row = await db.get<Row>(
    `SELECT profile.active,
            EXISTS (
              SELECT 1 FROM partner_global_role_appointments appointment
               WHERE appointment.user_id = profile.id
                 AND appointment.role = 'app_admin'
                 AND appointment.started_at <= CURRENT_TIMESTAMP
                 AND appointment.ended_at IS NULL
            ) AS is_app_admin,
            EXISTS (
              SELECT 1 FROM rooms_coordinator_appointments appointment
               WHERE appointment.user_id = profile.id
                 AND appointment.started_at <= CURRENT_TIMESTAMP
                 AND appointment.ended_at IS NULL
            ) AS is_rooms_coordinator,
            EXISTS (
              SELECT 1 FROM partner_webauthn_credentials credential
               WHERE credential.user_id = profile.id
                 AND credential.revoked_at IS NULL
            ) AS has_active_passkey
       FROM partner_profiles profile
      WHERE profile.id = ?`,
    [userId],
  );
  if (!row || !truthy(row.active)) {
    throw new RoomsDataError("account_unavailable", "An active LV Zion account is required.", 403);
  }
  const isAdmin = truthy(row.is_app_admin);
  const isCoordinator = truthy(row.is_rooms_coordinator);
  const privileged = isAdmin || isCoordinator;
  return {
    userId,
    accountRole: isAdmin ? "admin" : isCoordinator ? "coordinator" : "member",
    canManage: privileged,
    canAppointCoordinators: isAdmin,
    privilegedPasskeySatisfied: !privileged || truthy(row.has_active_passkey),
  };
}

export async function requireRoomManager(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomCapabilities> {
  const capabilities = await getRoomCapabilities(actor.user.id, db);
  if (!capabilities.canManage) {
    throw new RoomsDataError("forbidden", "Room Coordinator access is required.", 403);
  }
  if (!capabilities.privilegedPasskeySatisfied) {
    throw new RoomsDataError("passkey_required", "Set up a passkey before managing Study Rooms.", 403);
  }
  return capabilities;
}

export async function requireRoomAdmin(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
): Promise<RoomCapabilities> {
  const capabilities = await getRoomCapabilities(actor.user.id, db);
  if (!capabilities.canAppointCoordinators) {
    throw new RoomsDataError("forbidden", "Administrator access is required.", 403);
  }
  if (!capabilities.privilegedPasskeySatisfied) {
    throw new RoomsDataError("passkey_required", "Set up a passkey before managing Room Coordinators.", 403);
  }
  return capabilities;
}
