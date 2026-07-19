import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export type E164NorthAmericanPhone = `+1${string}`;

export interface ContactEncryptionKey {
  version: number;
  key: Buffer;
}

export interface EncryptedPhone {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

const AES_256_KEY_BYTES = 32;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const LOOKUP_KEY_MIN_BYTES = 32;

export function normalizeNorthAmericanPhone(value: string): E164NorthAmericanPhone {
  const input = value.trim();
  if (!input || !/^\+?[0-9().\-\s]+$/.test(input)) {
    throw new Error("Enter a valid US or Canadian phone number.");
  }

  const digits = input.replace(/\D/g, "");
  if (input.startsWith("+") && (digits.length !== 11 || !digits.startsWith("1"))) {
    throw new Error("Enter a valid +1 US or Canadian phone number.");
  }
  const national = digits.length === 11 && digits.startsWith("1")
    ? digits.slice(1)
    : digits;
  if (national.length !== 10 || !/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) {
    throw new Error("Enter a valid 10-digit US or Canadian phone number.");
  }

  return `+1${national}`;
}

export function decodeBase64Key(value: string, expectedBytes: number, label: string): Buffer {
  const encoded = value.trim();
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw new Error(`${label} must be valid base64.`);
  }
  const key = Buffer.from(encoded, "base64");
  const canonical = key.toString("base64");
  if (canonical !== encoded || key.length !== expectedBytes) {
    throw new Error(`${label} must decode to exactly ${expectedBytes} bytes.`);
  }
  return key;
}

function requireLookupKey(key: Uint8Array): Buffer {
  const material = Buffer.from(key);
  if (material.length < LOOKUP_KEY_MIN_BYTES) {
    throw new Error(`Phone lookup key must contain at least ${LOOKUP_KEY_MIN_BYTES} bytes.`);
  }
  return material;
}

function requireEncryptionKey(key: ContactEncryptionKey): Buffer {
  if (!Number.isInteger(key.version) || key.version < 1) {
    throw new Error("Contact encryption key version must be a positive integer.");
  }
  const material = Buffer.from(key.key);
  if (material.length !== AES_256_KEY_BYTES) {
    throw new Error(`Contact encryption key must contain exactly ${AES_256_KEY_BYTES} bytes.`);
  }
  return material;
}

function associatedData(context: string): Buffer {
  const normalized = context.trim();
  if (!normalized || normalized.length > 200) {
    throw new Error("Phone encryption context is required and must be at most 200 characters.");
  }
  return Buffer.from(`preaching-partner-phone:v1:${normalized}`, "utf8");
}

export function phoneLookupHash(
  phone: string,
  lookupKey: Uint8Array,
): Buffer {
  const normalized = normalizeNorthAmericanPhone(phone);
  return createHmac("sha256", requireLookupKey(lookupKey))
    .update(normalized, "utf8")
    .digest();
}

export function phoneLookupHashesEqual(left: Uint8Array, right: Uint8Array): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === 32 &&
    rightBuffer.length === 32 &&
    timingSafeEqual(leftBuffer, rightBuffer);
}

export function encryptPhone(
  phone: string,
  encryptionKey: ContactEncryptionKey,
  context: string,
): EncryptedPhone {
  const normalized = normalizeNorthAmericanPhone(phone);
  const key = requireEncryptionKey(encryptionKey);
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  cipher.setAAD(associatedData(context));
  const ciphertext = Buffer.concat([
    cipher.update(normalized, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext,
    iv,
    authTag: cipher.getAuthTag(),
    keyVersion: encryptionKey.version,
  };
}

export function decryptPhone(
  encrypted: EncryptedPhone,
  encryptionKey: ContactEncryptionKey,
  context: string,
): E164NorthAmericanPhone {
  if (encrypted.keyVersion !== encryptionKey.version) {
    throw new Error("The requested contact encryption key version is unavailable.");
  }
  if (encrypted.iv.length !== AES_GCM_IV_BYTES || encrypted.authTag.length !== AES_GCM_TAG_BYTES) {
    throw new Error("Encrypted phone metadata is invalid.");
  }

  const decipher = createDecipheriv(
    "aes-256-gcm",
    requireEncryptionKey(encryptionKey),
    encrypted.iv,
    { authTagLength: AES_GCM_TAG_BYTES },
  );
  decipher.setAAD(associatedData(context));
  decipher.setAuthTag(encrypted.authTag);
  const plaintext = Buffer.concat([
    decipher.update(encrypted.ciphertext),
    decipher.final(),
  ]).toString("utf8");
  return normalizeNorthAmericanPhone(plaintext);
}
