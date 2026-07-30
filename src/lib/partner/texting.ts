import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import twilio from "twilio";
import {
  decodeBase64Key,
  decryptPhone,
  encryptPhone,
  normalizeNorthAmericanPhone,
  phoneLookupHash,
} from "./contact";
import { newId } from "./crypto";
import { getPartnerDb, type PartnerSql } from "./db";
import { PartnerError, type PartnerActor } from "./types";
import { requireRecentAuthentication } from "./reauth";

type Row = Record<string, unknown>;
type ReminderPreferences = {
  availability: boolean;
  publication: boolean;
  confirmation: boolean;
  assignmentChange: boolean;
};

const DEFAULT_PREFERENCES: ReminderPreferences = {
  availability: true,
  publication: true,
  confirmation: true,
  assignmentChange: true,
};

function at(): string {
  return new Date().toISOString();
}

const DELIVERY_STATUS_RANK: Record<string, number> = {
  queued: 0,
  accepted: 1,
  sent: 2,
  delivered: 3,
  undelivered: 3,
  failed: 3,
};

export function shouldApplyDeliveryStatus(current: string, next: string): boolean {
  if (!(next in DELIVERY_STATUS_RANK)) return false;
  if (["delivered", "undelivered", "failed"].includes(current)) return false;
  return DELIVERY_STATUS_RANK[next] >= (DELIVERY_STATUS_RANK[current] ?? -1);
}

export function isStopCommand(value: string): boolean {
  return ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]
    .includes(value.trim().toUpperCase());
}

export function recoverAmbiguousDelivery(providerMessageId: unknown) {
  return providerMessageId
    ? { status: "sent" as const, errorCode: null }
    : { status: "failed" as const, errorCode: "provider_result_unknown" as const };
}

function lookupKey(): Buffer {
  return decodeBase64Key(
    process.env.PARTNER_PHONE_LOOKUP_KEY ?? "",
    32,
    "PARTNER_PHONE_LOOKUP_KEY",
  );
}

function encryptionKey() {
  return {
    version: 1,
    key: decodeBase64Key(
      process.env.PARTNER_PHONE_ENCRYPTION_KEY_V1 ?? "",
      32,
      "PARTNER_PHONE_ENCRYPTION_KEY_V1",
    ),
  };
}

function requiredTwilioConfig() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const verifyServiceSid = process.env.TWILIO_VERIFY_SERVICE_SID;
  const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
  if (!accountSid || !authToken) throw new Error("Twilio account credentials are not configured.");
  return {
    client: twilio(accountSid, authToken),
    authToken,
    verifyServiceSid,
    messagingServiceSid,
  };
}

function normalizePreferences(value: unknown): ReminderPreferences {
  const row = value && typeof value === "object" ? value as Row : {};
  return {
    availability: row.availability !== false,
    publication: row.publication !== false,
    confirmation: row.confirmation !== false,
    assignmentChange: row.assignmentChange !== false,
  };
}

function encryptPreferences(preferences: ReminderPreferences, context: string) {
  const key = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key.key, iv);
  cipher.setAAD(Buffer.from(`preaching-partner-preferences:v1:${context}`, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(preferences), "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext,
    iv,
    authTag: cipher.getAuthTag(),
    keyVersion: key.version,
  };
}

function decryptPreferences(row: Row, context: string): ReminderPreferences {
  const key = encryptionKey();
  if (Number(row.encryption_key_version) !== key.version) {
    throw new Error("Reminder preference encryption key is unavailable.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key.key, Buffer.from(row.encryption_iv as Uint8Array));
  decipher.setAAD(Buffer.from(`preaching-partner-preferences:v1:${context}`, "utf8"));
  decipher.setAuthTag(Buffer.from(row.encryption_auth_tag as Uint8Array));
  const value = Buffer.concat([
    decipher.update(Buffer.from(row.encrypted_preferences as Uint8Array)),
    decipher.final(),
  ]).toString("utf8");
  return normalizePreferences(JSON.parse(value));
}

function requirePostgres(db: PartnerSql) {
  if (db.dialect !== "postgres") {
    throw new PartnerError(
      "postgres_required",
      "Encrypted texting requires the pilot Postgres database.",
      503,
    );
  }
}

export async function startPhoneVerification(
  actor: PartnerActor,
  phoneValue: unknown,
) {
  const phone = normalizeNorthAmericanPhone(String(phoneValue ?? ""));
  const db = getPartnerDb();
  requirePostgres(db);
  const currentIdentity = await db.get<Row>(
    "SELECT id FROM partner_phone_identities WHERE user_id = ? AND replaced_at IS NULL",
    [actor.user.id],
  );
  if (currentIdentity) {
    await requireRecentAuthentication(actor, "replacing your phone number");
  }
  const config = requiredTwilioConfig();
  if (!config.verifyServiceSid) throw new Error("TWILIO_VERIFY_SERVICE_SID is not configured.");
  const verification = await config.client.verify.v2
    .services(config.verifyServiceSid)
    .verifications.create({ to: phone, channel: "sms" });
  const id = newId("pva");
  const encrypted = encryptPhone(phone, encryptionKey(), `verification:${id}:${actor.user.id}`);
  await db.run(
    `INSERT INTO partner_phone_verification_attempts
      (id, user_id, provider_verification_id, phone_lookup_hash, encrypted_phone,
       encryption_iv, encryption_auth_tag, encryption_key_version, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      actor.user.id,
      verification.sid,
      phoneLookupHash(phone, lookupKey()),
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      encrypted.keyVersion,
      new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    ],
  );
  return { id, status: "pending", expiresInMinutes: 10 };
}

export async function completePhoneVerification(
  actor: PartnerActor,
  input: Row,
) {
  const attemptId = typeof input.verificationId === "string" ? input.verificationId : "";
  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (!/^[A-Za-z0-9_-]{4,10}$/.test(code)) {
    throw new PartnerError("invalid_code", "Enter the verification code.");
  }
  const db = getPartnerDb();
  requirePostgres(db);
  const attempt = await db.get<Row>(
    `SELECT * FROM partner_phone_verification_attempts
      WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?`,
    [attemptId, actor.user.id, at()],
  );
  if (!attempt) throw new PartnerError("verification_unavailable", "That verification expired.", 409);
  const phone = decryptPhone({
    ciphertext: Buffer.from(attempt.encrypted_phone as Uint8Array),
    iv: Buffer.from(attempt.encryption_iv as Uint8Array),
    authTag: Buffer.from(attempt.encryption_auth_tag as Uint8Array),
    keyVersion: Number(attempt.encryption_key_version),
  }, encryptionKey(), `verification:${attempt.id}:${actor.user.id}`);
  const config = requiredTwilioConfig();
  if (!config.verifyServiceSid) throw new Error("TWILIO_VERIFY_SERVICE_SID is not configured.");
  const checked = await config.client.verify.v2
    .services(config.verifyServiceSid)
    .verificationChecks.create({ to: phone, code });
  if (checked.status !== "approved") {
    await db.run(
      `UPDATE partner_phone_verification_attempts
          SET status = 'failed', completed_at = ?,
              phone_lookup_hash = ?, encrypted_phone = ?,
              encryption_iv = ?, encryption_auth_tag = ?
        WHERE id = ?`,
      [at(), randomBytes(32), randomBytes(32), randomBytes(12), randomBytes(16), attemptId],
    );
    throw new PartnerError("invalid_code", "The verification code was not accepted.", 409);
  }

  const preferences = normalizePreferences(input.preferences);
  await db.transaction(async (tx) => {
    const identityId = newId("phi");
    await tx.run(
      `UPDATE partner_phone_identities
          SET replaced_at = ?, replaced_by_identity_id = ?,
              phone_lookup_hash = ?, encrypted_phone = ?,
              encryption_iv = ?, encryption_auth_tag = ?
        WHERE user_id = ? AND replaced_at IS NULL`,
      [
        at(),
        identityId,
        randomBytes(32),
        randomBytes(32),
        randomBytes(12),
        randomBytes(16),
        actor.user.id,
      ],
    );
    const encrypted = encryptPhone(phone, encryptionKey(), `person:${actor.user.id}`);
    await tx.run(
      `INSERT INTO partner_phone_identities
        (id, user_id, phone_lookup_hash, encrypted_phone, encryption_iv,
         encryption_auth_tag, encryption_key_version, bound_via, bound_at,
         bound_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'self_service', ?, ?)`,
      [
        identityId,
        actor.user.id,
        phoneLookupHash(phone, lookupKey()),
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
        at(),
        actor.user.id,
      ],
    );
    const encryptedPrefs = encryptPreferences(preferences, `identity:${identityId}`);
    await tx.run(
      `INSERT INTO partner_contact_preferences
        (id, phone_identity_id, encrypted_preferences, encryption_iv,
         encryption_auth_tag, encryption_key_version, reminder_consent_granted_at,
         consent_recorded_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId("cpr"),
        identityId,
        encryptedPrefs.ciphertext,
        encryptedPrefs.iv,
        encryptedPrefs.authTag,
        encryptedPrefs.keyVersion,
        at(),
        actor.user.id,
      ],
    );
    await tx.run(
      `UPDATE partner_phone_verification_attempts
          SET status = 'approved', completed_at = ?,
              phone_lookup_hash = ?, encrypted_phone = ?,
              encryption_iv = ?, encryption_auth_tag = ?
        WHERE id = ?`,
      [at(), randomBytes(32), randomBytes(32), randomBytes(12), randomBytes(16), attemptId],
    );
  });
  return { verified: true, remindersEnabled: true, preferences };
}

export async function getTextingPreferences(actor: PartnerActor) {
  const db = getPartnerDb();
  if (db.dialect !== "postgres") {
    return { phoneConnected: false, remindersEnabled: false, preferences: DEFAULT_PREFERENCES };
  }
  const row = await db.get<Row>(
    `SELECT preference.*, identity.id AS identity_id
       FROM partner_phone_identities identity
       LEFT JOIN partner_contact_preferences preference
         ON preference.phone_identity_id = identity.id
      WHERE identity.user_id = ? AND identity.replaced_at IS NULL`,
    [actor.user.id],
  );
  if (!row?.identity_id) {
    return { phoneConnected: false, remindersEnabled: false, preferences: DEFAULT_PREFERENCES };
  }
  return {
    phoneConnected: true,
    remindersEnabled: Boolean(
      row.reminder_consent_granted_at && !row.reminder_consent_withdrawn_at,
    ),
    preferences: row.encrypted_preferences
      ? decryptPreferences(row, `identity:${row.identity_id}`)
      : DEFAULT_PREFERENCES,
  };
}

export async function updateTextingPreferences(actor: PartnerActor, input: Row) {
  const db = getPartnerDb();
  requirePostgres(db);
  const row = await db.get<Row>(
    `SELECT preference.id AS preference_id, identity.id AS identity_id
       FROM partner_phone_identities identity
       JOIN partner_contact_preferences preference ON preference.phone_identity_id = identity.id
      WHERE identity.user_id = ? AND identity.replaced_at IS NULL`,
    [actor.user.id],
  );
  if (!row) throw new PartnerError("phone_required", "Verify a phone number first.", 409);
  const preferences = normalizePreferences(input.preferences);
  const enabled = input.enabled !== false;
  const encrypted = encryptPreferences(preferences, `identity:${row.identity_id}`);
  await db.run(
    `UPDATE partner_contact_preferences
        SET encrypted_preferences = ?, encryption_iv = ?, encryption_auth_tag = ?,
            encryption_key_version = ?, reminder_consent_granted_at = ?,
            reminder_consent_withdrawn_at = ?, consent_recorded_by_user_id = ?,
            updated_at = ?
      WHERE id = ?`,
    [
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      encrypted.keyVersion,
      enabled ? at() : null,
      enabled ? null : at(),
      actor.user.id,
      at(),
      row.preference_id,
    ],
  );
  return { phoneConnected: true, remindersEnabled: enabled, preferences };
}

export async function deleteTextingPhone(actor: PartnerActor) {
  const db = getPartnerDb();
  requirePostgres(db);
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE partner_contact_preferences
          SET reminder_consent_withdrawn_at = ?, updated_at = ?
        WHERE phone_identity_id IN (
          SELECT id FROM partner_phone_identities
          WHERE user_id = ? AND replaced_at IS NULL
        )`,
      [at(), at(), actor.user.id],
    );
    await tx.run(
      `UPDATE partner_phone_identities
          SET replaced_at = ?,
              phone_lookup_hash = ?, encrypted_phone = ?,
              encryption_iv = ?, encryption_auth_tag = ?
        WHERE user_id = ? AND replaced_at IS NULL`,
      [
        at(),
        randomBytes(32),
        randomBytes(32),
        randomBytes(12),
        randomBytes(16),
        actor.user.id,
      ],
    );
    await tx.run(
      `UPDATE partner_phone_verification_attempts
          SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END,
              completed_at = COALESCE(completed_at, ?),
              phone_lookup_hash = ?, encrypted_phone = ?,
              encryption_iv = ?, encryption_auth_tag = ?
        WHERE user_id = ?`,
      [
        at(),
        randomBytes(32),
        randomBytes(32),
        randomBytes(12),
        randomBytes(16),
        actor.user.id,
      ],
    );
  });
  return { phoneConnected: false, remindersEnabled: false };
}

export function validateTwilioWebhook(
  signature: string | null,
  url: string,
  parameters: Record<string, string>,
): boolean {
  const { authToken } = requiredTwilioConfig();
  return Boolean(signature && twilio.validateRequest(authToken, signature, url, parameters));
}

export async function recordTwilioWebhook(parameters: Record<string, string>) {
  const db = getPartnerDb();
  requirePostgres(db);
  const providerEventId = parameters.MessageSid
    ? `${parameters.MessageSid}:${parameters.MessageStatus || parameters.SmsStatus || "inbound"}`
    : createHash("sha256").update(JSON.stringify(parameters)).digest("hex");
  const payloadHash = createHash("sha256")
    .update(JSON.stringify(Object.entries(parameters).sort()), "utf8")
    .digest();
  return db.transaction(async (tx) => {
    const delivery = parameters.MessageSid
      ? await tx.get<Row>(
        `SELECT id FROM partner_reminder_deliveries
          WHERE provider = 'twilio' AND provider_message_id = ?`,
        [parameters.MessageSid],
      )
      : undefined;
    const inserted = await tx.run(
      `INSERT INTO partner_twilio_webhook_events
        (id, provider_event_id, provider_message_id, reminder_delivery_id,
         event_type, payload_hash, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(provider_event_id) DO NOTHING`,
      [
        newId("twh"),
        providerEventId,
        parameters.MessageSid || null,
        delivery?.id ?? null,
        parameters.MessageStatus || parameters.SmsStatus || "inbound",
        payloadHash,
        at(),
      ],
    );
    if (inserted.changes !== 1) return { duplicate: true };

    const status = parameters.MessageStatus || parameters.SmsStatus;
    if (parameters.MessageSid && status) {
      const current = await tx.get<Row>(
        `SELECT status FROM partner_reminder_deliveries
          WHERE provider = 'twilio' AND provider_message_id = ?`,
        [parameters.MessageSid],
      );
      if (current && shouldApplyDeliveryStatus(String(current.status), status)) {
        await tx.run(
          `UPDATE partner_reminder_deliveries
              SET status = ?, updated_at = ?
            WHERE provider = 'twilio' AND provider_message_id = ?`,
          [status, at(), parameters.MessageSid],
        );
      }
    }

    const body = (parameters.Body || "").trim().toUpperCase();
    if (parameters.From && isStopCommand(body)) {
      const hash = phoneLookupHash(normalizeNorthAmericanPhone(parameters.From), lookupKey());
      await tx.run(
        `UPDATE partner_contact_preferences
            SET reminder_consent_withdrawn_at = ?, updated_at = ?
          WHERE phone_identity_id IN (
            SELECT id FROM partner_phone_identities
            WHERE phone_lookup_hash = ? AND replaced_at IS NULL
          )`,
        [at(), at(), hash],
      );
    }
    return { duplicate: false };
  });
}

function messageFor(jobType: string): string {
  if (jobType === "availability") {
    return "Preaching Companion: Please confirm your Monday–Sunday availability for next week.";
  }
  if (jobType === "publication") {
    return "Preaching Companion: Your schedule was published. Open the app to review and confirm.";
  }
  if (jobType === "assignment_change") {
    return "Preaching Companion: Your assignment changed. Open the app to review and confirm again.";
  }
  return "Preaching Companion: Please complete today’s confirmation in the app.";
}

function losAngelesClock() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    weekday: values.weekday,
    date: `${values.year}-${values.month}-${values.day}`,
    hour: Number(values.hour),
  };
}

async function queueFridayAvailabilityReminders(db: PartnerSql) {
  const clock = losAngelesClock();
  if (clock.weekday !== "Fri" || clock.hour < 18) return 0;
  const friday = new Date(`${clock.date}T12:00:00Z`);
  friday.setUTCDate(friday.getUTCDate() + 3);
  const weekStart = friday.toISOString().slice(0, 10);
  const candidates = await db.all<Row>(
    `SELECT placement.user_id, preference.id AS preference_id
       FROM partner_roster_placements placement
       JOIN partner_phone_identities identity
         ON identity.user_id = placement.user_id AND identity.replaced_at IS NULL
       JOIN partner_contact_preferences preference
         ON preference.phone_identity_id = identity.id
      WHERE placement.ended_at IS NULL
        AND preference.reminder_consent_granted_at IS NOT NULL
        AND preference.reminder_consent_withdrawn_at IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM partner_availability_template_confirmations confirmation
          WHERE confirmation.user_id = placement.user_id
            AND confirmation.week_start = ?::DATE
        )`,
    [weekStart],
  );
  let queued = 0;
  for (const candidate of candidates) {
    const result = await db.run(
      `INSERT INTO partner_reminder_jobs
        (id, user_id, job_type, contact_preference_id, scheduled_for, idempotency_key)
       VALUES (?, ?, 'availability', ?, ?, ?)
       ON CONFLICT(idempotency_key) DO NOTHING`,
      [
        newId("rem"),
        candidate.user_id,
        candidate.preference_id,
        at(),
        `availability:${candidate.user_id}:${weekStart}`,
      ],
    );
    queued += result.changes;
  }
  return queued;
}

export async function processReminderJobs(baseUrl: string) {
  const db = getPartnerDb();
  requirePostgres(db);
  await queueFridayAvailabilityReminders(db);
  const clock = losAngelesClock();
  if (clock.hour < 8 || clock.hour >= 20) {
    return { processed: 0, sent: 0, deferredForQuietHours: true };
  }
  const config = requiredTwilioConfig();
  if (!config.messagingServiceSid) {
    throw new Error("TWILIO_MESSAGING_SERVICE_SID is not configured.");
  }
  await db.run(
    `UPDATE partner_reminder_jobs
        SET status = 'queued', updated_at = ?
      WHERE status = 'processing'
        AND updated_at < (?::TIMESTAMPTZ - INTERVAL '15 minutes')`,
    [at(), at()],
  );
  const jobs = await db.all<Row>(
    `WITH candidates AS (
       SELECT job.id
         FROM partner_reminder_jobs job
         JOIN partner_contact_preferences preference
           ON preference.id = job.contact_preference_id
         JOIN partner_phone_identities identity
           ON identity.id = preference.phone_identity_id
        WHERE (
                job.status = 'queued'
                OR (
                  job.status = 'failed'
                  AND job.attempt_count < 3
                  AND job.last_error_code LIKE 'retryable:%'
                )
              )
          AND job.scheduled_for <= ?
          AND identity.replaced_at IS NULL
        ORDER BY job.scheduled_for
        FOR UPDATE SKIP LOCKED
        LIMIT 50
     ),
     claimed AS (
       UPDATE partner_reminder_jobs job
          SET status = 'processing', updated_at = ?
        WHERE job.id IN (SELECT id FROM candidates)
        RETURNING job.*
     )
     SELECT claimed.*, preference.encrypted_preferences, preference.encryption_iv,
            preference.encryption_auth_tag, preference.encryption_key_version,
            preference.reminder_consent_granted_at, preference.reminder_consent_withdrawn_at,
            identity.id AS identity_id, identity.encrypted_phone, identity.encryption_iv AS phone_iv,
            identity.encryption_auth_tag AS phone_auth_tag,
            identity.encryption_key_version AS phone_key_version
       FROM claimed
       JOIN partner_contact_preferences preference ON preference.id = claimed.contact_preference_id
       JOIN partner_phone_identities identity ON identity.id = preference.phone_identity_id
      WHERE identity.replaced_at IS NULL
      ORDER BY claimed.scheduled_for`,
    [at(), at()],
  );
  let sent = 0;
  for (const job of jobs) {
    if (!job.reminder_consent_granted_at || job.reminder_consent_withdrawn_at) {
      await db.run(
        "UPDATE partner_reminder_jobs SET status = 'cancelled', updated_at = ? WHERE id = ?",
        [at(), job.id],
      );
      continue;
    }
    if (job.confirmation_stage && job.assignment_member_id) {
      const currentConfirmation = await db.get<Row>(
        `SELECT version, status
           FROM partner_assignment_member_confirmations
          WHERE assignment_member_id = ? AND stage = ?
            AND superseded_at IS NULL`,
        [job.assignment_member_id, job.confirmation_stage],
      );
      if (
        !currentConfirmation ||
        Number(currentConfirmation.version) !== Number(job.confirmation_version) ||
        ["confirmed", "plans_changed"].includes(String(currentConfirmation.status))
      ) {
        await db.run(
          "UPDATE partner_reminder_jobs SET status = 'cancelled', updated_at = ? WHERE id = ?",
          [at(), job.id],
        );
        continue;
      }
    }
    const preferences = decryptPreferences(job, `identity:${job.identity_id}`);
    const preferenceKey = job.job_type === "assignment_change"
      ? "assignmentChange"
      : String(job.job_type) as keyof ReminderPreferences;
    if (!preferences[preferenceKey]) {
      await db.run(
        "UPDATE partner_reminder_jobs SET status = 'cancelled', updated_at = ? WHERE id = ?",
        [at(), job.id],
      );
      continue;
    }
    const phone = decryptPhone({
      ciphertext: Buffer.from(job.encrypted_phone as Uint8Array),
      iv: Buffer.from(job.phone_iv as Uint8Array),
      authTag: Buffer.from(job.phone_auth_tag as Uint8Array),
      keyVersion: Number(job.phone_key_version),
    }, encryptionKey(), `person:${job.user_id}`);
    try {
      const deliveryId = newId("del");
      const attemptNumber = Number(job.attempt_count ?? 0) + 1;
      const deliveryKey = `${job.id}:twilio:${attemptNumber}`;
      const deliveryClaim = await db.run(
        `INSERT INTO partner_reminder_deliveries
          (id, reminder_job_id, provider, status, idempotency_key)
         VALUES (?, ?, 'twilio', 'queued', ?)
         ON CONFLICT(idempotency_key) DO NOTHING`,
        [deliveryId, job.id, deliveryKey],
      );
      if (deliveryClaim.changes !== 1) {
        const existing = await db.get<Row>(
          `SELECT status, provider_message_id
             FROM partner_reminder_deliveries
            WHERE idempotency_key = ?`,
          [deliveryKey],
        );
        const recovery = recoverAmbiguousDelivery(existing?.provider_message_id);
        if (recovery.status === "sent") {
          await db.run(
            "UPDATE partner_reminder_jobs SET status = 'sent', updated_at = ? WHERE id = ?",
            [at(), job.id],
          );
        } else {
          await db.run(
            `UPDATE partner_reminder_jobs
                SET status = 'failed', attempt_count = ?,
                    last_error_code = ?,
                    updated_at = ?
              WHERE id = ?`,
            [attemptNumber, recovery.errorCode, at(), job.id],
          );
        }
        continue;
      }
      const message = await config.client.messages.create({
        to: phone,
        messagingServiceSid: config.messagingServiceSid,
        body: messageFor(String(job.job_type)),
        statusCallback: `${baseUrl.replace(/\/$/, "")}/api/partner/twilio/status`,
      });
      await db.run(
        `UPDATE partner_reminder_deliveries
            SET provider_message_id = ?, status = 'accepted', updated_at = ?
          WHERE idempotency_key = ?`,
        [message.sid, at(), deliveryKey],
      );
      await db.run(
        `UPDATE partner_reminder_jobs
            SET status = 'sent', attempt_count = ?, last_error_code = NULL, updated_at = ?
          WHERE id = ?`,
        [attemptNumber, at(), job.id],
      );
      sent += 1;
    } catch (reason) {
      const attemptNumber = Number(job.attempt_count ?? 0) + 1;
      const providerStatus = typeof reason === "object" && reason && "status" in reason
        ? Number((reason as { status?: unknown }).status)
        : 0;
      const providerCode = typeof reason === "object" && reason && "code" in reason
        ? Number((reason as { code?: unknown }).code)
        : 0;
      const retryable = providerStatus === 429 || providerCode === 20429;
      const recovery = retryable
        ? { status: "failed" as const, errorCode: "retryable:provider_rate_limited" }
        : recoverAmbiguousDelivery(null);
      const nextAttemptAt = retryable
        ? new Date(Date.now() + Math.min(30, attemptNumber * 5) * 60_000).toISOString()
        : String(job.scheduled_for);
      await db.run(
        `UPDATE partner_reminder_jobs
            SET status = ?, attempt_count = ?, last_error_code = ?,
                scheduled_for = ?, updated_at = ?
          WHERE id = ?`,
        [
          recovery.status,
          attemptNumber,
          recovery.errorCode,
          nextAttemptAt,
          at(),
          job.id,
        ],
      );
    }
  }
  return { processed: jobs.length, sent };
}
