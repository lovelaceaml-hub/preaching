import { describe, expect, it } from "vitest";
import { validatePersonalPin } from "./pin-auth";
import {
  cleanMemberTitle,
  compareMemberNames,
  normalizeLoginName,
  titledName,
} from "./titles";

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
  });

  it("normalizes duplicate-name login input without changing display names", () => {
    expect(normalizeLoginName("  Ada   Smith ")).toBe("ada smith");
    expect(normalizeLoginName("ADA SMITH")).toBe("ada smith");
  });
});

describe("personal PIN policy", () => {
  it("requires a non-trivial six-digit PIN", () => {
    expect(validatePersonalPin("482951")).toBe("482951");
    expect(() => validatePersonalPin("123456")).toThrowError("harder to guess");
    expect(() => validatePersonalPin("12345")).toThrowError("six-digit PIN");
    expect(() => validatePersonalPin("abcdef")).toThrowError("six-digit PIN");
  });
});
