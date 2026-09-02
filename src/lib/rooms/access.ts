import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import { newId } from "@/lib/partner/crypto";
import {
  UNVERIFIED_MODULE_GRANT_ERROR,
  type PartnerActor,
} from "@/lib/partner/types";
import { moduleRouteMatchesRegistry } from "@/lib/module-access";

import { requireRoomAdmin } from "./authorization";
import { RoomsDataError, type RoomAccessRequest } from "./types";

type Row = Record<string, unknown>;
const REQUIRED_ROOMS_SCHEMA_VERSION = 1041;

function text(value: unknown, label: string, maximum: number, required = true): string {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new RoomsDataError("invalid_request", `${label} is required.`);
  if (result.length > maximum) throw new RoomsDataError("invalid_request", `${label} is too long.`);
  return result;
}

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

async function ensureSchema(db: PartnerSql): Promise<void> {
  if (db.dialect !== "postgres") {
    throw new Error("Study Rooms requires the shared PostgreSQL database; SQLite is not supported.");
  }
  const migration = await db.get<Row>(
    "SELECT version FROM partner_schema_migrations WHERE version = ?",
    [REQUIRED_ROOMS_SCHEMA_VERSION],
  );
  if (!migration) {
    throw new Error(`Study Rooms database migration ${REQUIRED_ROOMS_SCHEMA_VERSION} is required.`);
  }
}

async function audit(
  db: PartnerSql,
  input: {
    actorUserId?: string | null;
    action: string;
    resourceId: string;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  },
): Promise<void> {
  await db.run(
    `INSERT INTO rooms_audit_events
      (id, actor_user_id, action, resource_type, resource_id,
       before_json, after_json, reason)
     VALUES (?, ?, ?, 'access_request', ?, ?::JSONB, ?::JSONB, ?)`,
    [
      newId("raud"),
      input.actorUserId ?? null,
      input.action,
      input.resourceId,
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
      input.reason ?? null,
    ],
  );
}

function mapRequest(row: Row, includeReview = false): RoomAccessRequest {
  return {
    id: String(row.id),
    requesterUserId: String(row.requester_user_id),
    requesterDisplayName: String(row.requester_display_name),
    status: String(row.status) as RoomAccessRequest["status"],
    requestReason: row.request_reason ? String(row.request_reason) : "",
    requestedAt: iso(row.requested_at),
    reviewedAt: row.reviewed_at ? iso(row.reviewed_at) : null,
    ...(includeReview && row.reviewed_by_user_id
      ? { reviewedByUserId: String(row.reviewed_by_user_id) }
      : {}),
    ...(includeReview && row.review_reason ? { reviewReason: String(row.review_reason) } : {}),
  };
}

function requireActiveActor(actor: PartnerActor): void {
  if (!actor.user.active) {
    throw new RoomsDataError("account_unavailable", "An active LV Zion account is required.", 403);
  }
}

async function lockUser(db: PartnerSql, userId: string): Promise<void> {
  if (db.dialect === "postgres") {
    await db.run("SELECT pg_advisory_xact_lock(hashtext(?))", [`rooms-access:${userId}`]);
  }
}

/** Submit one signed-in member's request for the Rooms module. */
export async function requestRoomAccess(
  actor: PartnerActor,
  input: Row = {},
  db: PartnerSql = getPartnerDb(),
) {
  requireActiveActor(actor);
  await ensureSchema(db);
  if (actor.modules.rooms) {
    throw new RoomsDataError("already_granted", "Study Rooms is already on your account.", 409);
  }
  const reason = text(input.reason, "Reason", 500, false) || null;
  return db.transaction(async (tx) => {
    await lockUser(tx, actor.user.id);
    const currentGrant = await tx.get<Row>(
      `SELECT id FROM partner_module_grants
        WHERE user_id = ? AND module = 'rooms'
          AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL`,
      [actor.user.id],
    );
    if (currentGrant) {
      throw new RoomsDataError("already_granted", "Study Rooms is already on your account.", 409);
    }
    const pending = await tx.get<Row>(
      `SELECT request.*, profile.display_name AS requester_display_name
         FROM rooms_access_requests request
         JOIN partner_profiles profile ON profile.id = request.requester_user_id
        WHERE request.requester_user_id = ? AND request.status = 'pending'
        ORDER BY request.requested_at DESC, request.id DESC
        LIMIT 1`,
      [actor.user.id],
    );
    if (pending) return { request: mapRequest(pending), changed: false };

    const id = newId("rreq");
    await tx.run(
      `INSERT INTO rooms_access_requests
        (id, requester_user_id, request_reason)
       VALUES (?, ?, ?)`,
      [id, actor.user.id, reason],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: "access_request_created",
      resourceId: id,
      after: { requesterUserId: actor.user.id },
    });
    const request = await tx.get<Row>(
      `SELECT request.*, profile.display_name AS requester_display_name
         FROM rooms_access_requests request
         JOIN partner_profiles profile ON profile.id = request.requester_user_id
        WHERE request.id = ?`,
      [id],
    );
    if (!request) throw new Error("Study Rooms access request was not created.");
    return { request: mapRequest(request), changed: true };
  });
}

/** Administrators see the review queue without usernames, emails, or secrets. */
export async function listRoomAccessRequests(
  actor: PartnerActor,
  db: PartnerSql = getPartnerDb(),
) {
  await ensureSchema(db);
  await requireRoomAdmin(actor, db);
  const rows = await db.all<Row>(
    `SELECT request.*, profile.display_name AS requester_display_name
       FROM rooms_access_requests request
       JOIN partner_profiles profile ON profile.id = request.requester_user_id
      ORDER BY CASE request.status WHEN 'pending' THEN 0 ELSE 1 END,
               request.requested_at, request.id`,
  );
  return {
    requests: rows.map((row) => mapRequest(row, true)),
  };
}

/**
 * Approve or decline a request. The reviewer must be an administrator and may
 * not approve their own request. Approval creates the normal Rooms module grant
 * in the same transaction as the request decision and both edges are audited.
 */
export async function reviewRoomAccessRequest(
  actor: PartnerActor,
  requestIdValue: unknown,
  input: Row,
  db: PartnerSql = getPartnerDb(),
) {
  await ensureSchema(db);
  await requireRoomAdmin(actor, db);
  const requestId = text(requestIdValue, "Access request", 120);
  const decision = input.decision === "approve" || input.decision === "decline"
    ? input.decision
    : null;
  if (!decision) throw new RoomsDataError("invalid_request", "Choose approve or decline.");
  const reason = text(input.reason, "Review reason", 500);
  return db.transaction(async (tx) => {
    const request = await tx.get<Row>(
      `SELECT request.*, profile.display_name AS requester_display_name
         FROM rooms_access_requests request
         JOIN partner_profiles profile ON profile.id = request.requester_user_id
        WHERE request.id = ?${tx.dialect === "postgres" ? " FOR UPDATE" : ""}`,
      [requestId],
    );
    if (!request) throw new RoomsDataError("not_found", "Access request not found.", 404);
    if (String(request.requester_user_id) === actor.user.id) {
      throw new RoomsDataError("self_review_forbidden", "An administrator cannot review their own request.", 403);
    }
    if (String(request.status) !== "pending") {
      return { request: mapRequest(request, true), changed: false };
    }
    const requesterUserId = String(request.requester_user_id);
    await lockUser(tx, requesterUserId);
    const reviewedAt = new Date().toISOString();
    let grantId: string | null = null;
    if (decision === "approve") {
      const requesterProfile = await tx.get<Row>(
        tx.dialect === "postgres"
          ? `SELECT id, email_verified_at FROM partner_profiles
              WHERE id = ? AND active = 1 AND deleted_at IS NULL FOR UPDATE`
          : `SELECT id FROM partner_profiles
              WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
        [requesterUserId],
      );
      if (!requesterProfile) {
        throw new RoomsDataError("not_found", "Access request requester not found.", 404);
      }
      if (tx.dialect === "postgres" && !requesterProfile.email_verified_at) {
        throw new RoomsDataError(
          UNVERIFIED_MODULE_GRANT_ERROR.code,
          UNVERIFIED_MODULE_GRANT_ERROR.message,
          UNVERIFIED_MODULE_GRANT_ERROR.status,
        );
      }
      if (tx.dialect === "postgres") {
        const roomsCatalog = await tx.get<Row>(
          `SELECT module_key, route, status, access_policy
             FROM partner_module_catalog
            WHERE module_key = 'rooms'
            FOR UPDATE`,
        );
        const catalogIsActive = roomsCatalog
          && String(roomsCatalog.module_key) === "rooms"
          && String(roomsCatalog.status) === "active"
          && String(roomsCatalog.access_policy) === "private"
          && moduleRouteMatchesRegistry("rooms", typeof roomsCatalog.route === "string" ? roomsCatalog.route : null);
        if (!catalogIsActive) {
          throw new RoomsDataError(
            "module_not_active",
            "Study Rooms is not available for private access.",
            409,
          );
        }
      }
      const grant = await tx.get<Row>(
        `SELECT id FROM partner_module_grants
          WHERE user_id = ? AND module = 'rooms'
            AND started_at <= CURRENT_TIMESTAMP AND ended_at IS NULL`,
        [requesterUserId],
      );
      if (!grant) {
        const scheduledGrant = await tx.get<Row>(
          `SELECT id FROM partner_module_grants
            WHERE user_id = ? AND module = 'rooms'
              AND started_at > CURRENT_TIMESTAMP AND ended_at IS NULL`,
          [requesterUserId],
        );
        if (scheduledGrant) {
          throw new RoomsDataError(
            "grant_not_active",
            "Study Rooms access is scheduled but not active yet.",
            409,
          );
        }
        grantId = newId("mgt");
        await tx.run(
          `INSERT INTO partner_module_grants
            (id, user_id, module, started_at, granted_by_user_id, grant_reason, created_at)
           VALUES (?, ?, 'rooms', ?, ?, ?, ?)`,
          [grantId, requesterUserId, reviewedAt, actor.user.id, reason, reviewedAt],
        );
      }
    }
    await tx.run(
      `UPDATE rooms_access_requests
          SET status = ?, reviewed_by_user_id = ?, reviewed_at = ?,
              review_reason = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'pending'`,
      [decision === "approve" ? "approved" : "declined", actor.user.id, reviewedAt, reason, requestId],
    );
    await audit(tx, {
      actorUserId: actor.user.id,
      action: decision === "approve" ? "access_request_approved" : "access_request_declined",
      resourceId: requestId,
      before: { status: "pending" },
      after: { status: decision === "approve" ? "approved" : "declined", requesterUserId },
      reason,
    });
    if (grantId) {
      await audit(tx, {
        actorUserId: actor.user.id,
        action: "module_grant_created_from_access_request",
        resourceId: grantId,
        after: { userId: requesterUserId, module: "rooms", accessRequestId: requestId },
        reason,
      });
    }
    const updated = await tx.get<Row>(
      `SELECT request.*, profile.display_name AS requester_display_name
         FROM rooms_access_requests request
         JOIN partner_profiles profile ON profile.id = request.requester_user_id
        WHERE request.id = ?`,
      [requestId],
    );
    if (!updated) throw new Error("Study Rooms access request disappeared after review.");
    return { request: mapRequest(updated, true), changed: true, grantId };
  });
}

// Naming aliases keep the foundation easy to discover for route and test code.
export const submitRoomAccessRequest = requestRoomAccess;
export const decideRoomAccessRequest = reviewRoomAccessRequest;
