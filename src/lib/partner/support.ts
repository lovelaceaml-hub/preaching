import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { decodeBase64Key } from "./contact";
import { newId } from "./crypto";
import { getPartnerDb } from "./db";
import { compactMemberNames } from "./display-names";
import { maskEmail, normalizeInvitationContacts } from "./invitation-delivery";
import { PartnerError, type PartnerActor } from "./types";

type Row = Record<string, unknown>;
const CATEGORIES = ["suggestion", "error", "account_help", "other"] as const;
const STATUSES = ["new", "in_progress", "resolved", "closed"] as const;

function supportKey(): Buffer | null {
  const encoded = process.env.PARTNER_SUPPORT_CONTACT_ENCRYPTION_KEY_V1
    ?? process.env.PARTNER_INVITATION_CONTACT_ENCRYPTION_KEY_V1
    ?? process.env.PARTNER_PHONE_ENCRYPTION_KEY_V1;
  return encoded ? decodeBase64Key(encoded, 32, "Support contact encryption key") : null;
}

function encryptReplyContact(value: string, requestId: string) {
  const key = supportKey();
  if (!key || !value) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`preaching-partner-support:v1:${requestId}`, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { ciphertext, iv, tag: cipher.getAuthTag(), version: 1 };
}

function encryptAdminNotificationEmail(email: string, userId: string) {
  const key = supportKey();
  if (!key) {
    throw new PartnerError(
      "notification_encryption_unavailable",
      "Encrypted notification email storage is not configured.",
      503,
    );
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`preaching-partner-support-admin:v1:${userId}`, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
  return { ciphertext, iv, tag: cipher.getAuthTag(), version: 1 };
}

function decryptAdminNotificationEmail(row: Row): string {
  const key = supportKey();
  if (!key || Number(row.support_notification_email_key_version) !== 1) {
    throw new Error("Support notification encryption key is unavailable.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(row.support_notification_email_iv as Uint8Array),
  );
  decipher.setAAD(Buffer.from(
    `preaching-partner-support-admin:v1:${String(row.id)}`,
    "utf8",
  ));
  decipher.setAuthTag(Buffer.from(row.support_notification_email_tag as Uint8Array));
  return Buffer.concat([
    decipher.update(Buffer.from(row.support_notification_email_ciphertext as Uint8Array)),
    decipher.final(),
  ]).toString("utf8");
}

/**
 * The address an administrator asked to be notified at, or null when the row
 * carries none or the envelope cannot be opened. Shared with the account-email
 * flows, which warn the other administrators when a leadership account changes
 * hands.
 */
export function administratorNotificationAddress(row: Row): string | null {
  if (!row.support_notification_email_ciphertext) return null;
  try {
    return decryptAdminNotificationEmail(row);
  } catch {
    return null;
  }
}

function maskReplyContact(value: string): string | null {
  if (!value) return null;
  if (value.includes("@")) {
    const [local, domain] = value.split("@");
    return `${local.slice(0, 1)}•••@${domain}`;
  }
  const digits = value.replace(/\D/g, "");
  return digits.length >= 4 ? `•••-•••-${digits.slice(-4)}` : "Provided privately";
}

async function notifyAdmins(): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.PARTNER_EMAIL_FROM;
  const rows = await getPartnerDb().all<Row>(
    `SELECT DISTINCT profile.id,
            profile.support_notification_email_ciphertext,
            profile.support_notification_email_iv,
            profile.support_notification_email_tag,
            profile.support_notification_email_key_version
       FROM partner_profiles profile
       JOIN partner_global_role_appointments role
         ON role.user_id = profile.id
        AND role.role = 'app_admin'
        AND role.ended_at IS NULL
      WHERE profile.active = 1
        AND profile.deleted_at IS NULL
        AND profile.support_notification_email_ciphertext IS NOT NULL`,
  );
  const recipients = rows.flatMap((row) => {
    try {
      return [decryptAdminNotificationEmail(row)];
    } catch {
      return [];
    }
  });
  if (!apiKey || !senderEmail || recipients.length === 0) return;
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "")
    ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000");
  try {
    await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        sender: { email: senderEmail, name: "Preaching Companion" },
        to: recipients.map((email) => ({ email })),
        subject: "New Preaching Companion support request",
        textContent: `A new support request is waiting. Open the secure admin inbox: ${origin}/partner/manage?tab=support`,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // The request is already safely stored; email is only a notification.
  }
}

export async function setSupportNotificationEmail(actor: PartnerActor, input: Row) {
  if (!actor.isAppAdmin) throw new PartnerError("not_found", "Resource not found.", 404);
  const email = normalizeInvitationContacts({ email: input.email }).email;
  const db = getPartnerDb();
  if (!email) {
    await db.run(
      `UPDATE partner_profiles
          SET support_notification_email_ciphertext = NULL,
              support_notification_email_iv = NULL,
              support_notification_email_tag = NULL,
              support_notification_email_key_version = NULL,
              support_notification_email_masked = NULL,
              support_notification_email_consented_at = NULL,
              updated_at = ?
        WHERE id = ?`,
      [new Date().toISOString(), actor.user.id],
    );
    return { notificationEmailMasked: null };
  }
  const encrypted = encryptAdminNotificationEmail(email, actor.user.id);
  const consentedAt = new Date().toISOString();
  const changed = await db.run(
    `UPDATE partner_profiles
        SET support_notification_email_ciphertext = ?,
            support_notification_email_iv = ?,
            support_notification_email_tag = ?,
            support_notification_email_key_version = ?,
            support_notification_email_masked = ?,
            support_notification_email_consented_at = ?,
            updated_at = ?
      WHERE id = ? AND active = 1 AND deleted_at IS NULL`,
    [
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.tag,
      encrypted.version,
      maskEmail(email),
      consentedAt,
      consentedAt,
      actor.user.id,
    ],
  );
  if (changed.changes !== 1) throw new PartnerError("not_found", "Resource not found.", 404);
  return { notificationEmailMasked: maskEmail(email) };
}

export async function createSupportRequest(
  actor: PartnerActor | null,
  input: Row,
  requestId?: string,
) {
  const category = String(input.category ?? "");
  const moduleContext = input.moduleContext === "worship" ? "worship" : "partner";
  const worshipReportScope = moduleContext === "worship"
    ? input.worshipReportScope === "account_privacy_security"
      ? "account_privacy_security"
      : "scheduling_ui"
    : null;
  const message = typeof input.message === "string" ? input.message.trim() : "";
  const replyContact = typeof input.replyContact === "string"
    ? input.replyContact.trim().slice(0, 320)
    : "";
  if (!CATEGORIES.includes(category as (typeof CATEGORIES)[number])) {
    throw new PartnerError("invalid_category", "Choose a support request type.");
  }
  if (message.length < 3 || message.length > 4000) {
    throw new PartnerError("invalid_message", "Message must be 3–4000 characters.");
  }
  const id = newId("sup");
  const requestKey = requestId && requestId.length >= 8 && requestId.length <= 200
    ? createHash("sha256").update(requestId, "utf8").digest("hex")
    : null;
  const encrypted = encryptReplyContact(replyContact, id);
  const createdAt = new Date().toISOString();
  const db = getPartnerDb();
  const worshipDepartmentIds =
    moduleContext === "worship" &&
    worshipReportScope === "scheduling_ui" &&
    actor
      ? (
          await db.all<Row>(
            `SELECT DISTINCT department_id
               FROM worship_department_memberships
              WHERE user_id = ? AND ended_at IS NULL
              ORDER BY department_id`,
            [actor.user.id],
          )
        ).map((row) => String(row.department_id))
      : [];
  if (
    moduleContext === "worship" &&
    worshipReportScope === "scheduling_ui" &&
    worshipDepartmentIds.length === 0
  ) {
    throw new PartnerError(
      "worship_scope_unavailable",
      "Your Worship department could not be identified for this report.",
      409,
    );
  }
  const inserted = await db.run(
    `INSERT INTO partner_support_requests
      (id, requester_user_id, category, message,
       reply_contact_ciphertext, reply_contact_iv, reply_contact_tag,
       reply_contact_key_version, masked_reply_contact, status,
       request_id, module_context, worship_report_scope,
       worship_department_ids, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?::TEXT[], ?, ?)
     ON CONFLICT DO NOTHING`,
    [
      id,
      actor?.user.id ?? null,
      category,
      message,
      encrypted?.ciphertext ?? null,
      encrypted?.iv ?? null,
      encrypted?.tag ?? null,
      encrypted?.version ?? null,
      maskReplyContact(replyContact),
      requestKey,
      moduleContext,
      worshipReportScope,
      worshipDepartmentIds,
      createdAt,
      createdAt,
    ],
  );
  if (inserted.changes !== 1 && requestKey) {
    const existing = await db.get<Row>(
      "SELECT id, status FROM partner_support_requests WHERE request_id = ?",
      [requestKey],
    );
    if (existing) return { id: String(existing.id), status: String(existing.status) };
  }
  await notifyAdmins();
  return { id, status: "new" };
}

export async function listSupportRequests(actor: PartnerActor) {
  const db = getPartnerDb();
  const rows = await db.all<Row>(
    `SELECT request.id, request.category, request.message,
            request.masked_reply_contact, request.status,
            request.created_at, request.updated_at,
            profile.id AS requester_id, profile.display_name AS requester_name
       FROM partner_support_requests request
       LEFT JOIN partner_profiles profile ON profile.id = request.requester_user_id
      WHERE ? = TRUE OR (
        request.module_context = 'worship'
        AND request.worship_report_scope = 'scheduling_ui'
        AND EXISTS (
          SELECT 1 FROM worship_department_memberships membership
           WHERE membership.user_id = ?
             AND membership.membership_role = 'coordinator'
             AND membership.ended_at IS NULL
             AND membership.department_id = ANY(request.worship_department_ids)
        )
      )
      ORDER BY CASE request.status WHEN 'new' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
               request.created_at DESC
      LIMIT 300`,
    [actor.isAppAdmin, actor.user.id],
  );
  const requesterNames = compactMemberNames(rows
    .filter((row) => row.requester_id && row.requester_name)
    .map((row) => ({
      id: String(row.requester_id),
      displayName: String(row.requester_name),
    })));
  return {
    notificationEmailMasked: (
      actor.isAppAdmin ? await db.get<Row>(
        "SELECT support_notification_email_masked FROM partner_profiles WHERE id = ?",
        [actor.user.id],
      ) : null
    )?.support_notification_email_masked ?? null,
    requests: rows.map((row) => ({
      id: row.id,
      category: row.category,
      message: row.message,
      maskedReplyContact: row.masked_reply_contact ?? null,
      requesterName: row.requester_id
        ? requesterNames.get(String(row.requester_id)) ?? row.requester_name
        : "Signed-out user",
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
  };
}

export async function updateSupportRequest(actor: PartnerActor, idValue: unknown, input: Row) {
  const id = typeof idValue === "string" && /^sup_[a-f0-9]{32}$/.test(idValue)
    ? idValue
    : null;
  const status = String(input.status ?? "");
  if (!id || !STATUSES.includes(status as (typeof STATUSES)[number])) {
    throw new PartnerError("invalid_request", "Choose a valid support status.");
  }
  const updatedAt = new Date().toISOString();
  const changed = await getPartnerDb().run(
    `UPDATE partner_support_requests
        SET status = ?, updated_at = ?, resolved_at = ?
      WHERE id = ? AND (
        ? = TRUE OR (
          module_context = 'worship'
          AND worship_report_scope = 'scheduling_ui'
          AND EXISTS (
            SELECT 1 FROM worship_department_memberships membership
             WHERE membership.user_id = ?
               AND membership.membership_role = 'coordinator'
               AND membership.ended_at IS NULL
               AND membership.department_id = ANY(worship_department_ids)
          )
        )
      )`,
    [
      status,
      updatedAt,
      status === "resolved" || status === "closed" ? updatedAt : null,
      id,
      actor.isAppAdmin,
      actor.user.id,
    ],
  );
  if (changed.changes !== 1) throw new PartnerError("not_found", "Resource not found.", 404);
  return { id, status, updatedAt };
}
