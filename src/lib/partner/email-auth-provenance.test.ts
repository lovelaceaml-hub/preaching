import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const emailAuthSource = readFileSync(
  fileURLToPath(new URL("./email-auth.ts", import.meta.url)),
  "utf8",
);
const signinSource = readFileSync(
  fileURLToPath(new URL("./account-password-signin.ts", import.meta.url)),
  "utf8",
);
const passwordSource = readFileSync(
  fileURLToPath(new URL("./account-password.ts", import.meta.url)),
  "utf8",
);

function functionSource(name: string, nextName: string): string {
  const start = emailAuthSource.indexOf(`export async function ${name}`);
  const end = emailAuthSource.indexOf(`\nexport async function ${nextName}`, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return emailAuthSource.slice(start, end);
}

function privateFunctionSource(name: string, nextName: string): string {
  const start = emailAuthSource.indexOf(`async function ${name}`);
  const end = emailAuthSource.indexOf(`\nasync function ${nextName}`, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return emailAuthSource.slice(start, end);
}

describe("email authentication provenance boundaries", () => {
  it("revalidates reset discovery under the locked live profile", () => {
    const source = functionSource("requestEmailAuthLink", "resendEmailVerification");
    expect(source).toContain("FROM partner_profiles WHERE id = ? FOR UPDATE");
    expect(source).toContain("Number(current.auth_generation) !== Number(profile.auth_generation)");
    expect(source).toContain("current.email_lookup_hash");
    expect(source).toContain("liveEmail");
  });

  it("revalidates email-change start and collision owner after canonical locks", () => {
    const source = functionSource("requestAccountEmailChange", "approveOldEmailChange");
    expect(source).toContain("revalidateCurrentSession");
    expect(source).toContain("FROM partner_profiles WHERE id = ? FOR UPDATE");
    expect(source).toContain("FROM partner_profiles\n        WHERE email_lookup_hash = ? AND id <> ?\n        FOR UPDATE");
    expect(source).toContain("if (liveOwnerId !== ownerId) return false");
    expect(source).toContain("starting_auth_generation");
    expect(source).toContain("starting_account_revision");
  });

  it("locks live profile provenance before old approval and new verification", () => {
    const approve = functionSource("approveOldEmailChange", "verifyNewEmailChange");
    const verify = functionSource("verifyNewEmailChange", "cancelAccountEmailChange");
    for (const source of [approve, verify]) {
      expect(source).toContain("FROM partner_profiles WHERE id = ? FOR UPDATE");
      expect(source).toContain("starting_auth_generation");
      expect(source).toContain("starting_account_revision");
      expect(source).toContain("profile.email_lookup_hash");
    }
    expect(verify).toContain("partner_profiles\n        WHERE email_lookup_hash = ? AND id <> ?\n        FOR UPDATE");
    expect(verify).toContain("message.includes(\"unique\") || message.includes(\"duplicate\")");
  });

  it("serializes ordinary verification ownership with the canonical email domain lock", () => {
    const consume = privateFunctionSource("consumeEmailAuthToken", "confirmPendingEmail");
    const confirm = privateFunctionSource("confirmPendingEmail", "resetPasswordFromLink");
    expect(consume).toContain("partner-email:${ownershipDomainHash.toString(\"hex\")}");
    expect(confirm).toContain("SELECT id");
    expect(confirm).toContain("email_lookup_hash = ? AND id <> ?");
    expect(confirm).toContain("FOR UPDATE");
  });

  it("keeps resend eligibility and cooldown on the database clock", () => {
    const source = functionSource("resendEmailVerification", "inspectEmailAuthToken");
    expect(source).toContain("token.consumed_at IS NULL");
    expect(source).toContain("token.invalidated_at IS NULL");
    expect(source).toContain("token.expires_at > CURRENT_TIMESTAMP");
    expect(source).toContain("profile.email_verified_at IS NULL");
    expect(source).toContain("token.created_at <= CURRENT_TIMESTAMP - INTERVAL '60 seconds'");
  });

  it("uses database interval arithmetic for ordinary token issuance and expiry", () => {
    expect(emailAuthSource).toContain("CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond')");
    expect(emailAuthSource).toContain("SELECT created_at, expires_at FROM partner_email_auth_tokens");
    expect(emailAuthSource).toContain("token.expires_at > CURRENT_TIMESTAMP");
    expect(emailAuthSource).not.toContain("token.expires_at > ?::TIMESTAMPTZ");
    expect(passwordSource).toContain("CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond')");
    expect(passwordSource).toContain("SELECT created_at, expires_at FROM partner_email_auth_tokens");
    expect(passwordSource).not.toContain("expires_at > ?::TIMESTAMPTZ");
  });

  it("revalidates the submitted sign-in identifier and generation after the account lock", () => {
    expect(signinSource).toContain("auth_generation");
    expect(signinSource).toContain("currentIdentifierStillMaps");
    expect(signinSource).toContain("FOR UPDATE");
    expect(signinSource).toContain("lockedCredential");
  });
});
