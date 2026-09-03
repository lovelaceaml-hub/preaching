// test-only: the token below is a fictional fixture, not a credential.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { decodePartnerFragmentToken } from "./fragment-token";

const TOKEN = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

describe("partner mail-link fragments", () => {
  it("strips the fragment marker before decoding a valid opaque token", () => {
    expect(decodePartnerFragmentToken(`#${TOKEN}`)).toBe(TOKEN);
    expect(decodePartnerFragmentToken(TOKEN)).toBe(TOKEN);
  });

  it("rejects malformed encoding, empty fragments, and unsafe decoded values without throwing", () => {
    expect(decodePartnerFragmentToken("")).toBeNull();
    expect(decodePartnerFragmentToken("#")).toBeNull();
    expect(decodePartnerFragmentToken("#bad%ZZ")).toBeNull();
    expect(decodePartnerFragmentToken(`#${TOKEN}%2Fextra`)).toBeNull();
    expect(decodePartnerFragmentToken(`#${TOKEN}%00`)).toBeNull();
  });

  it("keeps old approval separate from completed new-address verification", async () => {
    const emailPage = await readFile(new URL("../../app/partner/email/page.tsx", import.meta.url), "utf8");
    expect(emailPage).toContain("/api/partner/auth/email/approve-old");
    expect(emailPage).toContain("This approves the request to move your account to a new email address. It does not complete the change.");
    expect(emailPage).toContain("/api/partner/auth/email/verify-new");
    expect(emailPage).toContain("Your email address changed. For your protection, all sessions ended.");
  });
});
