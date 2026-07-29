-- Preaching Companion migration 021
-- Adds reusable group/unit join links with leader approval after a member
-- submits a signup request.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_group_join_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  group_id TEXT NOT NULL REFERENCES partner_groups(id),
  unit_id TEXT REFERENCES partner_units(id),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_group_join_scope
  ON partner_group_join_links(group_id, COALESCE(unit_id, ''))
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_group_join_applications (
  id TEXT PRIMARY KEY,
  join_link_id TEXT NOT NULL REFERENCES partner_group_join_links(id),
  receipt_token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'reviewing', 'approved', 'declined')),
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TIMESTAMPTZ,
  reviewed_by_user_id TEXT REFERENCES partner_profiles(id),
  review_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_partner_group_join_application_queue
  ON partner_group_join_applications(join_link_id, status, created_at);

ALTER TABLE partner_group_join_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_group_join_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_group_join_links FROM PUBLIC;
REVOKE ALL ON TABLE partner_group_join_applications FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_group_join_links FROM anon;
    REVOKE ALL ON TABLE partner_group_join_applications FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_group_join_links FROM authenticated;
    REVOKE ALL ON TABLE partner_group_join_applications FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1021, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
