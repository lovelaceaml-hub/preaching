import { afterEach, describe, expect, it, vi } from "vitest";
import { validateAccountPassword } from "./email-auth";
import { screenNewPassword } from "./password-policy";
import {
  cleanMemberTitle,
  compareMemberNames,
  normalizeLoginName,
  titledName,
} from "./titles";
import { compactMemberNames, compactTitledName } from "./display-names";
import { normalizeUsername, validateUsername } from "./usernames";
import { generatedGroupNames, generatedUnitNames } from "./organization-names";
import {
  decryptInvitationContacts,
  encryptInvitationContacts,
  maskEmail,
  maskPhone,
  normalizeInvitationContacts,
} from "./invitation-delivery";

afterEach(() => vi.unstubAllEnvs());

describe("member titles", () => {
  it("validates controlled titles and leaves migrated titles missing", () => {
    expect(cleanMemberTitle("pastor")).toBe("pastor");
    expect(cleanMemberTitle(null, false)).toBeNull();
    expect(() => cleanMemberTitle("bishop")).toThrowError("Choose a valid member title.");
    expect(() => cleanMemberTitle(null)).toThrowError("Choose a member title.");
  });

  it("sorts by ministry order before name", () => {
    const members = [
      { name: "No Title", title: null },
      { name: "Sister Z", title: "sister" as const },
      { name: "Pastor A", title: "pastor" as const },
      { name: "Deacon D", title: "deacon" as const },
      { name: "Elder E", title: "elder" as const },
      { name: "Missionary M", title: "missionary" as const },
    ].sort(compareMemberNames);
    expect(members.map((member) => member.title)).toEqual([
      "pastor",
      "elder",
      "missionary",
      "deacon",
      "sister",
      null,
    ]);
    expect(titledName("elder", "Ada Smith")).toBe("Elder Ada Smith");
    expect(compactTitledName("elder", "Ada")).toBe("E. Ada");
  });

  it("normalizes duplicate-name login input without changing display names", () => {
    expect(normalizeLoginName("  Ada   Smith ")).toBe("ada smith");
    expect(normalizeLoginName("ADA SMITH")).toBe("ada smith");
  });

  it("generates editable organization names in spoken order", () => {
    expect(generatedGroupNames(3)).toEqual(["Group 1", "Group 2", "Group 3"]);
    expect(generatedUnitNames(3)).toEqual(["Unit A", "Unit B", "Unit C"]);
    expect(generatedUnitNames(2, 26)).toEqual(["Unit AA", "Unit AB"]);
  });

  it("encrypts optional invitation contacts and exposes only masked values", () => {
    vi.stubEnv(
      "PARTNER_INVITATION_CONTACT_ENCRYPTION_KEY_V1",
      Buffer.alloc(32, 9).toString("base64"),
    );
    const contacts = normalizeInvitationContacts({
      email: "Invitee@Example.org",
      phone: "(702) 555-0198",
    });
    const encrypted = encryptInvitationContacts(
      contacts,
      "inv_11111111111111111111111111111111",
    );
    expect(encrypted).not.toBeNull();
    expect(maskEmail(contacts.email)).toBe("i•••@example.org");
    expect(maskPhone(contacts.phone)).toBe("•••-•••-0198");
    expect(decryptInvitationContacts(
      encrypted!,
      "inv_11111111111111111111111111111111",
    )).toEqual(contacts);
  });
});

describe("account password policy", () => {
  it("asks for length rather than character classes, and defers common-password screening to the live blocklist", () => {
    expect(validateAccountPassword("morning watch 5am")).toBe("morning watch 5am");
    expect(() => validateAccountPassword("short")).toThrowError("at least 15");
    // Signup, reset, and set-password routes screen new secrets through
    // validateNewAccountPassword, whose pinned SecLists blocklist is the live
    // "obvious password" check. Its full contract lives in password-policy.test.ts.
    expect(screenNewPassword("passwordpassword").ok).toBe(false);
  });

  it("refuses a password built out of the member's own address", () => {
    expect(() =>
      validateAccountPassword("anthony.lovelace!", "anthony.lovelace@example.com"),
    ).toThrowError("part of your email");
    // A short local part is not distinctive enough to ban on its own.
    expect(validateAccountPassword("abc-and-more-words", "abc@example.com"))
      .toBe("abc-and-more-words");
  });
});

describe("usernames and compact names", () => {
  it("normalizes usernames case-insensitively and enforces the public format", () => {
    expect(validateUsername("  Elder.Ada_2 ").normalized).toBe("elder.ada_2");
    expect(normalizeUsername("ELDER.ADA_2")).toBe("elder.ada_2");
    expect(() => validateUsername("ab")).toThrowError("3–30");
    expect(() => validateUsername("ada smith")).toThrowError("letters, numbers");
  });

  it("reveals only enough surname to distinguish visible members", () => {
    const names = compactMemberNames([
      { id: "1", displayName: "Ada Smith" },
      { id: "2", displayName: "Ada Jones" },
      { id: "3", displayName: "Ada Johnson" },
      { id: "4", displayName: "Mina Stone" },
    ]);
    expect(names.get("1")).toBe("Ada S.");
    expect(names.get("2")).toBe("Ada Jones");
    expect(names.get("3")).toBe("Ada Johnson");
    expect(names.get("4")).toBe("Mina");
  });
});
