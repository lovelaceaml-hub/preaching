-- Partner Scheduling migration 013
-- Adds controlled church titles, PIN-first authentication, and the metadata
-- needed for safe management workflows without removing existing passkeys.

BEGIN;

ALTER TABLE partner_profiles
  ADD COLUMN IF NOT EXISTS member_title TEXT,
  ADD COLUMN IF NOT EXISTS login_name_normalized TEXT;

ALTER TABLE partner_profiles
  DROP CONSTRAINT IF EXISTS partner_profiles_member_title_check;

ALTER TABLE partner_profiles
  ADD CONSTRAINT partner_profiles_member_title_check
  CHECK (
    member_title IS NULL
    OR member_title IN ('pastor', 'elder', 'missionary', 'deacon', 'brother', 'sister')
  );

UPDATE partner_profiles
SET login_name_normalized = lower(regexp_replace(btrim(display_name), '\s+', ' ', 'g'))
WHERE login_name_normalized IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_active_login_name
  ON partner_profiles(login_name_normalized)
  WHERE active = 1;

ALTER TABLE partner_invitations
  ADD COLUMN IF NOT EXISTS recipient_title TEXT;

ALTER TABLE partner_invitations
  DROP CONSTRAINT IF EXISTS partner_invitations_recipient_title_check;

ALTER TABLE partner_invitations
  ADD CONSTRAINT partner_invitations_recipient_title_check
  CHECK (
    recipient_title IS NULL
    OR recipient_title IN ('pastor', 'elder', 'missionary', 'deacon', 'brother', 'sister')
  );

CREATE TABLE IF NOT EXISTS partner_pin_credentials (
  user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id) ON DELETE CASCADE,
  pin_salt BYTEA NOT NULL,
  pin_hash BYTEA NOT NULL,
  algorithm TEXT NOT NULL DEFAULT 'scrypt-v1' CHECK (algorithm = 'scrypt-v1'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TIMESTAMPTZ,
  CHECK (octet_length(pin_salt) = 16),
  CHECK (octet_length(pin_hash) = 64)
);

ALTER TABLE partner_sessions
  DROP CONSTRAINT IF EXISTS partner_sessions_authentication_method_check;

ALTER TABLE partner_sessions
  ADD CONSTRAINT partner_sessions_authentication_method_check
  CHECK (
    authentication_method IS NULL
    OR authentication_method IN (
      'pin', 'passkey', 'invitation_enrollment',
      'recovery_enrollment', 'bootstrap_enrollment'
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
      'phone_lookup', 'phone_verify', 'legacy_admin', 'legacy_signup'
    )
  );

ALTER TABLE partner_pin_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_pin_credentials FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_pin_credentials FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_pin_credentials FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1013, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
