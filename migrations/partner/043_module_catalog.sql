-- LV Zion migration 043: catalog-backed module access.
-- Catalog rows describe modules and their release state. Route activation still
-- requires the exact compile-time registry in src/lib/module-access.ts.
-- Grants and denials remain interval records and are never removed by archive.
-- Once a denial has been written, rollback to pre-043 code is prohibited
-- because older code cannot enforce denial precedence. Recovery uses a forward
-- fix while this migration and its history tables remain in place.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_module_catalog (
  module_key TEXT PRIMARY KEY
    CHECK (module_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  display_name TEXT NOT NULL
    CHECK (char_length(trim(display_name)) BETWEEN 2 AND 120),
  description TEXT NOT NULL DEFAULT ''
    CHECK (char_length(description) <= 500),
  route TEXT
    CHECK (
      route IS NULL
      OR (
        route ~ '^/[A-Za-z0-9_./-]*$'
        AND route !~ '^//'
        AND char_length(route) <= 200
      )
    ),
  icon_key TEXT
    CHECK (icon_key IS NULL OR icon_key IN ('worship', 'preaching', 'rooms', 'generic')),
  status TEXT NOT NULL DEFAULT 'coming_soon'
    CHECK (status IN ('active', 'coming_soon', 'archived')),
  access_policy TEXT NOT NULL DEFAULT 'private'
    CHECK (access_policy IN ('private', 'public')),
  sort_order INTEGER NOT NULL DEFAULT 0
    CHECK (sort_order >= 0 AND sort_order <= 100000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TIMESTAMPTZ,
  pre_archive_status TEXT
    CHECK (pre_archive_status IS NULL OR pre_archive_status IN ('active', 'coming_soon')),
  CHECK (
    (status = 'archived' AND archived_at IS NOT NULL AND pre_archive_status IS NOT NULL)
    OR (status <> 'archived' AND archived_at IS NULL AND pre_archive_status IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_module_catalog_order
  ON partner_module_catalog(sort_order, module_key);
CREATE INDEX IF NOT EXISTS idx_partner_module_catalog_status
  ON partner_module_catalog(status, sort_order);

CREATE OR REPLACE FUNCTION partner_module_catalog_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Module catalog rows are retained';
  END IF;
  IF NEW.module_key IS DISTINCT FROM OLD.module_key THEN
    RAISE EXCEPTION 'Module catalog keys are immutable';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_module_catalog_guard ON partner_module_catalog;
CREATE TRIGGER trg_partner_module_catalog_guard
BEFORE UPDATE OR DELETE ON partner_module_catalog
FOR EACH ROW EXECUTE FUNCTION partner_module_catalog_guard();

INSERT INTO partner_module_catalog
  (module_key, display_name, description, route, icon_key, status,
   access_policy, sort_order)
VALUES
  ('worship', 'Worship Duty',
   'Coordinate worship assignments and service planning.', '/worship',
   'worship', 'active', 'private', 10),
  ('preaching', 'Preaching Companion',
   'Plan and record preaching activity.', '/partner',
   'preaching', 'coming_soon', 'private', 20),
  ('rooms', 'Study Rooms',
   'View and manage the Study Rooms schedule.', '/rooms',
   'rooms', 'active', 'private', 30)
ON CONFLICT (module_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS partner_module_denials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  module TEXT NOT NULL
    CHECK (module ~ '^[a-z][a-z0-9_]{1,63}$'),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  denied_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  denial_reason TEXT NOT NULL
    CHECK (char_length(trim(denial_reason)) BETWEEN 1 AND 500),
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  ending_reason TEXT
    CHECK (ending_reason IS NULL OR char_length(trim(ending_reason)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK (
    (ended_at IS NULL AND ended_by_user_id IS NULL)
    OR (ended_at IS NOT NULL AND ended_by_user_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_module_denial
  ON partner_module_denials(user_id, module) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_partner_module_denials_user
  ON partner_module_denials(user_id, module, ended_at);
CREATE INDEX IF NOT EXISTS idx_partner_module_denials_denied_by
  ON partner_module_denials(denied_by_user_id, started_at DESC);

CREATE OR REPLACE FUNCTION partner_module_denial_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Module denial history is retained';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.module IS DISTINCT FROM OLD.module
     OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Module denial identity is immutable';
  END IF;
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Module denial history is closed';
  END IF;
  IF NEW.ended_at IS NOT NULL
     AND (NEW.ended_by_user_id IS NULL OR NEW.ending_reason IS NULL) THEN
    RAISE EXCEPTION 'Closed module denials require an ending record';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_module_denial_guard ON partner_module_denials;
CREATE TRIGGER trg_partner_module_denial_guard
BEFORE UPDATE OR DELETE ON partner_module_denials
FOR EACH ROW EXECUTE FUNCTION partner_module_denial_guard();

-- Migration 032 originally constrained grants to the two shipped modules.
-- Keep every row and its interval history, but permit catalog keys added later.
ALTER TABLE partner_module_grants
  DROP CONSTRAINT IF EXISTS partner_module_grants_module_check;
ALTER TABLE partner_module_grants
  ADD CONSTRAINT partner_module_grants_module_check
  CHECK (module ~ '^[a-z][a-z0-9_]{1,63}$');

ALTER TABLE partner_module_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_module_denials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_module_catalog FROM PUBLIC;
REVOKE ALL ON TABLE partner_module_denials FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_module_catalog_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_module_denial_guard() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_module_catalog FROM anon;
    REVOKE ALL ON TABLE partner_module_denials FROM anon;
    REVOKE ALL ON FUNCTION public.partner_module_catalog_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_module_denial_guard() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_module_catalog FROM authenticated;
    REVOKE ALL ON TABLE partner_module_denials FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_module_catalog_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_module_denial_guard() FROM authenticated;
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1043, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
