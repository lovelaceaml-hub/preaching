import { PartnerError } from "./types";

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,30}$/;

/**
 * The same rule, for an `<input pattern>` — and the hyphen MUST stay escaped.
 *
 * Browsers compile the HTML pattern attribute with the RegExp `v` flag, which
 * rejects a bare `-` inside a character class: `[A-Za-z0-9._-]+` throws
 * "Invalid character in character class". An invalid pattern makes constraint
 * validation throw, so the form stops submitting entirely and the button
 * appears to do nothing — which is precisely the launch-day complaint this
 * section exists to fix. Caught in a real browser, not by any type or lint
 * check, so `usernames.test.ts` now compiles this string under `v`.
 */
export const USERNAME_INPUT_PATTERN = "[A-Za-z0-9._\\-]+";

export function normalizeUsername(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function validateUsername(value: unknown): {
  username: string;
  normalized: string;
} {
  const username = typeof value === "string" ? value.trim() : "";
  if (!USERNAME_PATTERN.test(username)) {
    throw new PartnerError(
      "invalid_username",
      "Username must be 3–30 characters using letters, numbers, periods, underscores, or hyphens.",
    );
  }
  return { username, normalized: normalizeUsername(username) };
}
