-- Partner Scheduling migration 014
-- Adds usernames, durable-session metadata, invitation role grants,
-- encrypted delivery contacts, and mutation idempotency.

BEGIN;

ALTER TABLE partner_profiles
  ADD COLUMN IF NOT EXISTS username TEXT,
  ADD COLUMN IF NOT EXISTS username_normalized TEXT,
  ADD COLUMN IF NOT EXISTS username_set_at TIMESTAMPTZ;

ALTER TABLE partner_profiles
  DROP CONSTRAINT IF EXISTS partner_profiles_username_format_check;

ALTER TABLE partner_profiles
  ADD CONSTRAINT partner_profiles_username_format_check
  CHECK (
    username IS NULL
    OR (
      char_length(username) BETWEEN 3 AND 30
      AND username ~ '^[A-Za-z0-9._-]+$'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_username
  ON partner_profiles(username_normalized)
  WHERE username_normalized IS NOT NULL;

ALTER TABLE partner_sessions
  ADD COLUMN IF NOT EXISTS renewed_at TIMESTAMPTZ;

ALTER TABLE partner_invitations
  ADD COLUMN IF NOT EXISTS grant_app_admin BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS grant_group_leader BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS grant_unit_leader BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS group_replacement_appointment_id TEXT
    REFERENCES partner_leader_appointments(id),
  ADD COLUMN IF NOT EXISTS unit_replacement_appointment_id TEXT
    REFERENCES partner_leader_appointments(id),
  ADD COLUMN IF NOT EXISTS contact_ciphertext BYTEA,
  ADD COLUMN IF NOT EXISTS contact_iv BYTEA,
  ADD COLUMN IF NOT EXISTS contact_tag BYTEA,
  ADD COLUMN IF NOT EXISTS contact_key_version INTEGER,
  ADD COLUMN IF NOT EXISTS masked_email TEXT,
  ADD COLUMN IF NOT EXISTS masked_phone TEXT,
  ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT 'not_requested',
  ADD COLUMN IF NOT EXISTS delivery_error_code TEXT,
  ADD COLUMN IF NOT EXISTS delivery_attempted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contacts_purge_after TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS phone_reminder_consent_at TIMESTAMPTZ;

ALTER TABLE partner_invitations
  DROP CONSTRAINT IF EXISTS partner_invitations_delivery_status_check;

ALTER TABLE partner_invitations
  ADD CONSTRAINT partner_invitations_delivery_status_check
  CHECK (
    delivery_status IN (
      'not_requested', 'pending', 'sent', 'partially_sent',
      'unavailable', 'failed', 'purged'
    )
  );

ALTER TABLE partner_invitations
  DROP CONSTRAINT IF EXISTS partner_invitations_contact_crypto_check;

ALTER TABLE partner_invitations
  ADD CONSTRAINT partner_invitations_contact_crypto_check
  CHECK (
    (
      contact_ciphertext IS NULL
      AND contact_iv IS NULL
      AND contact_tag IS NULL
      AND contact_key_version IS NULL
    )
    OR
    (
      contact_ciphertext IS NOT NULL
      AND octet_length(contact_iv) = 12
      AND octet_length(contact_tag) = 16
      AND contact_key_version IS NOT NULL
    )
  );

CREATE INDEX IF NOT EXISTS idx_partner_invitation_contact_retention
  ON partner_invitations(contacts_purge_after)
  WHERE contacts_purge_after IS NOT NULL;

CREATE TABLE IF NOT EXISTS partner_mutation_requests (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES partner_profiles(id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  idempotency_key_hash BYTEA NOT NULL,
  state TEXT NOT NULL DEFAULT 'processing'
    CHECK (state IN ('processing', 'completed', 'failed')),
  response_json JSONB,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE(actor_user_id, operation, idempotency_key_hash)
);

CREATE INDEX IF NOT EXISTS idx_partner_mutation_expiry
  ON partner_mutation_requests(expires_at);

ALTER TABLE partner_mutation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_mutation_requests FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_mutation_requests FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_mutation_requests FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1014, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
