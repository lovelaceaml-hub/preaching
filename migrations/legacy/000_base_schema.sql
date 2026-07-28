-- Prime Time legacy base schema
-- Required before Partner Scheduling migration 000 because assignments retain
-- a foreign key to the shared preaching locations directory.

BEGIN;

CREATE TABLE IF NOT EXISTS legacy_ordered_migrations (
  filename TEXT PRIMARY KEY,
  checksum_sha256 TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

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

CREATE INDEX IF NOT EXISTS idx_signups_date ON signups(date);
CREATE INDEX IF NOT EXISTS idx_signups_token ON signups(owner_token);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'legacy_ordered_migrations', 'clusters', 'locations', 'signups'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', table_name);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', table_name);
    END IF;
  END LOOP;
END;
$$;

COMMIT;
