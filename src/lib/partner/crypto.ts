import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString("hex")}`;
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function normalizeRecipient(value: string): string {
  return value.trim().toLowerCase();
}

export function recipientHash(value: string): string {
  const key = process.env.PARTNER_RECIPIENT_HASH_KEY || process.env.ADMIN_PASSCODE;
  if (!key && process.env.NODE_ENV === "production") throw new Error("PARTNER_RECIPIENT_HASH_KEY is required in production.");
  return createHmac("sha256", key || "local-partner-development-key").update(normalizeRecipient(value), "utf8").digest("hex");
}

export function safeEqual(left: string, right: string): boolean {
  const a = createHash("sha256").update(left, "utf8").digest();
  const b = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(a, b);
}
