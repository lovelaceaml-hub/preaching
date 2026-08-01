import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const KEY_VERSION = 1;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface EncryptedRoomNote {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

function roomKey(): Buffer {
  const encoded = process.env.ROOMS_ENCRYPTION_KEY_V1;
  if (encoded) {
    const value = Buffer.from(encoded, "base64");
    if (value.length !== 32) {
      throw new Error("Study Rooms encryption key must decode to 32 bytes.");
    }
    return value;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("ROOMS_ENCRYPTION_KEY_V1 is required in production.");
  }
  return createHash("sha256")
    .update(`lv-zion-rooms-local:${process.env.ADMIN_PASSCODE || "development-only"}`)
    .digest();
}

function associatedData(reservationId: string): Buffer {
  if (!/^rrsv_[a-f0-9]{32}$/.test(reservationId)) {
    throw new Error("Study Rooms encryption context is invalid.");
  }
  return Buffer.from(`lv-zion-rooms:v1:note:${reservationId}`, "utf8");
}

export function encryptRoomNote(note: string, reservationId: string): EncryptedRoomNote {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", roomKey(), iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(associatedData(reservationId));
  const ciphertext = Buffer.concat([cipher.update(note, "utf8"), cipher.final()]);
  return {
    ciphertext,
    iv,
    authTag: cipher.getAuthTag(),
    keyVersion: KEY_VERSION,
  };
}

export function decryptRoomNote(
  encrypted: EncryptedRoomNote,
  reservationId: string,
): string {
  if (
    encrypted.keyVersion !== KEY_VERSION ||
    encrypted.iv.length !== IV_BYTES ||
    encrypted.authTag.length !== AUTH_TAG_BYTES
  ) {
    throw new Error("Encrypted Study Rooms note is unavailable.");
  }
  const decipher = createDecipheriv("aes-256-gcm", roomKey(), encrypted.iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAAD(associatedData(reservationId));
  decipher.setAuthTag(encrypted.authTag);
  return Buffer.concat([
    decipher.update(encrypted.ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
