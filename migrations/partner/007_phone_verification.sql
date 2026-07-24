-- Partner Scheduling migration 007
-- Holds short-lived, encrypted Twilio Verify attempts without storing plaintext phones.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_phone_verification_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  provider_verification_id TEXT NOT NULL UNIQUE,
  phone_lookup_hash BYTEA NOT NULL,
  encrypted_phone BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'failed', 'expired', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  CHECK (octet_length(phone_lookup_hash) = 32),
  CHECK (octet_length(encryption_iv) = 12),
  CHECK (octet_length(encryption_auth_tag) = 16),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_partner_phone_verification_attempts_user
  ON partner_phone_verification_attempts(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_phone_verification_attempts_expiry
  ON partner_phone_verification_attempts(expires_at)
  WHERE status = 'pending';

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1007, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
