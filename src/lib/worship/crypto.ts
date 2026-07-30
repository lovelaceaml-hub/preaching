import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

import type {
  EncryptedWorshipPayload,
  WorshipSensitivePayload,
} from "./types";

const CURRENT_KEY_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

function decodeKey(encoded: string): Buffer {
  const key = Buffer.from(encoded, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error("Worship encryption key must be a base64-encoded 32-byte key.");
  }
  return key;
}

function currentKey(): Buffer {
  const encoded = process.env.WORSHIP_ENCRYPTION_KEY_V1;
  if (encoded) return decodeKey(encoded);
  if (process.env.NODE_ENV === "production") {
    throw new Error("WORSHIP_ENCRYPTION_KEY_V1 is required in production.");
  }
  return createHash("sha256")
    .update(`lv-zion-worship-local:${process.env.ADMIN_PASSCODE || "development-only"}`)
    .digest();
}

function associatedData(context: string): Buffer {
  const normalized = context.trim();
  if (!normalized || normalized.length > 240) {
    throw new Error("Worship encryption context is invalid.");
  }
  return Buffer.from(`lv-zion-worship:v1:${normalized}`, "utf8");
}

function validatePayload(value: unknown): asserts value is WorshipSensitivePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Encrypted worship data is invalid.");
  }
}

export function encryptWorshipPayload(
  payload: WorshipSensitivePayload,
  context: string,
): EncryptedWorshipPayload {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", currentKey(), iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(associatedData(context));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext,
    iv,
    authTag: cipher.getAuthTag(),
    keyVersion: CURRENT_KEY_VERSION,
  };
}

export function decryptWorshipPayload(
  encrypted: EncryptedWorshipPayload,
  context: string,
): WorshipSensitivePayload {
  if (
    encrypted.keyVersion !== CURRENT_KEY_VERSION ||
    encrypted.iv.length !== IV_BYTES ||
    encrypted.authTag.length !== AUTH_TAG_BYTES
  ) {
    throw new Error("Encrypted worship data is unavailable.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    currentKey(),
    encrypted.iv,
    { authTagLength: AUTH_TAG_BYTES },
  );
  decipher.setAAD(associatedData(context));
  decipher.setAuthTag(encrypted.authTag);
  const plaintext = Buffer.concat([
    decipher.update(encrypted.ciphertext),
    decipher.final(),
  ]).toString("utf8");
  const parsed: unknown = JSON.parse(plaintext);
  validatePayload(parsed);
  return parsed;
}
