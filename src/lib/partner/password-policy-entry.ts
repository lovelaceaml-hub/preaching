import "server-only";

import {
  PasswordPolicyUnavailableError,
  screenNewPassword,
} from "./password-policy";
import { PartnerError } from "./types";

function policyError(code: string): PartnerError {
  if (code === "policy_unavailable") {
    return new PartnerError(
      "password_unavailable",
      "Password setup is temporarily unavailable. Try again later.",
      503,
    );
  }
  if (code === "too_short") {
    return new PartnerError("invalid_password", "Choose a password of at least 15 characters.", 400);
  }
  if (code === "too_long") {
    return new PartnerError("invalid_password", "Choose a password of no more than 128 characters.", 400);
  }
  if (code === "unpaired_surrogate") {
    return new PartnerError("invalid_password", "Choose a password made of valid Unicode characters.", 400);
  }
  if (code === "invalid_type") {
    return new PartnerError("invalid_password", "Choose a password.", 400);
  }
  return new PartnerError("weak_password", "Choose a password that is harder to guess.", 400);
}

/** Validate a new secret and retain the exact original value. */
export function validateNewAccountPassword(value: unknown): string {
  const result = screenNewPassword(value);
  if (!result.ok) throw policyError(result.code);
  return result.password;
}

export { PasswordPolicyUnavailableError };
