-- Partner Scheduling migration 003
-- Keeps phone numbers encrypted, lookups keyed, and sharing/auth abuse auditable.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_phone_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  phone_lookup_hash BYTEA NOT NULL,
  encrypted_phone BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  bound_via TEXT NOT NULL
    CHECK (bound_via IN ('invitation', 'admin_import', 'admin_correction')),
  bound_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  bound_by_user_id TEXT REFERENCES partner_profiles(id),
  replaced_at TIMESTAMPTZ,
  replaced_by_identity_id TEXT REFERENCES partner_phone_identities(id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK (octet_length(phone_lookup_hash) = 32),
  CHECK (octet_length(encryption_iv) = 12),
  CHECK (octet_length(encryption_auth_tag) = 16),
  CHECK (replaced_by_identity_id IS NULL OR replaced_by_identity_id <> id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_phone_identity_user
  ON partner_phone_identities(user_id)
  WHERE replaced_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_phone_identity_lookup
  ON partner_phone_identities(phone_lookup_hash)
  WHERE replaced_at IS NULL;

DROP TRIGGER IF EXISTS trg_partner_phone_identity_auth_invalidation
  ON partner_phone_identities;
CREATE TRIGGER trg_partner_phone_identity_auth_invalidation
AFTER INSERT OR UPDATE OR DELETE ON partner_phone_identities
FOR EACH ROW EXECUTE FUNCTION partner_invalidate_auth_on_authority_change();

DROP TRIGGER IF EXISTS trg_partner_legacy_identity_auth_invalidation
  ON partner_identities;
CREATE TRIGGER trg_partner_legacy_identity_auth_invalidation
AFTER INSERT OR UPDATE OR DELETE ON partner_identities
FOR EACH ROW EXECUTE FUNCTION partner_invalidate_auth_on_authority_change();

CREATE TABLE IF NOT EXISTS partner_invitation_contacts (
  invitation_id TEXT PRIMARY KEY REFERENCES partner_invitations(id),
  phone_lookup_hash BYTEA NOT NULL,
  encrypted_phone BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (octet_length(phone_lookup_hash) = 32),
  CHECK (octet_length(encryption_iv) = 12),
  CHECK (octet_length(encryption_auth_tag) = 16)
);

CREATE INDEX IF NOT EXISTS idx_partner_invitation_contact_lookup
  ON partner_invitation_contacts(phone_lookup_hash);

CREATE TABLE IF NOT EXISTS partner_phone_reveal_events (
  id TEXT PRIMARY KEY,
  phone_identity_id TEXT NOT NULL REFERENCES partner_phone_identities(id),
  revealed_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  revealed_under_global_appointment_id TEXT NOT NULL
    REFERENCES partner_global_role_appointments(id),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 2 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_partner_phone_reveal_events_identity
  ON partner_phone_reveal_events(phone_identity_id, created_at DESC);

CREATE OR REPLACE FUNCTION partner_validate_phone_reveal_authority()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  authority partner_global_role_appointments%ROWTYPE;
BEGIN
  SELECT * INTO authority
  FROM partner_global_role_appointments
  WHERE id = NEW.revealed_under_global_appointment_id;
  IF NOT FOUND OR authority.user_id <> NEW.revealed_by_user_id
    OR authority.role <> 'app_admin' OR authority.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Phone reveal requires an active app-admin appointment';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_phone_reveal_authority
  ON partner_phone_reveal_events;
CREATE TRIGGER trg_partner_validate_phone_reveal_authority
BEFORE INSERT OR UPDATE OF revealed_by_user_id, revealed_under_global_appointment_id
ON partner_phone_reveal_events
FOR EACH ROW EXECUTE FUNCTION partner_validate_phone_reveal_authority();

CREATE TABLE IF NOT EXISTS partner_auth_attempts (
  id TEXT PRIMARY KEY,
  operation TEXT NOT NULL CHECK (
    operation IN (
      'passkey_options', 'passkey_verify', 'invite_accept', 'recovery_issue',
      'recovery_accept', 'bootstrap', 'phone_lookup'
    )
  ),
  user_id TEXT REFERENCES partner_profiles(id),
  credential_id TEXT REFERENCES partner_webauthn_credentials(id),
  subject_hash BYTEA,
  ip_hash BYTEA NOT NULL,
  user_agent_hash BYTEA,
  succeeded BOOLEAN NOT NULL,
  outcome_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (subject_hash IS NULL OR octet_length(subject_hash) = 32),
  CHECK (octet_length(ip_hash) = 32),
  CHECK (user_agent_hash IS NULL OR octet_length(user_agent_hash) = 32),
  CHECK (char_length(outcome_code) BETWEEN 1 AND 80)
);

CREATE INDEX IF NOT EXISTS idx_partner_auth_attempts_ip_operation
  ON partner_auth_attempts(operation, ip_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_auth_attempts_subject
  ON partner_auth_attempts(operation, subject_hash, created_at DESC)
  WHERE subject_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS partner_auth_rate_buckets (
  bucket_key BYTEA PRIMARY KEY,
  operation TEXT NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  window_expires_at TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  blocked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (octet_length(bucket_key) = 32),
  CHECK (window_expires_at > window_started_at)
);

CREATE INDEX IF NOT EXISTS idx_partner_expired_rate_buckets
  ON partner_auth_rate_buckets(window_expires_at);

CREATE TABLE IF NOT EXISTS partner_share_events (
  id TEXT PRIMARY KEY,
  invitation_id TEXT REFERENCES partner_invitations(id),
  recovery_token_id TEXT REFERENCES partner_recovery_tokens(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  event_type TEXT NOT NULL CHECK (
    event_type IN ('created', 'copied', 'native_share_completed', 'accepted', 'revoked')
  ),
  client_platform TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (num_nonnulls(invitation_id, recovery_token_id) = 1),
  CHECK (client_platform IS NULL OR char_length(client_platform) <= 80)
);

CREATE INDEX IF NOT EXISTS idx_partner_invitation_share_events
  ON partner_share_events(invitation_id, created_at)
  WHERE invitation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_partner_recovery_share_events
  ON partner_share_events(recovery_token_id, created_at)
  WHERE recovery_token_id IS NOT NULL;

COMMENT ON TABLE partner_share_events IS
  'Records link creation/copy/share-sheet completion only. It never claims message delivery or Sent status.';

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1003, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
