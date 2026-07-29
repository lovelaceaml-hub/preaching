import { PartnerError } from "./types";

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,30}$/;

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
