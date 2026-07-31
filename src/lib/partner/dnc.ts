import { createHmac } from "node:crypto";

import { decodeBase64Key, normalizeNorthAmericanPhone } from "./contact";
import type { PartnerSql } from "./db";
import { PartnerError } from "./types";

function retentionHmacKey(): Buffer {
  const encoded = process.env.PARTNER_CONTACT_RETENTION_HMAC_KEY;
  if (!encoded) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "PARTNER_CONTACT_RETENTION_HMAC_KEY is required in production.",
      );
    }
    return Buffer.alloc(32, 7);
  }
  return decodeBase64Key(encoded, 32, "Contact retention HMAC key");
}

export function keyedDoNotContactPhoneHash(phone: string): Buffer {
  const canonical = normalizeNorthAmericanPhone(phone);
  return createHmac("sha256", retentionHmacKey())
    .update(`lv-zion:dnc:v1:${canonical}`, "utf8")
    .digest();
}

export async function requirePhoneNotBlocked(
  db: PartnerSql,
  phone: string,
): Promise<void> {
  if (!phone) return;
  if (db.dialect === "sqlite") {
    const table = await db.get<{ name: string }>(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name = 'partner_ministry_dnc_blocks'`,
    );
    if (!table) return;
  }
  const blocked = await db.get<{ block_marker: unknown }>(
    `SELECT block_marker
       FROM partner_ministry_dnc_blocks
      WHERE keyed_phone_hash = ?`,
    [keyedDoNotContactPhoneHash(phone)],
  );
  if (blocked) {
    throw new PartnerError(
      "do_not_contact",
      "This phone number is marked do not contact and cannot be added.",
      409,
    );
  }
}
