-- LV Zion migration 027 — member email sign-in and passwords
--
-- Section 3 of the launch-completion plan adds two member sign-in methods
-- beside passkeys: a Brevo-delivered magic link and email + password. It also
-- gives an account a verified email address it can recover itself with, which
-- is what makes the second administrator account lockout-proof.
--
-- Three shapes are introduced:
--
--   1. A VERIFIED account email on partner_profiles. The address itself is
--      stored AES-256-GCM encrypted exactly like every other contact detail in
--      this schema; the only searchable value is a keyed HMAC lookup hash, so
--      an address can be found at sign-in without the database ever holding it
--      in plaintext. Only verified addresses are ever written here — a pending
--      address lives on its own single-use token until it is proven.
--
--   2. partner_password_credentials, a deliberate mirror of
--      partner_pin_credentials: per-user random salt, scrypt-derived hash, and
--      an application pepper that lives only in the environment.
--
--   3. partner_email_auth_tokens, one table for every emailed link (sign-in,
--      password reset, address verification, account recovery). Each row stores
--      only the SHA-256 of the token, binds the link to the address it was sent
--      to and to the profile's auth_generation, and is single-use.

BEGIN;

ALTER TABLE partner_profiles
  ADD COLUMN IF NOT EXISTS email_lookup_hash BYTEA,
  ADD COLUMN IF NOT EXISTS email_ciphertext BYTEA,
  ADD COLUMN IF NOT EXISTS email_iv BYTEA,
  ADD COLUMN IF NOT EXISTS email_tag BYTEA,
  ADD COLUMN IF NOT EXISTS email_key_version INTEGER,
  ADD COLUMN IF NOT EXISTS email_masked TEXT,
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_updated_at TIMESTAMPTZ;

-- The eight columns are one fact. Either the account has a verified address or
-- it has none; a half-written row is a bug, not a state.
ALTER TABLE partner_profiles
  DROP CONSTRAINT IF EXISTS partner_profiles_account_email_check;

ALTER TABLE partner_profiles
  ADD CONSTRAINT partner_profiles_account_email_check CHECK (
    (
      email_lookup_hash IS NULL
      AND email_ciphertext IS NULL
      AND email_iv IS NULL
      AND email_tag IS NULL
      AND email_key_version IS NULL
      AND email_masked IS NULL
      AND email_verified_at IS NULL
    )
    OR (
      octet_length(email_lookup_hash) = 32
      AND email_ciphertext IS NOT NULL
      AND octet_length(email_iv) = 12
      AND octet_length(email_tag) = 16
      AND email_key_version IS NOT NULL
      AND email_masked IS NOT NULL
      AND email_verified_at IS NOT NULL
    )
  );

-- One address, one account. Sign-in resolves an account from this index, so a
-- duplicate would make "who is signing in?" ambiguous.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_profile_email_lookup
  ON partner_profiles(email_lookup_hash)
  WHERE email_lookup_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS partner_password_credentials (
  user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id) ON DELETE CASCADE,
  password_salt BYTEA NOT NULL,
  password_hash BYTEA NOT NULL,
  algorithm TEXT NOT NULL DEFAULT 'scrypt-v1' CHECK (algorithm = 'scrypt-v1'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TIMESTAMPTZ,
  CHECK (octet_length(password_salt) = 16),
  CHECK (octet_length(password_hash) = 64)
);

CREATE TABLE IF NOT EXISTS partner_email_auth_tokens (
  id TEXT PRIMARY KEY,
  token_hash BYTEA NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (
    purpose IN ('sign_in', 'password_reset', 'email_verification', 'account_recovery')
  ),
  -- The address the link was mailed to. Re-checked at consume time against the
  -- profile, so changing the account email silently kills outstanding links.
  email_lookup_hash BYTEA NOT NULL,
  -- Only an unverified, pending address is carried on the token itself.
  email_ciphertext BYTEA,
  email_iv BYTEA,
  email_tag BYTEA,
  email_key_version INTEGER,
  email_masked TEXT,
  auth_generation BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  invalidated_at TIMESTAMPTZ,
  requested_ip_hash BYTEA,
  requested_user_agent_hash BYTEA,
  CHECK (octet_length(token_hash) = 32),
  CHECK (octet_length(email_lookup_hash) = 32),
  CHECK (expires_at > created_at),
  CHECK (requested_ip_hash IS NULL OR octet_length(requested_ip_hash) = 32),
  CHECK (requested_user_agent_hash IS NULL OR octet_length(requested_user_agent_hash) = 32),
  -- Only an address-confirmation link carries an address at all.
  CHECK (
    purpose = 'email_verification'
    OR (
      email_ciphertext IS NULL
      AND email_iv IS NULL
      AND email_tag IS NULL
      AND email_key_version IS NULL
      AND email_masked IS NULL
    )
  ),
  -- ...and it carries a complete one only while it is still spendable. Once the
  -- link is used or retired the trigger below wipes it, so the "complete
  -- envelope" rule has to stop applying at exactly that moment.
  CHECK (
    purpose <> 'email_verification'
    OR consumed_at IS NOT NULL
    OR invalidated_at IS NOT NULL
    OR (
      email_ciphertext IS NOT NULL
      AND octet_length(email_iv) = 12
      AND octet_length(email_tag) = 16
      AND email_key_version IS NOT NULL
      AND email_masked IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_email_auth_tokens_open
  ON partner_email_auth_tokens(user_id, purpose, expires_at DESC)
  WHERE consumed_at IS NULL AND invalidated_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_email_auth_tokens_expiry
  ON partner_email_auth_tokens(expires_at);

-- A consumed or invalidated emailed link keeps no record of its destination.
CREATE OR REPLACE FUNCTION partner_clear_spent_email_token_address()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.consumed_at IS NOT NULL OR NEW.invalidated_at IS NOT NULL)
     AND NEW.email_ciphertext IS NOT NULL THEN
    NEW.email_ciphertext := NULL;
    NEW.email_iv := NULL;
    NEW.email_tag := NULL;
    NEW.email_key_version := NULL;
    NEW.email_masked := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_email_token_forget_address
  ON partner_email_auth_tokens;
CREATE TRIGGER trg_partner_email_token_forget_address
BEFORE UPDATE ON partner_email_auth_tokens
FOR EACH ROW EXECUTE FUNCTION partner_clear_spent_email_token_address();

-- A fourth kind of restricted enrollment: recovery proven by control of the
-- account's verified address rather than by a leader's appointment.
--
-- It gets its own name instead of reusing 'recovery' because the existing shape
-- rightly insists that a leader-issued recovery carry the token whose issuer
-- requireRecoveryAuthority() re-checks at every step. This one has no issuer to
-- re-check, and a NULL there would have quietly weakened that rule for both.
-- Migration 002 wrote both of these as unnamed table constraints, so their real
-- names are whatever PostgreSQL generated. Dropping by a guessed name would
-- silently no-op and leave the old rule in force — the failure would only show
-- up the first time somebody actually used email recovery. Find them by what
-- they constrain instead.
DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.partner_restricted_enrollment_sessions'::regclass
       AND contype = 'c'
       AND (
         pg_get_constraintdef(oid) LIKE '%recovery_token_id%'
         OR pg_get_constraintdef(oid) LIKE '%purpose%'
       )
  LOOP
    EXECUTE format(
      'ALTER TABLE partner_restricted_enrollment_sessions DROP CONSTRAINT %I',
      constraint_name
    );
  END LOOP;
END;
$$;

ALTER TABLE partner_restricted_enrollment_sessions
  ADD CONSTRAINT partner_restricted_enrollment_sessions_purpose_check
  CHECK (purpose IN ('invitation', 'recovery', 'bootstrap', 'email_recovery'));

ALTER TABLE partner_restricted_enrollment_sessions
  ADD CONSTRAINT partner_restricted_enrollment_sessions_check1
  CHECK (
    (purpose = 'invitation' AND invitation_id IS NOT NULL AND recovery_token_id IS NULL)
    OR (purpose = 'recovery' AND recovery_token_id IS NOT NULL AND invitation_id IS NULL)
    OR (purpose = 'bootstrap' AND invitation_id IS NULL AND recovery_token_id IS NULL)
    OR (purpose = 'email_recovery' AND invitation_id IS NULL AND recovery_token_id IS NULL)
  );

-- Sessions may now be opened by an emailed link or by a password. Neither is a
-- passkey, so requireRecentPasskey() still refuses every privileged action.
ALTER TABLE partner_sessions
  DROP CONSTRAINT IF EXISTS partner_sessions_authentication_method_check;

ALTER TABLE partner_sessions
  ADD CONSTRAINT partner_sessions_authentication_method_check
  CHECK (
    authentication_method IS NULL
    OR authentication_method IN (
      'pin', 'passkey', 'invitation_enrollment',
      'recovery_enrollment', 'bootstrap_enrollment',
      'email_link', 'password'
    )
  );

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
      'password_setup', 'email_change'
    )
  );

ALTER TABLE partner_password_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_email_auth_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_password_credentials FROM PUBLIC;
REVOKE ALL ON TABLE partner_email_auth_tokens FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_clear_spent_email_token_address() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_password_credentials FROM anon;
    REVOKE ALL ON TABLE partner_email_auth_tokens FROM anon;
    REVOKE ALL ON FUNCTION public.partner_clear_spent_email_token_address() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_password_credentials FROM authenticated;
    REVOKE ALL ON TABLE partner_email_auth_tokens FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_clear_spent_email_token_address() FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1027, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
