-- Partner Scheduling migration 015
-- Adds privacy-safe support requests and permanent-deletion tombstones.

BEGIN;

ALTER TABLE partner_profiles
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by_user_id TEXT REFERENCES partner_profiles(id),
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT,
  ADD COLUMN IF NOT EXISTS support_notification_email_ciphertext BYTEA,
  ADD COLUMN IF NOT EXISTS support_notification_email_iv BYTEA,
  ADD COLUMN IF NOT EXISTS support_notification_email_tag BYTEA,
  ADD COLUMN IF NOT EXISTS support_notification_email_key_version INTEGER,
  ADD COLUMN IF NOT EXISTS support_notification_email_masked TEXT,
  ADD COLUMN IF NOT EXISTS support_notification_email_consented_at TIMESTAMPTZ;

ALTER TABLE partner_profiles
  DROP CONSTRAINT IF EXISTS partner_profiles_support_notification_email_check,
  ADD CONSTRAINT partner_profiles_support_notification_email_check CHECK (
    (
      support_notification_email_ciphertext IS NULL
      AND support_notification_email_iv IS NULL
      AND support_notification_email_tag IS NULL
      AND support_notification_email_key_version IS NULL
      AND support_notification_email_masked IS NULL
      AND support_notification_email_consented_at IS NULL
    )
    OR
    (
      support_notification_email_ciphertext IS NOT NULL
      AND octet_length(support_notification_email_iv) = 12
      AND octet_length(support_notification_email_tag) = 16
      AND support_notification_email_key_version IS NOT NULL
      AND support_notification_email_masked IS NOT NULL
      AND support_notification_email_consented_at IS NOT NULL
    )
  );

ALTER TABLE partner_age_groups
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by_user_id TEXT REFERENCES partner_profiles(id);

ALTER TABLE partner_groups
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by_user_id TEXT REFERENCES partner_profiles(id);

ALTER TABLE partner_units
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by_user_id TEXT REFERENCES partner_profiles(id);

CREATE TABLE IF NOT EXISTS partner_deletion_tombstones (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('member', 'age_group', 'group', 'unit')),
  resource_id TEXT NOT NULL,
  tombstone_label TEXT NOT NULL,
  deleted_by_user_id TEXT REFERENCES partner_profiles(id),
  impact_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(resource_type, resource_id)
);

CREATE TABLE IF NOT EXISTS partner_support_requests (
  id TEXT PRIMARY KEY,
  requester_user_id TEXT REFERENCES partner_profiles(id) ON DELETE SET NULL,
  category TEXT NOT NULL
    CHECK (category IN ('suggestion', 'error', 'account_help', 'other')),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 3 AND 4000),
  reply_contact_ciphertext BYTEA,
  reply_contact_iv BYTEA,
  reply_contact_tag BYTEA,
  reply_contact_key_version INTEGER,
  masked_reply_contact TEXT,
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TIMESTAMPTZ,
  CHECK (
    (
      reply_contact_ciphertext IS NULL
      AND reply_contact_iv IS NULL
      AND reply_contact_tag IS NULL
      AND reply_contact_key_version IS NULL
    )
    OR
    (
      reply_contact_ciphertext IS NOT NULL
      AND octet_length(reply_contact_iv) = 12
      AND octet_length(reply_contact_tag) = 16
      AND reply_contact_key_version IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_support_inbox
  ON partner_support_requests(status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_support_request_key
  ON partner_support_requests(request_id)
  WHERE request_id IS NOT NULL;

ALTER TABLE partner_deletion_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_support_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_deletion_tombstones, partner_support_requests FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_deletion_tombstones, partner_support_requests FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_deletion_tombstones, partner_support_requests FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1015, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
