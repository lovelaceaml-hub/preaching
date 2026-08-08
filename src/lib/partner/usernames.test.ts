import { describe, expect, it } from "vitest";
import {
  USERNAME_INPUT_PATTERN,
  USERNAME_PATTERN,
  normalizeUsername,
  validateUsername,
} from "./usernames";

describe("the username pattern the browser is given", () => {
  /**
   * Found in a real browser on 2026-08-07, not by tsc or ESLint.
   *
   * Browsers compile `<input pattern>` with the RegExp `v` flag. Under `v` a
   * bare `-` inside a character class is a syntax error, so the obvious
   * `[A-Za-z0-9._-]+` threw "Invalid character in character class" — and an
   * invalid pattern makes constraint validation throw, which stops the form
   * submitting at all. The button did nothing, with no message: exactly the
   * launch-day complaint that started this section.
   */
  it("compiles under the `v` flag browsers actually use", () => {
    expect(() => new RegExp(`^(?:${USERNAME_INPUT_PATTERN})$`, "v")).not.toThrow();
    expect(() => new RegExp("^(?:[A-Za-z0-9._-]+)$", "v")).toThrow();
  });

  it("accepts and refuses exactly what the server does", () => {
    const browser = new RegExp(`^(?:${USERNAME_INPUT_PATTERN})$`, "v");
    for (const good of ["elder.ada_2", "ada-smith", "AdaSmith", "a_b-c.d", "007"]) {
      expect(browser.test(good), good).toBe(true);
      expect(USERNAME_PATTERN.test(good), good).toBe(true);
    }
    for (const bad of ["ada smith", "ada@example.com", "ada!", "ada/smith", ""]) {
      expect(browser.test(bad), bad).toBe(false);
      expect(USERNAME_PATTERN.test(bad), bad).toBe(false);
    }
  });

  it("leaves length to minLength/maxLength, as the markup does", () => {
    // The input carries minLength={3} maxLength={30}; the pattern itself must
    // not also bound the length, or a 2-character entry would report the wrong
    // reason to the member.
    const browser = new RegExp(`^(?:${USERNAME_INPUT_PATTERN})$`, "v");
    expect(browser.test("ab")).toBe(true);
    expect(() => validateUsername("ab")).toThrowError("3–30");
  });
});

describe("usernames on the server", () => {
  it("folds case so one person cannot hold two spellings of one name", () => {
    expect(validateUsername("  Elder.Ada_2 ").normalized).toBe("elder.ada_2");
    expect(normalizeUsername("ELDER.ADA_2")).toBe("elder.ada_2");
  });
});
