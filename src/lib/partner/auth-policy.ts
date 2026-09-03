import type {
  GlobalPartnerRole,
  ScopedPartnerRole,
} from "./capabilities";
import { moduleDecisionFor } from "../module-access";
import { PartnerError, type PartnerActor } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const AUTH_POLICY = Object.freeze({
  webauthnChallengeTtlMs: 5 * MINUTE,
  restrictedEnrollmentSessionTtlMs: 15 * MINUTE,
  recoveryTokenTtlMs: 15 * MINUTE,
  bootstrapTokenTtlMs: 15 * MINUTE,
  invitationDefaultTtlMs: 72 * HOUR,
  // Emailed credentials. A sign-in, reset, or recovery link is a credential in
  // an inbox, so it expires quickly; confirming an address you just typed is
  // not a credential, so it may wait until the member gets back to their mail.
  emailLinkTtlMs: 20 * MINUTE,
  emailVerificationTtlMs: 24 * HOUR,
  minimumPasswordLength: 15,
  maximumPasswordLength: 128,
  // Anthony chose 60 minutes on July 31, 2026, accepting the trade-off: fewer
  // Face ID prompts during admin working sessions, at the cost of a longer
  // window in which a signed-in device can perform privileged writes.
  recentStepUpTtlMs: 60 * MINUTE,
  minimumOpaqueTokenBytes: 32,
  minimumLookupKeyBytes: 32,
  contactEncryptionKeyBytes: 32,
  contactEncryptionIvBytes: 12,
  contactEncryptionTagBytes: 16,
});

export const LV_ZION_SESSION_COOKIE_POLICY = Object.freeze({
  name: "__Host-lv_zion_session",
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
});

/**
 * The support-mode credential is a separate cookie from the sign-in session.
 * It is SameSite=Strict because it must never ride a cross-site navigation,
 * and it is a `__Host-` cookie, so the browser also requires Secure and a
 * host-only, path-"/" scope. Its value is an opaque token whose hash alone is
 * stored; the token never appears in a URL, a body, browser storage, or a cache.
 */
export const LV_ZION_SUPPORT_SESSION_COOKIE_POLICY = Object.freeze({
  name: "__Host-lv_zion_support",
  httpOnly: true,
  secure: true,
  sameSite: "strict" as const,
  path: "/",
});

// Accepted temporarily so the existing Preaching pilot can move to the
// shared LV Zion session without signing everybody out at once.
export const LEGACY_PREACHING_SESSION_COOKIE =
  "__Host-preaching_partner_session";

export const PARTNER_SESSION_COOKIE_POLICY = LV_ZION_SESSION_COOKIE_POLICY;

/**
 * Central private-module authorization. The actor is server-derived. A
 * decision record is mandatory for access. Legacy booleans remain response
 * compatibility fields, never an authorization fallback.
 */
export function requireModuleAccess(actor: PartnerActor, moduleKey: string): void {
  const decision = moduleDecisionFor(actor.moduleDecisions, moduleKey);
  if (
    !decision ||
    decision.status !== "active" ||
    !decision.canActivate ||
    !decision.granted
  ) {
    throw new PartnerError("module_access_denied", "Module access is not available.", 403);
  }
}

export interface SessionLifetimePolicy {
  idleTtlMs: number;
  absoluteTtlMs: number;
  recentStepUpTtlMs: number;
}

export const SESSION_LIFETIMES = Object.freeze({
  member: Object.freeze({ idleTtlMs: 30 * DAY, absoluteTtlMs: 180 * DAY }),
  scopedLeader: Object.freeze({ idleTtlMs: 7 * DAY, absoluteTtlMs: 30 * DAY }),
  globalScheduler: Object.freeze({ idleTtlMs: 7 * DAY, absoluteTtlMs: 30 * DAY }),
  appAdmin: Object.freeze({ idleTtlMs: 12 * HOUR, absoluteTtlMs: 12 * HOUR }),
  // Support mode is a separate credential with one absolute lifetime and no
  // idle timeout at all, so idle and absolute are deliberately identical: use
  // never extends it. Migration 047 pins the same 15 minutes as a CHECK
  // constraint measured by the database clock.
  supportSession: Object.freeze({ idleTtlMs: 15 * MINUTE, absoluteTtlMs: 15 * MINUTE }),
});

export function sessionLifetimeFor(
  globalRoles: readonly GlobalPartnerRole[],
  scopedRoles: readonly ScopedPartnerRole[],
): SessionLifetimePolicy {
  const lifetime = globalRoles.includes("app_admin")
    ? SESSION_LIFETIMES.appAdmin
    : globalRoles.some((role) => role === "overseer" || role === "assistant_overseer")
      ? SESSION_LIFETIMES.globalScheduler
      : scopedRoles.length > 0
        ? SESSION_LIFETIMES.scopedLeader
        : SESSION_LIFETIMES.member;
  return { ...lifetime, recentStepUpTtlMs: AUTH_POLICY.recentStepUpTtlMs };
}

export type RateLimitDimension = "ip" | "credential" | "subject" | "issuer";

export interface RateLimitRule {
  operation:
    | "passkey_options"
    | "passkey_verify"
    | "pin_setup"
    | "pin_verify"
    | "email_link_request"
    | "email_verification_resend"
    | "email_link_consume"
    | "password_verify"
    | "password_setup"
    | "email_change"
    | "invite_accept"
    | "recovery_issue"
    | "recovery_accept"
    | "bootstrap"
    | "phone_verify"
    | "support_request"
    | "join_application"
    | "partner_lookup"
    | "worship_invite_preview"
    | "worship_invite_accept"
    | "worship_write"
    | "rooms_write"
    | "legacy_admin"
    | "legacy_signup"
    | "signup";
  dimension: RateLimitDimension;
  maxAttempts: number;
  windowMs: number;
}

// "signup" needs migration 031's CHECK on partner_auth_attempts before its
// attempts are recorded; the rate buckets themselves carry no operation CHECK,
// so the limit enforces from the moment this code runs.

export const AUTH_RATE_LIMITS: readonly RateLimitRule[] = Object.freeze([
  { operation: "passkey_options", dimension: "ip", maxAttempts: 20, windowMs: 10 * MINUTE },
  { operation: "passkey_verify", dimension: "ip", maxAttempts: 10, windowMs: 15 * MINUTE },
  { operation: "passkey_verify", dimension: "credential", maxAttempts: 5, windowMs: 15 * MINUTE },
  { operation: "pin_setup", dimension: "ip", maxAttempts: 10, windowMs: 15 * MINUTE },
  { operation: "pin_setup", dimension: "subject", maxAttempts: 5, windowMs: 15 * MINUTE },
  { operation: "pin_verify", dimension: "ip", maxAttempts: 20, windowMs: 15 * MINUTE },
  { operation: "pin_verify", dimension: "subject", maxAttempts: 5, windowMs: 15 * MINUTE },
  // Asking for an emailed link is cheap for the requester and expensive for the
  // person whose inbox it lands in, so the subject ceiling is the tight one.
  //
  // The IP ceiling was 10/hour, which was survivable while a member could also
  // sign in with a PIN or a passkey. Since 2026-08-07 a reset link is the ONLY
  // self-service way back into an account, and the whole congregation shares
  // one address on the church Wi-Fi — ten an hour for everybody was an outage
  // waiting for the first Sabbath somebody forgot their password.
  { operation: "email_link_request", dimension: "ip", maxAttempts: 60, windowMs: HOUR },
  { operation: "email_link_request", dimension: "subject", maxAttempts: 5, windowMs: HOUR },
  { operation: "email_verification_resend", dimension: "ip", maxAttempts: 60, windowMs: HOUR },
  { operation: "email_verification_resend", dimension: "subject", maxAttempts: 5, windowMs: HOUR },
  { operation: "email_link_consume", dimension: "ip", maxAttempts: 20, windowMs: 15 * MINUTE },
  // Same reasoning, and worse: this counts ATTEMPTS, not failures, and every
  // sign-in in the app now funnels through it. At 20 per 15 minutes the
  // twenty-first person to sign in on church Wi-Fi was locked out of a working
  // password. Brute force is held off by the per-account ceiling below, which
  // is the dimension that actually binds an attacker.
  { operation: "password_verify", dimension: "ip", maxAttempts: 240, windowMs: 15 * MINUTE },
  { operation: "password_verify", dimension: "subject", maxAttempts: 5, windowMs: 15 * MINUTE },
  { operation: "password_setup", dimension: "ip", maxAttempts: 10, windowMs: 15 * MINUTE },
  { operation: "password_setup", dimension: "subject", maxAttempts: 5, windowMs: 15 * MINUTE },
  { operation: "email_change", dimension: "ip", maxAttempts: 5, windowMs: HOUR },
  { operation: "email_change", dimension: "subject", maxAttempts: 3, windowMs: HOUR },
  { operation: "invite_accept", dimension: "ip", maxAttempts: 10, windowMs: 15 * MINUTE },
  { operation: "recovery_accept", dimension: "ip", maxAttempts: 10, windowMs: 15 * MINUTE },
  { operation: "recovery_issue", dimension: "subject", maxAttempts: 3, windowMs: HOUR },
  { operation: "recovery_issue", dimension: "issuer", maxAttempts: 10, windowMs: DAY },
  { operation: "bootstrap", dimension: "ip", maxAttempts: 3, windowMs: 15 * MINUTE },
  { operation: "phone_verify", dimension: "ip", maxAttempts: 5, windowMs: HOUR },
  { operation: "support_request", dimension: "ip", maxAttempts: 5, windowMs: HOUR },
  { operation: "join_application", dimension: "ip", maxAttempts: 5, windowMs: HOUR },
  { operation: "join_application", dimension: "subject", maxAttempts: 20, windowMs: DAY },
  { operation: "partner_lookup", dimension: "ip", maxAttempts: 20, windowMs: HOUR },
  { operation: "partner_lookup", dimension: "subject", maxAttempts: 10, windowMs: HOUR },
  { operation: "worship_invite_preview", dimension: "ip", maxAttempts: 30, windowMs: 15 * MINUTE },
  { operation: "worship_invite_preview", dimension: "subject", maxAttempts: 10, windowMs: 15 * MINUTE },
  { operation: "worship_invite_accept", dimension: "ip", maxAttempts: 10, windowMs: 15 * MINUTE },
  { operation: "worship_invite_accept", dimension: "subject", maxAttempts: 5, windowMs: 15 * MINUTE },
  { operation: "worship_write", dimension: "ip", maxAttempts: 240, windowMs: 10 * MINUTE },
  { operation: "worship_write", dimension: "subject", maxAttempts: 120, windowMs: 10 * MINUTE },
  { operation: "rooms_write", dimension: "ip", maxAttempts: 120, windowMs: 10 * MINUTE },
  { operation: "rooms_write", dimension: "subject", maxAttempts: 60, windowMs: 10 * MINUTE },
  { operation: "legacy_admin", dimension: "ip", maxAttempts: 5, windowMs: 15 * MINUTE },
  { operation: "legacy_signup", dimension: "ip", maxAttempts: 30, windowMs: 15 * MINUTE },
  { operation: "legacy_signup", dimension: "subject", maxAttempts: 12, windowMs: 15 * MINUTE },
  // Open sign-up uses the owner-approved five-attempt IP ceiling. The
  // normalized-subject bucket below remains a separate five-attempt layer.
  { operation: "signup", dimension: "ip", maxAttempts: 5, windowMs: HOUR },
  { operation: "signup", dimension: "subject", maxAttempts: 5, windowMs: HOUR },
]);

export const RECOVERY_ISSUER_POLICY = Object.freeze({
  unitLeader: "not permitted",
  groupLeader: "active members and unit leaders in the leader's group only; group leaders and global roles are protected",
  appAdmin: "any active account; protected global-role recovery requires another app admin and recent step-up",
  overseer: "not permitted",
  assistantOverseer: "not permitted",
});

export const PROTECTED_RECOVERY_ROLES = Object.freeze([
  "app_admin",
  "overseer",
  "assistant_overseer",
  "group_leader",
] as const);

export const REQUIRED_REAUTHENTICATION_ACTIONS = Object.freeze([
  "global_role_appointment_create",
  "global_role_appointment_end",
  "global_role_appointment_reassign",
  "phone_reveal",
  "phone_replace",
  "recovery_issue_for_global_role",
  "session_revoke_other_device",
  "passkey_remove_last",
  "administrator_invitation_create",
  "support_notification_email_change",
  "organization_delete",
  "member_delete",
] as const);

export const AUTH_RESPONSE_POLICY = Object.freeze({
  genericCredentialError:
    "We could not sign you in with that username or email and password. Try again, or use “Forgot password”.",
  genericInvitationError: "This invitation is unavailable. Ask the leader who shared it for a new link.",
  genericRecoveryError: "This recovery link is unavailable. Ask an authorized leader for a new link.",
  genericEmailLinkError: "This link is no longer usable. Ask for a new one from the sign-in screen.",
  // Said whether or not the address belongs to anybody. The screen must never
  // become a way to find out who has an LV Zion account.
  emailLinkAcknowledgement:
    "If that address belongs to a member account, a link is on its way. Check your email.",
  // Sign-up refuses ONLY on a username collision, and says so plainly: a
  // username is a handle the person has to choose and re-choose, so hiding the
  // reason would just be a form that fails for no stated reason. A taken
  // ADDRESS never reaches this message — see openSignup for why that path must
  // not refuse at all.
  usernameTaken: "That username is already taken. Choose another.",
  passkeyOnlyAccount:
    "Administrators and Worship coordinators sign in with Face ID, fingerprint, or a device passkey. If you have lost yours, choose “I can’t sign in” to get a recovery link by email.",
  cacheControl: "private, no-store, max-age=0",
  referrerPolicy: "no-referrer",
});
