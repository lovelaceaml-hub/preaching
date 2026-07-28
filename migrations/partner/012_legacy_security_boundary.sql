-- Partner Scheduling migration 012
-- Adds revocable legacy coordinator sessions, removes name-based signup
-- collisions, and keeps the new session table outside public REST access.

BEGIN;

CREATE TABLE IF NOT EXISTS clusters (
  id SERIAL PRIMARY KEY,
  region TEXT NOT NULL,
  name TEXT NOT NULL,
  cross_streets TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS locations (
  id SERIAL PRIMARY KEY,
  cluster_id INTEGER NOT NULL REFERENCES clusters(id),
  name TEXT NOT NULL,
  chain TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'grocery',
  address TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  traffic INTEGER NOT NULL DEFAULT 2
);

CREATE TABLE IF NOT EXISTS signups (
  id SERIAL PRIMARY KEY,
  date TEXT NOT NULL,
  slot TEXT NOT NULL,
  location_id INTEGER REFERENCES locations(id),
  member_name TEXT NOT NULL,
  grp TEXT NOT NULL,
  owner_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS legacy_admin_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_legacy_admin_session_expiry
  ON legacy_admin_sessions(expires_at);

ALTER TABLE locations
  ADD COLUMN IF NOT EXISTS traffic INTEGER NOT NULL DEFAULT 2;
ALTER TABLE signups
  ALTER COLUMN location_id DROP NOT NULL;
ALTER TABLE signups
  DROP CONSTRAINT IF EXISTS signups_date_slot_location_id_member_name_key;
DROP INDEX IF EXISTS uniq_signup_member;
CREATE INDEX IF NOT EXISTS idx_signups_date ON signups(date);
CREATE INDEX IF NOT EXISTS idx_signups_token ON signups(owner_token);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'clusters', 'locations', 'signups', 'legacy_admin_sessions'
  ]
  LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', table_name);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', table_name);
      END IF;
    END IF;
  END LOOP;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1012, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT(version) DO NOTHING;

COMMIT;
