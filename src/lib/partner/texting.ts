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
import { sendTransactionalEmail } from "./email-delivery";
import { decryptAccountEmailOrNull, profileEmailContext } from "./email-identity";
import { reminderGate } from "./reminder-gate";
import { PartnerError, type PartnerActor } from "./types";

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

/**
 * A TIMESTAMPTZ read back out of the driver, in a form Postgres will take back.
 *
 * The driver hands `scheduled_for` over as a JS Date, and `String(date)` is
 * "Wed Aug 05 2026 11:00:00 GMT-0700 (Pacific Daylight Time)" — which Postgres
 * rejects with `time zone "gmt-0700" not recognized`. The non-retryable failure
 * branch wrote the value straight back that way, so a job that failed for a
 * non-retryable reason threw a second error while recording the first, leaving
 * it stuck in 'processing'. Found by the Section 6 integration test.
 */
function asTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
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

/**
 * Twilio, or nothing, without throwing.
 *
 * `requiredTwilioConfig()` throws, and the reminder processor used to call it
 * on every run before it looked at a single job — so on a deployment with no
 * Twilio credentials (which is this one: toll-free verification was never
 * cleared) the daily cron failed outright, taking the invitation-contact purge
 * down with it. Email reminders must not depend on an SMS sender existing.
 */
function twilioConfigOrNull(): ReturnType<typeof requiredTwilioConfig> | null {
  try {
    const config = requiredTwilioConfig();
    return config.messagingServiceSid ? config : null;
  } catch {
    return null;
  }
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
  // Open sign-up (2026-08-07) removed an implicit floor this route was leaning
  // on: before it, holding a session meant a leader had placed you, so "is
  // there an actor?" was also "are you one of us?". Now anyone can hold a
  // session in thirty seconds — and this route asks Twilio to text a
  // caller-supplied number, at the church's expense. Standing is the floor now.
  if (!actor.communityStanding && !actor.isAppAdmin) {
    throw new PartnerError(
      "account_not_included",
      "Text messages aren’t on your account yet. Ask your coordinator to add you.",
      403,
    );
  }
  const phone = normalizeNorthAmericanPhone(String(phoneValue ?? ""));
  const db = getPartnerDb();
  requirePostgres(db);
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

export function emailSubjectFor(jobType: string): string {
  if (jobType === "availability") return "Your availability for next week";
  if (jobType === "publication") return "Your preaching schedule was published";
  if (jobType === "assignment_change") return "Your preaching assignment changed";
  return "Please confirm today’s preaching assignment";
}

/**
 * The emailed version of the same reminder.
 *
 * Deliberately says less than a text does, not more. A text arrives on a locked
 * screen belonging to the person who verified the number; an email can sit in a
 * shared family inbox, forward itself, and outlive the account. So the body
 * names no partner, no address, no time and no place — it says something is
 * waiting and links to the app, where the reader has to be signed in to learn
 * anything. This is the same rule the invitation mail follows.
 */
export function emailBodyFor(jobType: string, origin: string): string {
  const link = `${origin.replace(/\/$/, "")}/partner`;
  return [
    messageFor(jobType).replace(/^Preaching Companion: /, ""),
    "",
    `Open the Preaching Companion: ${link}`,
    "",
    "You are receiving this because you serve on a preaching schedule at LV Zion.",
    "Reminder settings live in the app under Me.",
  ].join("\n");
}

/**
 * One emailed reminder, with the same at-most-once discipline the SMS path has.
 *
 * The delivery row is claimed BEFORE the provider is called, so a run that dies
 * mid-send leaves evidence that the attempt happened. Email has no message id
 * and no delivery webhook, so an ambiguous attempt can never be resolved
 * later — it is recorded as failed and NOT retried, because sending a second
 * copy of a reminder somebody may already be reading is the worse of the two
 * mistakes here.
 */
async function deliverReminderByEmail(
  db: PartnerSql,
  job: Row,
  address: string,
  baseUrl: string,
): Promise<"sent" | "failed"> {
  const attemptNumber = Number(job.attempt_count ?? 0) + 1;
  const deliveryKey = `${job.id}:brevo:${attemptNumber}`;
  const claim = await db.run(
    `INSERT INTO partner_reminder_deliveries
      (id, reminder_job_id, provider, status, idempotency_key)
     VALUES (?, ?, 'brevo', 'queued', ?)
     ON CONFLICT(idempotency_key) DO NOTHING`,
    [newId("del"), job.id, deliveryKey],
  );
  if (claim.changes !== 1) {
    await db.run(
      `UPDATE partner_reminder_jobs
          SET status = 'failed', attempt_count = ?,
              last_error_code = 'provider_result_unknown', updated_at = ?
        WHERE id = ?`,
      [attemptNumber, at(), job.id],
    );
    return "failed";
  }
  const outcome = await sendTransactionalEmail({
    to: address,
    subject: emailSubjectFor(String(job.job_type)),
    text: emailBodyFor(String(job.job_type), baseUrl),
  });
  if (outcome === "sent") {
    await db.run(
      `UPDATE partner_reminder_deliveries
          SET status = 'sent', updated_at = ?
        WHERE idempotency_key = ?`,
      [at(), deliveryKey],
    );
    await db.run(
      `UPDATE partner_reminder_jobs
          SET status = 'sent', attempt_count = ?, last_error_code = NULL, updated_at = ?
        WHERE id = ?`,
      [attemptNumber, at(), job.id],
    );
    return "sent";
  }
  await db.run(
    `UPDATE partner_reminder_deliveries
        SET status = 'failed', updated_at = ?
      WHERE idempotency_key = ?`,
    [at(), deliveryKey],
  );
  // A provider that rejected or could not be reached is worth trying again; a
  // deployment with no email provider configured is not — that needs a person.
  const retryable = outcome === "failed";
  await db.run(
    `UPDATE partner_reminder_jobs
        SET status = 'failed', attempt_count = ?, last_error_code = ?,
            scheduled_for = ?, updated_at = ?
      WHERE id = ?`,
    [
      attemptNumber,
      retryable ? "retryable:email_delivery_failed" : "email_unconfigured",
      retryable
        ? new Date(Date.now() + Math.min(30, attemptNumber * 5) * 60_000).toISOString()
        : asTimestamp(job.scheduled_for),
      at(),
      job.id,
    ],
  );
  return "failed";
}

export type ReminderChannel =
  | { kind: "email"; address: string }
  | { kind: "sms" }
  | { kind: "none" };

/**
 * Which way this reminder goes out — decided per job, at send time, from what
 * the member actually has.
 *
 * Email wins when the account carries a VERIFIED address, and that ordering is
 * the point of Section 6: every onboarded member has one (it is how they sign
 * in), it costs nothing, and it does not wait on Twilio's toll-free
 * verification, which has never been cleared. SMS is untouched underneath — a
 * member who verified a phone and consented still gets a text if they have no
 * verified email.
 *
 * A job with neither is not a failure to retry; it is a person the app has no
 * way to reach, and the caller cancels it.
 */
export function resolveReminderChannel(job: {
  emailVerifiedAt?: unknown;
  email?: string | null;
  hasPhoneIdentity: boolean;
}): ReminderChannel {
  if (job.emailVerifiedAt && job.email) {
    return { kind: "email", address: job.email };
  }
  if (job.hasPhoneIdentity) return { kind: "sms" };
  return { kind: "none" };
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
  // A member qualifies through EITHER channel: a consented phone (as before) or
  // a verified account email. The joins are outer for exactly that reason —
  // they used to be inner, which silently made "has a phone" a precondition for
  // being reminded at all.
  const candidates = await db.all<Row>(
    `SELECT placement.user_id, preference.id AS preference_id
       FROM partner_roster_placements placement
       JOIN partner_profiles profile
         ON profile.id = placement.user_id
        AND profile.active = 1
        AND profile.deleted_at IS NULL
       LEFT JOIN partner_phone_identities identity
         ON identity.user_id = placement.user_id AND identity.replaced_at IS NULL
       LEFT JOIN partner_contact_preferences preference
         ON preference.phone_identity_id = identity.id
        AND preference.reminder_consent_granted_at IS NOT NULL
        AND preference.reminder_consent_withdrawn_at IS NULL
      WHERE placement.ended_at IS NULL
        AND (preference.id IS NOT NULL OR profile.email_verified_at IS NOT NULL)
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
        candidate.preference_id ?? null,
        at(),
        `availability:${candidate.user_id}:${weekStart}`,
      ],
    );
    queued += result.changes;
  }
  return queued;
}

export async function processReminderJobs(baseUrl: string) {
  // The gate is checked FIRST — before the database is even opened, and before
  // any queueing. A dark run that kept filling the table would deliver weeks of
  // backdated reminders in one burst on the day the gate opens. See
  // reminder-gate.ts.
  const gate = reminderGate();
  if (!gate.live) {
    return { processed: 0, sent: 0, suppressed: gate.reason };
  }
  const db = getPartnerDb();
  requirePostgres(db);
  await queueFridayAvailabilityReminders(db);
  const clock = losAngelesClock();
  if (clock.hour < 8 || clock.hour >= 20) {
    return { processed: 0, sent: 0, deferredForQuietHours: true };
  }
  await db.run(
    `UPDATE partner_reminder_jobs
        SET status = 'queued', updated_at = ?
      WHERE status = 'processing'
        AND updated_at < (?::TIMESTAMPTZ - INTERVAL '15 minutes')`,
    [at(), at()],
  );
  const jobs = await db.all<Row>(
    // Every join here is OUTER. They were inner, which meant a job could only
    // ever be claimed through a live phone identity — an email-only member's
    // reminder sat in the table forever, claimed by nobody, reported by nothing.
    `WITH candidates AS (
       SELECT job.id
         FROM partner_reminder_jobs job
         LEFT JOIN partner_contact_preferences preference
           ON preference.id = job.contact_preference_id
         LEFT JOIN partner_phone_identities identity
           ON identity.id = preference.phone_identity_id
          AND identity.replaced_at IS NULL
        WHERE (
                job.status = 'queued'
                OR (
                  job.status = 'failed'
                  AND job.attempt_count < 3
                  AND job.last_error_code LIKE 'retryable:%'
                )
              )
          AND job.scheduled_for <= ?
          AND (job.contact_preference_id IS NULL OR identity.id IS NOT NULL)
        ORDER BY job.scheduled_for
        -- OF job, not a bare FOR UPDATE: PostgreSQL refuses to lock the
        -- nullable side of an outer join, and these joins became outer above.
        -- A bare FOR UPDATE here throws on every single run. The job row is
        -- also the only row that needs locking — it is what gets claimed.
        FOR UPDATE OF job SKIP LOCKED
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
            identity.encryption_key_version AS phone_key_version,
            profile.email_verified_at, profile.email_ciphertext, profile.email_iv,
            profile.email_tag, profile.email_key_version,
            profile.active AS profile_active, profile.deleted_at AS profile_deleted_at
       FROM claimed
       JOIN partner_profiles profile ON profile.id = claimed.user_id
       LEFT JOIN partner_contact_preferences preference
         ON preference.id = claimed.contact_preference_id
       LEFT JOIN partner_phone_identities identity
         ON identity.id = preference.phone_identity_id
        AND identity.replaced_at IS NULL
      ORDER BY claimed.scheduled_for`,
    [at(), at()],
  );
  const sms = twilioConfigOrNull();
  const cancel = (id: unknown) =>
    db.run(
      "UPDATE partner_reminder_jobs SET status = 'cancelled', updated_at = ? WHERE id = ?",
      [at(), id],
    );
  let sent = 0;
  let sentByEmail = 0;
  let deferredForMissingSms = 0;
  for (const job of jobs) {
    // A deactivated or deleted account is not a delivery failure to retry.
    if (Number(job.profile_active) !== 1 || job.profile_deleted_at) {
      await cancel(job.id);
      continue;
    }
    // Consent is a property of the PHONE, so it only governs SMS jobs. An
    // email-only job carries no contact preference row and is governed by the
    // verified address itself, which the member chose to give the app.
    const hasPreference = Boolean(job.contact_preference_id);
    if (
      hasPreference &&
      (!job.reminder_consent_granted_at || job.reminder_consent_withdrawn_at)
    ) {
      await cancel(job.id);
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
        await cancel(job.id);
        continue;
      }
    }
    // Per-category opt-outs live encrypted on the phone's preference row. An
    // email-only member has no such row yet and gets the defaults (all four
    // categories on) — the same thing a member with a phone gets until they
    // change something.
    const preferences = hasPreference
      ? decryptPreferences(job, `identity:${job.identity_id}`)
      : DEFAULT_PREFERENCES;
    const preferenceKey = job.job_type === "assignment_change"
      ? "assignmentChange"
      : String(job.job_type) as keyof ReminderPreferences;
    if (!preferences[preferenceKey]) {
      await cancel(job.id);
      continue;
    }
    const channel = resolveReminderChannel({
      emailVerifiedAt: job.email_verified_at,
      email: job.email_verified_at
        ? decryptAccountEmailOrNull(job, profileEmailContext(String(job.user_id)))
        : null,
      hasPhoneIdentity: Boolean(job.identity_id),
    });
    if (channel.kind === "none") {
      await cancel(job.id);
      continue;
    }
    if (channel.kind === "email") {
      const outcome = await deliverReminderByEmail(db, job, channel.address, baseUrl);
      if (outcome === "sent") {
        sent += 1;
        sentByEmail += 1;
      }
      continue;
    }
    if (!sms) {
      // Nothing is wrong with the job — the deployment has no SMS sender. Put
      // it back so the next run can send it once Twilio is configured, rather
      // than burning an attempt or throwing the whole batch away.
      await db.run(
        "UPDATE partner_reminder_jobs SET status = 'queued', updated_at = ? WHERE id = ?",
        [at(), job.id],
      );
      deferredForMissingSms += 1;
      continue;
    }
    const config = sms;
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
        : asTimestamp(job.scheduled_for);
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
  return { processed: jobs.length, sent, sentByEmail, deferredForMissingSms };
}
