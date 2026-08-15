import { createHash } from "node:crypto";
import webPush, { type PushSubscription } from "web-push";

import { newId } from "@/lib/partner/crypto";
import { getPartnerDb, type PartnerSql } from "@/lib/partner/db";

import {
  decryptWorshipPayload,
  encryptWorshipPayload,
} from "./crypto";
import { WorshipDataError } from "./types";

const MAX_PUSH_ATTEMPTS = 5;
const MAX_QUEUE_BATCH = 100;
const STALE_CLAIM_MINUTES = 15;
const GENERIC_PUSH_TAG = "lv-zion-update";
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const DEFAULT_PUSH_PROVIDER_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

type Row = Record<string, unknown>;

export interface WorshipPushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface WorshipPushProcessResult {
  claimed: number;
  sent: number;
  retrying: number;
  exhausted: number;
  revokedSubscriptions: number;
}

type PushSender = (
  subscription: PushSubscription,
  payload: string,
  options: {
    TTL: number;
    urgency: "normal";
    timeout: number;
    vapidDetails: WorshipPushConfig;
  },
) => Promise<unknown>;

function requiredString(
  value: unknown,
  field: string,
  maximumLength: number,
): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maximumLength
  ) {
    throw new WorshipDataError(
      "invalid_push_subscription",
      `The push ${field} is invalid.`,
    );
  }
  return value.trim();
}

function validBase64Url(
  value: unknown,
  field: string,
  minimumLength: number,
  maximumLength: number,
): string {
  const result = requiredString(value, field, maximumLength);
  if (
    result.length < minimumLength ||
    !BASE64URL_PATTERN.test(result)
  ) {
    throw new WorshipDataError(
      "invalid_push_subscription",
      `The push ${field} is invalid.`,
    );
  }
  return result;
}

function allowedPushProviderHost(hostname: string): boolean {
  const configured = (
    process.env.WORSHIP_WEB_PUSH_ALLOWED_HOSTS ?? ""
  )
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => /^[a-z0-9.-]+$/.test(item));
  return (
    DEFAULT_PUSH_PROVIDER_HOSTS.has(hostname.toLowerCase()) ||
    configured.includes(hostname.toLowerCase())
  );
}

export function normalizePushSubscription(
  value: unknown,
): PushSubscription {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WorshipDataError(
      "invalid_push_subscription",
      "The browser push subscription is invalid.",
    );
  }
  const source = value as Record<string, unknown>;
  const endpoint = requiredString(source.endpoint, "endpoint", 2_048);
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw new WorshipDataError(
      "invalid_push_subscription",
      "The push endpoint is invalid.",
    );
  }
  if (
    endpointUrl.protocol !== "https:" ||
    endpointUrl.username ||
    endpointUrl.password ||
    (endpointUrl.port && endpointUrl.port !== "443") ||
    !allowedPushProviderHost(endpointUrl.hostname)
  ) {
    throw new WorshipDataError(
      "invalid_push_subscription",
      "The push endpoint provider is not allowed.",
    );
  }
  if (
    !source.keys ||
    typeof source.keys !== "object" ||
    Array.isArray(source.keys)
  ) {
    throw new WorshipDataError(
      "invalid_push_subscription",
      "The browser push keys are invalid.",
    );
  }
  const keys = source.keys as Record<string, unknown>;
  const expirationTime = source.expirationTime;
  if (
    expirationTime !== undefined &&
    expirationTime !== null &&
    (
      typeof expirationTime !== "number" ||
      !Number.isFinite(expirationTime) ||
      expirationTime <= 0
    )
  ) {
    throw new WorshipDataError(
      "invalid_push_subscription",
      "The push expiration is invalid.",
    );
  }
  return {
    endpoint: endpointUrl.toString(),
    expirationTime:
      typeof expirationTime === "number" ? expirationTime : null,
    keys: {
      p256dh: validBase64Url(keys.p256dh, "encryption key", 40, 200),
      auth: validBase64Url(keys.auth, "authentication key", 12, 100),
    },
  };
}

export function worshipPushEndpointHash(endpoint: string): Buffer {
  return createHash("sha256").update(endpoint, "utf8").digest();
}

function endpointContext(endpointHash: Buffer): string {
  return `push-subscription:${endpointHash.toString("hex")}`;
}

function encryptedSubscriptionValues(subscription: PushSubscription): {
  endpointHash: Buffer;
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
} {
  const endpointHash = worshipPushEndpointHash(subscription.endpoint);
  const encrypted = encryptWorshipPayload(
    { details: JSON.stringify(subscription) },
    endpointContext(endpointHash),
  );
  return { endpointHash, ...encrypted };
}

export function genericWorshipPushPayload(): string {
  // Lock screens receive no schedule, role, member, department, or song detail.
  return JSON.stringify({ tag: GENERIC_PUSH_TAG });
}

export function worshipPushRetryDelayMs(attemptCount: number): number {
  const delays = [
    60_000,
    5 * 60_000,
    30 * 60_000,
    2 * 60 * 60_000,
  ];
  return delays[Math.max(0, Math.min(delays.length - 1, attemptCount - 1))]!;
}

function errorStatusCode(error: unknown): number | null {
  if (
    error &&
    typeof error === "object" &&
    "statusCode" in error &&
    Number.isInteger(Number(error.statusCode))
  ) {
    return Number(error.statusCode);
  }
  return null;
}

export function worshipPushFailureDisposition(error: unknown): {
  revoke: boolean;
  code: string;
} {
  const status = errorStatusCode(error);
  if (status === 404 || status === 410) {
    return { revoke: true, code: `subscription_${status}` };
  }
  if (status && status >= 400 && status <= 599) {
    return { revoke: false, code: `provider_${status}` };
  }
  return { revoke: false, code: "delivery_failed" };
}

export function publicWorshipPushKey(): string {
  const publicKey = process.env.WORSHIP_WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  if (
    !publicKey ||
    publicKey.length < 40 ||
    publicKey.length > 200 ||
    !BASE64URL_PATTERN.test(publicKey)
  ) {
    throw new Error("WORSHIP_WEB_PUSH_VAPID_PUBLIC_KEY is not configured.");
  }
  return publicKey;
}

function configuredVapid(): WorshipPushConfig {
  const publicKey = publicWorshipPushKey();
  const privateKey = process.env.WORSHIP_WEB_PUSH_VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.WORSHIP_WEB_PUSH_SUBJECT?.trim();
  if (
    !privateKey ||
    privateKey.length < 20 ||
    privateKey.length > 200 ||
    !BASE64URL_PATTERN.test(privateKey)
  ) {
    throw new Error("WORSHIP_WEB_PUSH_VAPID_PRIVATE_KEY is not configured.");
  }
  if (
    !subject ||
    subject.length > 500 ||
    (!subject.startsWith("mailto:") && !subject.startsWith("https://"))
  ) {
    throw new Error("WORSHIP_WEB_PUSH_SUBJECT is not configured.");
  }
  return { publicKey, privateKey, subject };
}

/** Shared server-side VAPID configuration for module-scoped push transports. */
export function worshipVapidConfig(): WorshipPushConfig {
  return configuredVapid();
}

function requirePostgres(db: PartnerSql): void {
  if (db.dialect !== "postgres") {
    throw new Error("Worship push delivery requires PostgreSQL.");
  }
}

export async function saveWorshipPushSubscription(
  userId: string,
  input: unknown,
): Promise<{ subscribed: true }> {
  const subscription = normalizePushSubscription(input);
  const encrypted = encryptedSubscriptionValues(subscription);
  const now = new Date().toISOString();
  const db = getPartnerDb();
  requirePostgres(db);
  const saved = await db.run(
    `INSERT INTO worship_push_subscriptions (
       id, user_id, endpoint_hash, encrypted_subscription, encryption_iv,
       encryption_auth_tag, encryption_key_version, created_at, last_used_at,
       revoked_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(endpoint_hash)
     DO UPDATE SET
       user_id = excluded.user_id,
       encrypted_subscription = excluded.encrypted_subscription,
       encryption_iv = excluded.encryption_iv,
       encryption_auth_tag = excluded.encryption_auth_tag,
       encryption_key_version = excluded.encryption_key_version,
       last_used_at = excluded.last_used_at,
       revoked_at = NULL
     WHERE worship_push_subscriptions.user_id = excluded.user_id`,
    [
      newId("wps"),
      userId,
      encrypted.endpointHash,
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      encrypted.keyVersion,
      now,
      now,
    ],
  );
  if (saved.changes !== 1) {
    throw new WorshipDataError(
      "push_subscription_unavailable",
      "That browser subscription could not be saved.",
      409,
    );
  }
  return { subscribed: true };
}

export async function revokeWorshipPushSubscription(
  userId: string,
  endpointValue: unknown,
): Promise<{ unsubscribed: true }> {
  const endpoint = requiredString(endpointValue, "endpoint", 2_048);
  let normalizedEndpoint: string;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:") throw new Error("not secure");
    normalizedEndpoint = url.toString();
  } catch {
    throw new WorshipDataError(
      "invalid_push_subscription",
      "The push endpoint is invalid.",
    );
  }
  const db = getPartnerDb();
  requirePostgres(db);
  await db.run(
    `UPDATE worship_push_subscriptions
        SET revoked_at = COALESCE(revoked_at, ?)
      WHERE user_id = ? AND endpoint_hash = ?`,
    [
      new Date().toISOString(),
      userId,
      worshipPushEndpointHash(normalizedEndpoint),
    ],
  );
  return { unsubscribed: true };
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
    throw new Error("Stored push subscription is unavailable.");
  }
  return normalizePushSubscription(JSON.parse(payload.details));
}

async function claimNotifications(
  db: PartnerSql,
  now: string,
  limit: number,
): Promise<Row[]> {
  return db.all<Row>(
    `WITH candidates AS (
       SELECT notification.id
         FROM worship_notifications notification
         LEFT JOIN worship_member_preferences preferences
           ON preferences.user_id = notification.recipient_user_id
         LEFT JOIN worship_organization_settings organization
           ON organization.id = 'organization'
        WHERE (
            notification.notification_type = 'test_alert'
            OR (
              COALESCE(organization.alerts_enabled, TRUE) = TRUE
              AND preferences.alerts_enabled = TRUE
              AND (
                (notification.notification_type IN ('assignment_published', 'assignment_changed')
                  AND preferences.assignment_alerts_enabled = TRUE)
                OR (notification.notification_type = 'duty_reminder'
                  AND preferences.timed_reminders_enabled = TRUE)
                OR (notification.notification_type IN (
                      'change_requested', 'change_resolved', 'change_request_update',
                      'department_change_request', 'availability_exception_requested'
                    ) AND preferences.change_request_updates_enabled = TRUE)
                OR notification.notification_type IN (
                  'assignment_acknowledged', 'song_plan_finalized',
                  'song_plan_reopened', 'roster_confirmation_required', 'invitation'
                )
              )
            )
          ) AND (
          (
            notification.push_state IN ('queued', 'failed')
            AND COALESCE(notification.push_not_before, notification.created_at) <= ?
            AND notification.push_attempt_count < ?
          ) OR (
          notification.push_state = 'sending'
          AND notification.push_claimed_at < (?::TIMESTAMPTZ - INTERVAL '${STALE_CLAIM_MINUTES} minutes')
          AND notification.push_attempt_count < ?
          )
        )
        ORDER BY COALESCE(notification.push_not_before, notification.created_at),
                 notification.created_at,
                 notification.id
        LIMIT ?
        FOR UPDATE OF notification SKIP LOCKED
     )
     UPDATE worship_notifications notification
        SET push_state = 'sending',
            push_attempt_count = push_attempt_count + 1,
            push_claimed_at = ?,
            push_not_before = NULL,
            last_error_code = NULL
       FROM candidates
      WHERE notification.id = candidates.id
     RETURNING notification.id, notification.recipient_user_id,
               notification.push_attempt_count`,
    [now, MAX_PUSH_ATTEMPTS, now, MAX_PUSH_ATTEMPTS, limit, now],
  );
}

export async function enqueueDueWorshipReminders(
  options: { now?: Date; db?: PartnerSql } = {},
): Promise<number> {
  const db = options.db ?? getPartnerDb();
  requirePostgres(db);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  // Production's confirmed Supabase scheduler runs every five minutes. A
  // ten-minute durable catch-up window absorbs scheduler jitter; the unique
  // recipient/dedupe key keeps retries idempotent.
  const windowStart = new Date(now.getTime() - 10 * 60_000).toISOString();
  const result = await db.run(
    `INSERT INTO worship_notifications
      (id, recipient_user_id, notification_type, service_id, assignment_id,
       dedupe_key, push_state, push_not_before, created_at)
     SELECT
       'wntf_' || md5(assignment.id || ':reminder:' || reminder_offset.minutes::TEXT),
       roster.user_id,
       'duty_reminder',
       assignment.service_id,
       assignment.id,
       'duty-reminder:' || assignment.id || ':v' || assignment.assignment_version::TEXT
         || ':' || reminder_offset.minutes::TEXT,
       'queued',
       ?,
       ?
     FROM worship_assignments assignment
     JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
     JOIN worship_services service ON service.id = assignment.service_id
     JOIN worship_member_preferences preferences ON preferences.user_id = roster.user_id
     CROSS JOIN LATERAL unnest(preferences.reminder_offsets_minutes) AS reminder_offset(minutes)
    WHERE assignment.state IN ('published', 'change_requested')
      AND service.state IN ('published', 'changed')
      AND preferences.alerts_enabled = TRUE
      AND preferences.timed_reminders_enabled = TRUE
      AND ((service.service_date + service.local_start_time) AT TIME ZONE service.timezone
           - (reminder_offset.minutes * INTERVAL '1 minute')) > ?::TIMESTAMPTZ
      AND ((service.service_date + service.local_start_time) AT TIME ZONE service.timezone
           - (reminder_offset.minutes * INTERVAL '1 minute')) <= ?::TIMESTAMPTZ
    ON CONFLICT(recipient_user_id, dedupe_key) DO NOTHING`,
    [nowIso, nowIso, windowStart, nowIso],
  );
  return result.changes;
}

async function ensureDeliveries(
  db: PartnerSql,
  notificationId: string,
  recipientUserId: string,
  now: string,
): Promise<void> {
  await db.run(
    `INSERT INTO worship_push_deliveries (
       notification_id, subscription_id, state, attempt_count,
       created_at, updated_at
     )
     SELECT ?, subscription.id, 'queued', 0, ?, ?
       FROM worship_push_subscriptions subscription
      WHERE subscription.user_id = ?
        AND subscription.revoked_at IS NULL
     ON CONFLICT(notification_id, subscription_id) DO NOTHING`,
    [notificationId, now, now, recipientUserId],
  );
}

async function deliveryRows(
  db: PartnerSql,
  notificationId: string,
  now: string,
): Promise<Row[]> {
  return db.all<Row>(
    `SELECT
       delivery.notification_id,
       delivery.subscription_id,
       delivery.state,
       delivery.attempt_count,
       subscription.endpoint_hash,
       subscription.encrypted_subscription,
       subscription.encryption_iv,
       subscription.encryption_auth_tag,
       subscription.encryption_key_version,
       subscription.revoked_at
     FROM worship_push_deliveries delivery
     JOIN worship_push_subscriptions subscription
       ON subscription.id = delivery.subscription_id
    WHERE delivery.notification_id = ?
      AND delivery.attempt_count < ?
      AND (
        (
          delivery.state IN ('queued', 'failed')
          AND COALESCE(delivery.not_before, delivery.created_at) <= ?
        )
        OR (
          delivery.state = 'sending'
          AND delivery.claimed_at < (?::TIMESTAMPTZ - INTERVAL '${STALE_CLAIM_MINUTES} minutes')
        )
      )
    ORDER BY delivery.created_at, delivery.subscription_id`,
    [notificationId, MAX_PUSH_ATTEMPTS, now, now],
  );
}

async function completeNotification(
  db: PartnerSql,
  notificationId: string,
  notificationAttempt: number,
  now: string,
): Promise<"sent" | "retrying" | "exhausted"> {
  const retryable = await db.get<Row>(
    `SELECT
       COUNT(*)::INTEGER AS retryable_count,
       MIN(not_before) AS next_attempt
     FROM worship_push_deliveries
     WHERE notification_id = ?
       AND state = 'failed'
       AND attempt_count < ?`,
    [notificationId, MAX_PUSH_ATTEMPTS],
  );
  const retryableCount = Number(retryable?.retryable_count ?? 0);
  if (retryableCount > 0 && notificationAttempt < MAX_PUSH_ATTEMPTS) {
    const nextAttempt = retryable?.next_attempt
      ? new Date(String(retryable.next_attempt)).toISOString()
      : new Date(
        Date.parse(now) + worshipPushRetryDelayMs(notificationAttempt),
      ).toISOString();
    await db.run(
      `UPDATE worship_notifications
          SET push_state = 'failed',
              push_not_before = ?,
              push_claimed_at = NULL,
              last_error_code = 'delivery_retry'
        WHERE id = ? AND push_state = 'sending'`,
      [nextAttempt, notificationId],
    );
    return "retrying";
  }

  const exhausted = await db.get<Row>(
    `SELECT COUNT(*)::INTEGER AS exhausted_count
       FROM worship_push_deliveries
      WHERE notification_id = ?
        AND state = 'failed'
        AND attempt_count >= ?`,
    [notificationId, MAX_PUSH_ATTEMPTS],
  );
  if (Number(exhausted?.exhausted_count ?? 0) > 0) {
    await db.run(
      `UPDATE worship_notifications
          SET push_state = 'failed',
              push_not_before = NULL,
              push_claimed_at = NULL,
              last_error_code = 'max_attempts'
        WHERE id = ? AND push_state = 'sending'`,
      [notificationId],
    );
    return "exhausted";
  }

  await db.run(
    `UPDATE worship_notifications
        SET push_state = 'sent',
            push_not_before = NULL,
            push_claimed_at = NULL,
            push_sent_at = ?,
            last_error_code = NULL
      WHERE id = ? AND push_state = 'sending'`,
    [now, notificationId],
  );
  return "sent";
}

export async function processWorshipPushQueue(
  options: {
    limit?: number;
    now?: Date;
    sender?: PushSender;
    vapid?: WorshipPushConfig;
  } = {},
): Promise<WorshipPushProcessResult> {
  const db = getPartnerDb();
  requirePostgres(db);
  const vapid = options.vapid ?? configuredVapid();
  const sender: PushSender =
    options.sender ??
    ((subscription, payload, sendOptions) =>
      webPush.sendNotification(subscription, payload, sendOptions));
  const limit = Math.max(
    1,
    Math.min(MAX_QUEUE_BATCH, Math.floor(options.limit ?? 25)),
  );
  const now = (options.now ?? new Date()).toISOString();
  const claimed = await db.transaction((tx) =>
    claimNotifications(tx, now, limit));
  const result: WorshipPushProcessResult = {
    claimed: claimed.length,
    sent: 0,
    retrying: 0,
    exhausted: 0,
    revokedSubscriptions: 0,
  };

  for (const notification of claimed) {
    const notificationId = String(notification.id);
    const recipientUserId = String(notification.recipient_user_id);
    const notificationAttempt = Number(notification.push_attempt_count);
    await ensureDeliveries(db, notificationId, recipientUserId, now);
    const deliveries = await deliveryRows(db, notificationId, now);

    for (const delivery of deliveries) {
      const subscriptionId = String(delivery.subscription_id);
      const attemptCount = Number(delivery.attempt_count) + 1;
      if (delivery.revoked_at) {
        await db.run(
          `UPDATE worship_push_deliveries
              SET state = 'skipped', claimed_at = NULL,
                  last_error_code = 'subscription_revoked', updated_at = ?
            WHERE notification_id = ? AND subscription_id = ?`,
          [now, notificationId, subscriptionId],
        );
        continue;
      }
      await db.run(
        `UPDATE worship_push_deliveries
            SET state = 'sending', attempt_count = attempt_count + 1,
                claimed_at = ?, not_before = NULL, last_error_code = NULL,
                updated_at = ?
          WHERE notification_id = ? AND subscription_id = ?
            AND state IN ('queued', 'failed', 'sending')`,
        [now, now, notificationId, subscriptionId],
      );

      try {
        const subscription = subscriptionFromRow(delivery);
        await sender(subscription, genericWorshipPushPayload(), {
          TTL: 24 * 60 * 60,
          urgency: "normal",
          timeout: 10_000,
          vapidDetails: vapid,
        });
        await db.run(
          `UPDATE worship_push_deliveries
              SET state = 'sent', claimed_at = NULL, sent_at = ?,
                  last_error_code = NULL, updated_at = ?
            WHERE notification_id = ? AND subscription_id = ?`,
          [now, now, notificationId, subscriptionId],
        );
        await db.run(
          `UPDATE worship_push_subscriptions
              SET last_used_at = ?
            WHERE id = ?`,
          [now, subscriptionId],
        );
      } catch (error) {
        const disposition = worshipPushFailureDisposition(error);
        if (disposition.revoke) {
          await db.transaction(async (tx) => {
            await tx.run(
              `UPDATE worship_push_subscriptions
                  SET revoked_at = COALESCE(revoked_at, ?)
                WHERE id = ?`,
              [now, subscriptionId],
            );
            await tx.run(
              `UPDATE worship_push_deliveries
                  SET state = 'skipped', claimed_at = NULL,
                      last_error_code = ?, updated_at = ?
                WHERE notification_id = ? AND subscription_id = ?`,
              [
                disposition.code,
                now,
                notificationId,
                subscriptionId,
              ],
            );
          });
          result.revokedSubscriptions += 1;
          continue;
        }
        const finalAttempt = attemptCount >= MAX_PUSH_ATTEMPTS;
        const retryAt = finalAttempt
          ? null
          : new Date(
            Date.parse(now) + worshipPushRetryDelayMs(attemptCount),
          ).toISOString();
        await db.run(
          `UPDATE worship_push_deliveries
              SET state = 'failed', claimed_at = NULL, not_before = ?,
                  last_error_code = ?, updated_at = ?
            WHERE notification_id = ? AND subscription_id = ?`,
          [
            retryAt,
            disposition.code,
            now,
            notificationId,
            subscriptionId,
          ],
        );
      }
    }

    const outcome = await completeNotification(
      db,
      notificationId,
      notificationAttempt,
      now,
    );
    result[outcome] += 1;
  }

  return result;
}
