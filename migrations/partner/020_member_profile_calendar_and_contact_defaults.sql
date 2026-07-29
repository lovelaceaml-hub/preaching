-- Preaching Companion migration 020
-- Adds encrypted member preaching details, private calendar feeds, group-default
-- contact visibility, and an explicit Bible-teacher collaborator role.

BEGIN;

ALTER TABLE partner_ministry_contacts
  ALTER COLUMN visibility SET DEFAULT 'group';

ALTER TABLE partner_ministry_contact_collaborators
  ADD COLUMN IF NOT EXISTS collaborator_role TEXT NOT NULL DEFAULT 'partner'
    CHECK (collaborator_role IN ('partner', 'bible_teacher'));

CREATE TABLE IF NOT EXISTS partner_member_preaching_profiles (
  user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id),
  preferred_location_id INTEGER REFERENCES locations(id),
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS partner_calendar_feeds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_calendar_feed
  ON partner_calendar_feeds(user_id)
  WHERE revoked_at IS NULL;

ALTER TABLE partner_member_preaching_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_calendar_feeds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_member_preaching_profiles FROM PUBLIC;
REVOKE ALL ON TABLE partner_calendar_feeds FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_member_preaching_profiles FROM anon;
    REVOKE ALL ON TABLE partner_calendar_feeds FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_member_preaching_profiles FROM authenticated;
    REVOKE ALL ON TABLE partner_calendar_feeds FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1020, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
