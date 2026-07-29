import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import twilio from "twilio";
import { decodeBase64Key, normalizeNorthAmericanPhone } from "./contact";
import { PartnerError } from "./types";

export type InvitationContacts = {
  email: string | null;
  phone: string | null;
};

export type EncryptedInvitationContacts = {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
  keyVersion: number;
};

function encryptionKey(): Buffer | null {
  const encoded = process.env.PARTNER_INVITATION_CONTACT_ENCRYPTION_KEY_V1
    ?? process.env.PARTNER_PHONE_ENCRYPTION_KEY_V1;
  if (!encoded) return null;
  return decodeBase64Key(encoded, 32, "Invitation contact encryption key");
}

export function normalizeInvitationContacts(input: {
  email?: unknown;
  phone?: unknown;
}): InvitationContacts {
  const rawEmail = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    throw new PartnerError("invalid_email", "Enter a valid email address.");
  }
  let phone: string | null = null;
  if (typeof input.phone === "string" && input.phone.trim()) {
    try {
      phone = normalizeNorthAmericanPhone(input.phone);
    } catch {
      throw new PartnerError("invalid_phone", "Enter a valid US or Canadian phone number.");
    }
  }
  return { email: rawEmail || null, phone };
}

export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}•••@${domain}`;
}

export function maskPhone(phone: string | null): string | null {
  return phone ? `•••-•••-${phone.slice(-4)}` : null;
}

export function encryptInvitationContacts(
  contacts: InvitationContacts,
  invitationId: string,
): EncryptedInvitationContacts | null {
  if (!contacts.email && !contacts.phone) return null;
  const key = encryptionKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`preaching-partner-invitation:v1:${invitationId}`, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(contacts), "utf8"),
    cipher.final(),
  ]);
  return { ciphertext, iv, tag: cipher.getAuthTag(), keyVersion: 1 };
}

export function decryptInvitationContacts(
  encrypted: EncryptedInvitationContacts,
  invitationId: string,
): InvitationContacts {
  const key = encryptionKey();
  if (!key || encrypted.keyVersion !== 1) {
    throw new Error("Invitation contact encryption key is unavailable.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, encrypted.iv);
  decipher.setAAD(Buffer.from(`preaching-partner-invitation:v1:${invitationId}`, "utf8"));
  decipher.setAuthTag(encrypted.tag);
  const value = Buffer.concat([
    decipher.update(encrypted.ciphertext),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(value) as InvitationContacts;
}

function publicOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : "http://localhost:3000";
}

export async function deliverInvitation(
  contacts: InvitationContacts,
  acceptPath: string,
): Promise<{
  status: "not_requested" | "sent" | "partially_sent" | "unavailable" | "failed";
  errorCode: string | null;
}> {
  if (!contacts.email && !contacts.phone) {
    return { status: "not_requested", errorCode: null };
  }
  const url = `${publicOrigin()}${acceptPath}`;
  const attempted: boolean[] = [];

  if (contacts.email) {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.PARTNER_EMAIL_FROM;
    if (apiKey && senderEmail) {
      try {
        const response = await fetch("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: {
            "api-key": apiKey,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            sender: {
              email: senderEmail,
              name: process.env.PARTNER_EMAIL_FROM_NAME ?? "Preaching Companion",
            },
            to: [{ email: contacts.email }],
            subject: "Your private Preaching Companion invitation",
            textContent: `Open your private invitation: ${url}\n\nThis link expires and can be used only once.`,
          }),
          signal: AbortSignal.timeout(8_000),
        });
        attempted.push(response.ok);
      } catch {
        attempted.push(false);
      }
    }
  }

  if (contacts.phone && process.env.PARTNER_INVITATION_SMS_ENABLED === "true") {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
    if (accountSid && authToken && messagingServiceSid) {
      try {
        await twilio(accountSid, authToken).messages.create({
          messagingServiceSid,
          to: contacts.phone,
          body: `Your private Preaching Companion invitation: ${url}`,
        });
        attempted.push(true);
      } catch {
        attempted.push(false);
      }
    }
  }

  if (attempted.length === 0) return { status: "unavailable", errorCode: "provider_unavailable" };
  if (attempted.every(Boolean)) return { status: "sent", errorCode: null };
  if (attempted.some(Boolean)) return { status: "partially_sent", errorCode: "partial_delivery" };
  return { status: "failed", errorCode: "delivery_failed" };
}
