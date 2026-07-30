import { afterEach, describe, expect, it } from "vitest";

import { keyedDoNotContactPhoneHash } from "./retention-worker";

const previousKey = process.env.PARTNER_CONTACT_RETENTION_HMAC_KEY;

afterEach(() => {
  if (previousKey === undefined) {
    delete process.env.PARTNER_CONTACT_RETENTION_HMAC_KEY;
  } else {
    process.env.PARTNER_CONTACT_RETENTION_HMAC_KEY = previousKey;
  }
});

describe("keyed do-not-contact phone hash", () => {
  it("is deterministic for equivalent phone formats and never contains the phone", () => {
    process.env.PARTNER_CONTACT_RETENTION_HMAC_KEY =
      Buffer.alloc(32, 3).toString("base64");
    const first = keyedDoNotContactPhoneHash("(702) 555-0188");
    const second = keyedDoNotContactPhoneHash("+1 702 555 0188");

    expect(first).toEqual(second);
    expect(first).toHaveLength(32);
    expect(first.toString("hex")).not.toContain("7025550188");
  });
});
