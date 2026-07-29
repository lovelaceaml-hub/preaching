import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { decodeBase64Key } from "./contact";

export interface MinistrySensitivePayload {
  name?: string;
  phone?: string;
  meetingDetails?: string;
  notes?: string;
  homeLocation?: string;
  workLocation?: string;
  workHours?: string;
  workSchedule?: string;
}

export interface EncryptedMinistryPayload {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

export interface EncryptedMinistryReplay {
  _encryptedMinistryReplay: 1;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

const KEY_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function currentKey(): Buffer {
  const encoded = process.env.PARTNER_MINISTRY_ENCRYPTION_KEY_V1;
  if (encoded) {
    return decodeBase64Key(encoded, 32, "Ministry contact encryption key");
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("PARTNER_MINISTRY_ENCRYPTION_KEY_V1 is required in production.");
  }
  return createHash("sha256")
    .update(`preaching-companion-local:${process.env.ADMIN_PASSCODE || "development-only"}`)
    .digest();
}

function associatedData(context: string): Buffer {
  const normalized = context.trim();
  if (!normalized || normalized.length > 200) {
    throw new Error("Ministry encryption context is invalid.");
  }
  return Buffer.from(`preaching-companion:v1:${normalized}`, "utf8");
}

export function encryptMinistryPayload(
  payload: MinistrySensitivePayload,
  context: string,
): EncryptedMinistryPayload {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", currentKey(), iv, {
    authTagLength: TAG_BYTES,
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
    keyVersion: KEY_VERSION,
  };
}

export function decryptMinistryPayload(
  encrypted: EncryptedMinistryPayload,
  context: string,
): MinistrySensitivePayload {
  if (
    encrypted.keyVersion !== KEY_VERSION ||
    encrypted.iv.length !== IV_BYTES ||
    encrypted.authTag.length !== TAG_BYTES
  ) {
    throw new Error("Encrypted ministry data is unavailable.");
  }
  const decipher = createDecipheriv("aes-256-gcm", currentKey(), encrypted.iv, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(associatedData(context));
  decipher.setAuthTag(encrypted.authTag);
  const plaintext = Buffer.concat([
    decipher.update(encrypted.ciphertext),
    decipher.final(),
  ]).toString("utf8");
  const parsed = JSON.parse(plaintext);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Encrypted ministry data is invalid.");
  }
  return parsed as MinistrySensitivePayload;
}

export function encryptMinistryReplay(
  response: unknown,
  context: string,
): EncryptedMinistryReplay {
  const encrypted = encryptMinistryPayload(
    { notes: JSON.stringify(response) },
    context,
  );
  return {
    _encryptedMinistryReplay: 1,
    ciphertext: encrypted.ciphertext.toString("base64"),
    iv: encrypted.iv.toString("base64"),
    authTag: encrypted.authTag.toString("base64"),
    keyVersion: encrypted.keyVersion,
  };
}

export function decryptMinistryReplay(
  envelope: EncryptedMinistryReplay,
  context: string,
): unknown {
  const payload = decryptMinistryPayload(
    {
      ciphertext: Buffer.from(envelope.ciphertext, "base64"),
      iv: Buffer.from(envelope.iv, "base64"),
      authTag: Buffer.from(envelope.authTag, "base64"),
      keyVersion: envelope.keyVersion,
    },
    context,
  );
  if (typeof payload.notes !== "string") {
    throw new Error("Encrypted ministry retry response is invalid.");
  }
  return JSON.parse(payload.notes);
}
