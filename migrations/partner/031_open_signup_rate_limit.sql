-- LV Zion migration 031 — open sign-up gets its own rate-limit operation
--
-- Section 1 of the Simple Sign-in plan (2026-08-07) replaces passkey, PIN, and
-- magic-link sign-in with one form: username or email plus password. Sign-in
-- reuses the existing 'password_verify' buckets and needs nothing here. Open
-- sign-up is a NEW operation the internet can reach, so its attempts must be
-- recordable in partner_auth_attempts — and that table's CHECK enumerates every
-- allowed operation name. recordAuthOutcome deliberately swallows a CHECK
-- violation (a 23514 must never replace the member's real answer), which means
-- a missing name here does not break sign-up; it silently loses the audit row.
-- This migration exists so nothing is silently lost.
--
-- The list keeps every historical name: ADD CONSTRAINT validates existing rows,
-- and rows for retired operations (passkey_*, pin_*) remain in the table — the
-- code stopped writing them, the history stays.
--
-- partner_auth_rate_buckets carries no operation CHECK, so the sign-up rate
-- limit itself enforces from the moment the code deploys, migration or not.

BEGIN;

ALTER TABLE partner_auth_attempts
  DROP CONSTRAINT IF EXISTS partner_auth_attempts_operation_check;

ALTER TABLE partner_auth_attempts
  ADD CONSTRAINT partner_auth_attempts_operation_check
  CHECK (
    operation IN (
      'passkey_options', 'passkey_verify', 'pin_setup', 'pin_verify',
      'invite_accept', 'recovery_issue', 'recovery_accept', 'bootstrap',
      'phone_lookup', 'phone_verify', 'legacy_admin', 'legacy_signup',
      'email_link_request', 'email_link_consume', 'password_verify',
      'password_setup', 'email_change', 'signup'
    )
  );

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1031, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
