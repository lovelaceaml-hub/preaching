import { newId } from "@/lib/partner/crypto";
import type { PartnerSql } from "@/lib/partner/db";

import type { RoomNotificationDeliveryOutcome } from "./types";

/**
 * Study Rooms notification records and the push seam.
 *
 * Section 4 persists what the congregation must be told and what happened when
 * we tried to tell them. Real Web Push wiring is Section 6; here the sender is
 * an injectable hook so a failing device can be exercised in tests. A push that
 * fails must never block or roll back an override — the send is attempted only
 * after the override transaction has committed, and its outcome is recorded on
 * its own.
 */

export type RoomNotificationKind =
  | "override_submitted"
  | "override_approved"
  | "override_declined"
  | "override_displaced"
  | "override_moved"
  | "override_shortened"
  | "replacement_offered"
  | "priority_reclassified"
  | "restoration_offered"
  | "appeal_decided"
  // Section 5 day-of tools. Each carries the same privacy-safe body as the
  // override kinds: dates, times, resource type, never a name or a reason.
  | "reservation_reminder"
  | "reservation_extended"
  | "transfer_offered"
  | "transfer_accepted"
  | "transfer_revoked"
  | "issue_acknowledged";

export interface RoomNotificationInput {
  userId: string;
  kind: RoomNotificationKind;
  requestId?: string | null;
  decisionId?: string | null;
  reservationId?: string | null;
  restorationHoldId?: string | null;
  /** The safe purpose label. Never the private operational reason. */
  priorityCategory?: string | null;
  /** The abbreviated requester name. Never a full name. */
  requesterPublicName?: string | null;
  lastMinute?: boolean;
  body?: Record<string, unknown>;
}

export interface RoomPushAttempt {
  notificationId: string;
  userId: string;
  kind: RoomNotificationKind;
  lastMinute: boolean;
}

export type RoomsPushSender = (attempt: RoomPushAttempt) => Promise<void>;

/**
 * The lock-screen payload stays generic in exactly the shape Worship uses, so
 * no member, purpose, room, or time ever reaches a locked device.
 */
export const ROOMS_GENERIC_PUSH_TAG = "lv-zion-update";

export function genericRoomsPushPayload(): string {
  return JSON.stringify({ tag: ROOMS_GENERIC_PUSH_TAG });
}

/**
 * Section 6 replaces this with the real Web Push queue. Until then every push
 * is recorded as `unavailable` rather than pretended to be sent.
 */
const unavailableSender: RoomsPushSender = async () => {
  throw new RoomsPushUnavailableError();
};

export class RoomsPushUnavailableError extends Error {
  readonly code = "push_unavailable";

  constructor(message = "Study Rooms push delivery is not wired up yet.") {
    super(message);
    this.name = "RoomsPushUnavailableError";
  }
}

let pushSender: RoomsPushSender = unavailableSender;

export function setRoomsPushSenderForTests(sender: RoomsPushSender | null): void {
  pushSender = sender ?? unavailableSender;
}

function failureCode(error: unknown): { outcome: RoomNotificationDeliveryOutcome; code: string } {
  if (error instanceof RoomsPushUnavailableError) {
    return { outcome: "unavailable", code: error.code };
  }
  const raw = error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : "push_failed";
  return { outcome: "failed", code: raw.slice(0, 80) || "push_failed" };
}

/**
 * Create the in-app record and queue its push, inside the caller's override
 * transaction. Returns the notification id so the caller can attempt delivery
 * after the commit.
 *
 * No advisory account-transfer check runs here on purpose. Every caller that
 * matters already checked this recipient earlier in the same request (the
 * reservation owner through `lockedReservation`, or the named party through
 * `requireRoomsApprovedMember` or an explicit check before this call runs),
 * except `deliverDueRoomReminders`, which calls this inside a bounded batch
 * loop and is its own documented exception. Adding a second check here would
 * only duplicate that work or add a query to that one hot loop.
 */
export async function recordRoomNotification(
  db: PartnerSql,
  input: RoomNotificationInput,
): Promise<string> {
  const id = newId("rntf");
  await db.run(
    `INSERT INTO rooms_notifications
      (id, user_id, kind, request_id, decision_id, reservation_id,
       restoration_hold_id, priority_category, requester_public_name,
       last_minute, body_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::JSONB)`,
    [
      id,
      input.userId,
      input.kind,
      input.requestId ?? null,
      input.decisionId ?? null,
      input.reservationId ?? null,
      input.restorationHoldId ?? null,
      input.priorityCategory ?? null,
      input.requesterPublicName ?? null,
      input.lastMinute ?? false,
      JSON.stringify(input.body ?? {}),
    ],
  );
  await db.run(
    `INSERT INTO rooms_notification_deliveries
      (id, notification_id, channel, outcome)
     VALUES (?, ?, 'in_app', 'recorded')`,
    [newId("rdlv"), id],
  );
  await db.run(
    `INSERT INTO rooms_notification_deliveries
      (id, notification_id, channel, outcome)
     VALUES (?, ?, 'push', 'queued')`,
    [newId("rdlv"), id],
  );
  return id;
}

/**
 * Attempt every queued push AFTER the override committed. A failure is written
 * back as an outcome and flagged to coordinators; it never propagates, because
 * the override it belongs to is already permanent.
 */
export async function deliverRoomNotifications(
  db: PartnerSql,
  notificationIds: readonly string[],
): Promise<void> {
  for (const notificationId of notificationIds) {
    // Everything from here on is post-commit bookkeeping for work that already
    // succeeded. A database blip must never surface as an error on a committed
    // override or cancellation, so even this read is best-effort.
    let row: Record<string, unknown> | undefined;
    try {
      row = await db.get<Record<string, unknown>>(
        `SELECT id, user_id, kind, last_minute
           FROM rooms_notifications WHERE id = ?`,
        [notificationId],
      );
    } catch {
      continue;
    }
    if (!row) continue;
    let outcome: RoomNotificationDeliveryOutcome = "sent";
    let code: string | null = null;
    try {
      await pushSender({
        notificationId,
        userId: String(row.user_id),
        kind: String(row.kind) as RoomNotificationKind,
        lastMinute: row.last_minute === true,
      });
    } catch (error) {
      const disposition = failureCode(error);
      outcome = disposition.outcome;
      code = disposition.code;
    }
    try {
      await db.run(
        `UPDATE rooms_notification_deliveries
            SET outcome = ?, failure_code = ?, attempted_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
          WHERE notification_id = ? AND channel = 'push'`,
        [outcome, code, notificationId],
      );
    } catch {
      // The delivery row stays 'queued', which the coordinator console already
      // flags. An override is never rolled back over a bookkeeping write.
    }
  }
}
