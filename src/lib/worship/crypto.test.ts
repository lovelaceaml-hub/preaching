import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  decryptWorshipPayload,
  encryptWorshipPayload,
} from "./crypto";

const originalKey = process.env.WORSHIP_ENCRYPTION_KEY_V1;

describe("Worship Duty sensitive-data encryption", () => {
  beforeEach(() => {
    process.env.WORSHIP_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 17).toString("base64");
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.WORSHIP_ENCRYPTION_KEY_V1;
    } else {
      process.env.WORSHIP_ENCRYPTION_KEY_V1 = originalKey;
    }
  });

  it("round trips accommodations without storing their plaintext", () => {
    const payload = {
      summary: "Needs a seated assignment",
      details: "Private accommodation details",
      limitations: ["No stairs"],
    };
    const encrypted = encryptWorshipPayload(
      payload,
      "accommodation:wacc_test:v1",
    );

    expect(encrypted.iv).toHaveLength(12);
    expect(encrypted.authTag).toHaveLength(16);
    expect(encrypted.ciphertext.toString("utf8")).not.toContain("No stairs");
    expect(
      decryptWorshipPayload(encrypted, "accommodation:wacc_test:v1"),
    ).toEqual(payload);
  });

  it("binds ciphertext to its record and version context", () => {
    const encrypted = encryptWorshipPayload(
      { summary: "Private" },
      "accommodation:wacc_one:v1",
    );
    expect(() =>
      decryptWorshipPayload(encrypted, "accommodation:wacc_two:v1"),
    ).toThrow();
    expect(() =>
      decryptWorshipPayload(encrypted, "accommodation:wacc_one:v2"),
    ).toThrow();
  });

  it("rejects invalid key material before encryption", () => {
    process.env.WORSHIP_ENCRYPTION_KEY_V1 = Buffer.alloc(16).toString("base64");
    expect(() =>
      encryptWorshipPayload({ summary: "Private" }, "test:context"),
    ).toThrowError(/32-byte key/i);
  });
});
