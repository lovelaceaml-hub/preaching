import webPush, { type PushSubscription } from "web-push";

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";
import {
  decryptWorshipPayload,
  encryptWorshipPayload,
} from "@/lib/worship/crypto";
import {
  normalizePushSubscription,
  worshipPushEndpointHash,
  worshipPushFailureDisposition,
  worshipVapidConfig,
} from "@/lib/worship/push";

import { ensureRoomsSchema } from "./internals";
import {
  genericRoomsPushPayload,
  RoomsPushUnavailableError,
  type RoomPushAttempt,
  type RoomsPushSender,
} from "./notifications";
import { RoomsDataError } from "./types";

type Row = Record<string, unknown>;

function requirePostgres(db: PartnerSql): void {
  if (db.dialect !== "postgres") {
    throw new RoomsDataError(
      "push_subscription_unavailable",
      "Study Rooms notifications are unavailable.",
      503,
    );
  }
}

function endpointContext(endpointHash: Buffer): string {
  return `push-subscription:${endpointHash.toString("hex")}`;
}

function encryptedSubscriptionValues(subscription: PushSubscription) {
  const endpointHash = worshipPushEndpointHash(subscription.endpoint);
  const encrypted = encryptWorshipPayload(
    { details: JSON.stringify(subscription) },
    endpointContext(endpointHash),
  );
  return { endpointHash, ...encrypted };
}

function normalizedEndpoint(value: unknown): string {
  // A revoke/status request carries only an endpoint in its authenticated body.
  // Placeholder key material lets the shared validator enforce the same HTTPS
  // provider allow-list without pretending that the browser keys were supplied.
  return normalizePushSubscription({
    endpoint: value,
    keys: { p256dh: "A".repeat(40), auth: "A".repeat(12) },
  }).endpoint;
}

function subscriptionFromRow(row: Row): PushSubscription {
  const endpointHash = Buffer.from(row.endpoint_hash as Uint8Array);
  const payload = decryptWorshipPayload(
    {
      ciphertext: Buffer.from(row.encrypted_subscription as Uint8Array),
      iv: Buffer.from(row.encryption_iv as Uint8Array),
      authTag: Buffer.from(row.encryption_auth_tag as Uint8Array),
      keyVersion: Number(row.encryption_key_version),
    },
    endpointContext(endpointHash),
  );
  if (typeof payload.details !== "string") {
    throw new Error("Stored Study Rooms push subscription is unavailable.");
  }
  return normalizePushSubscription(JSON.parse(payload.details));
}

export async function saveRoomsPushSubscription(
  userId: string,
  input: unknown,
  db: PartnerSql = getPartnerDb(),
): Promise<{ subscribed: true }> {
  const subscription = normalizePushSubscription(input);
  const encrypted = encryptedSubscriptionValues(subscription);
  requirePostgres(db);
  await ensureRoomsSchema(db);
  const now = new Date().toISOString();
  const saved = await db.run(
    `INSERT INTO rooms_push_subscriptions (
       id, user_id, endpoint_hash, encrypted_subscription, encryption_iv,
       encryption_auth_tag, encryption_key_version, consented_at, created_at,
       last_used_at, revoked_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(endpoint_hash)
     DO UPDATE SET
       encrypted_subscription = excluded.encrypted_subscription,
       encryption_iv = excluded.encryption_iv,
       encryption_auth_tag = excluded.encryption_auth_tag,
       encryption_key_version = excluded.encryption_key_version,
       last_used_at = excluded.last_used_at,
       revoked_at = NULL
     WHERE rooms_push_subscriptions.user_id = excluded.user_id`,
    [
      newId("rps"),
      userId,
      encrypted.endpointHash,
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      encrypted.keyVersion,
      now,
      now,
      now,
    ],
  );
  if (saved.changes !== 1) {
    throw new RoomsDataError(
      "push_subscription_unavailable",
      "That browser subscription could not be saved.",
      409,
    );
  }
  return { subscribed: true };
}

export async function revokeRoomsPushSubscription(
  userId: string,
  endpointValue: unknown,
  db: PartnerSql = getPartnerDb(),
): Promise<{ unsubscribed: true }> {
  const endpoint = normalizedEndpoint(endpointValue);
  requirePostgres(db);
  await ensureRoomsSchema(db);
  await db.run(
    `UPDATE rooms_push_subscriptions
        SET revoked_at = COALESCE(revoked_at, ?)
      WHERE user_id = ? AND endpoint_hash = ?`,
    [new Date().toISOString(), userId, worshipPushEndpointHash(endpoint)],
  );
  return { unsubscribed: true };
}

export async function roomsPushSubscriptionStatus(
  userId: string,
  endpointValue: unknown,
  db: PartnerSql = getPartnerDb(),
): Promise<{ subscribed: boolean }> {
  const endpoint = normalizedEndpoint(endpointValue);
  requirePostgres(db);
  await ensureRoomsSchema(db);
  const row = await db.get<Row>(
    `SELECT id FROM rooms_push_subscriptions
      WHERE user_id = ? AND endpoint_hash = ? AND revoked_at IS NULL`,
    [userId, worshipPushEndpointHash(endpoint)],
  );
  return { subscribed: Boolean(row) };
}

export async function roomsPushPublicKey(
  db: PartnerSql = getPartnerDb(),
): Promise<{ publicKey: string }> {
  requirePostgres(db);
  await ensureRoomsSchema(db);
  return { publicKey: worshipVapidConfig().publicKey };
}

/**
 * Deliver one privacy-safe Rooms notification to every active Rooms consent.
 * The notification body is intentionally never read. Device-specific 404/410
 * responses revoke only the Rooms row; they cannot touch Worship consent.
 */
export const sendRoomsPushAttempt: RoomsPushSender = async (attempt: RoomPushAttempt) => {
  const db = getPartnerDb();
  requirePostgres(db);
  const rows = await db.all<Row>(
    `SELECT id, endpoint_hash, encrypted_subscription, encryption_iv,
            encryption_auth_tag, encryption_key_version, revoked_at
       FROM rooms_push_subscriptions
      WHERE user_id = ? AND revoked_at IS NULL
      ORDER BY created_at, id`,
    [attempt.userId],
  );
  if (rows.length === 0) throw new RoomsPushUnavailableError("No Study Rooms push consent is active.");
  const vapid = worshipVapidConfig();
  let delivered = false;
  let lastError: unknown = null;
  for (const row of rows) {
    const subscriptionId = String(row.id);
    try {
      const subscription = subscriptionFromRow(row);
      await webPush.sendNotification(subscription, genericRoomsPushPayload(), {
        TTL: 24 * 60 * 60,
        urgency: "normal",
        timeout: 10_000,
        vapidDetails: vapid,
      });
      delivered = true;
      await db.run(
        `UPDATE rooms_push_subscriptions SET last_used_at = ? WHERE id = ?`,
        [new Date().toISOString(), subscriptionId],
      );
    } catch (error) {
      lastError = error;
      const disposition = worshipPushFailureDisposition(error);
      if (disposition.revoke) {
        await db.run(
          `UPDATE rooms_push_subscriptions
              SET revoked_at = COALESCE(revoked_at, ?)
            WHERE id = ?`,
          [new Date().toISOString(), subscriptionId],
        );
      }
    }
  }
  if (delivered) return;
  if (lastError) throw lastError;
  throw new RoomsPushUnavailableError();
};
