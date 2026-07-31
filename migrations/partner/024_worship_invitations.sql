-- LV Zion shared-app migration 024
-- Adds a server-only enrollment bridge so Worship can invite new shared
-- accounts without exposing or fabricating a Preaching organization.

BEGIN;

CREATE TABLE IF NOT EXISTS worship_enrollment_sessions (
  id TEXT PRIMARY KEY,
  token_hash BYTEA NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  invitation_id TEXT NOT NULL
    REFERENCES worship_invitations(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_worship_open_enrollment_sessions
  ON worship_enrollment_sessions(user_id, expires_at)
  WHERE consumed_at IS NULL;

ALTER TABLE worship_enrollment_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE worship_enrollment_sessions FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE worship_enrollment_sessions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE worship_enrollment_sessions FROM authenticated;
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1024, CURRENT_TIMESTAMP)
ON CONFLICT (version) DO NOTHING;

COMMIT;
