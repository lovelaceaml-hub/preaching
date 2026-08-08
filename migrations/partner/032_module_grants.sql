-- LV Zion migration 032 — per-app module grants
--
-- Group D of the Simple Sign-in plan replaces the old all-or-nothing account
-- standing check with an explicit answer to a narrower question: may this
-- account open Worship Duty or Study Rooms? A new sign-up must begin with no
-- module access, while an administrator must be able to grant one module and
-- later end that grant without erasing the history of who made the decision.
--
-- This is an interval rather than a boolean so every grant and its end remain
-- auditable. The partial unique index permits one live grant per person and
-- module while preserving all ended grants. The table is server-only: the
-- browser roles receive no access, and the RLS statements are explicit because
-- migration 026's rooms-only loop would silently miss this partner_* table.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_module_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  module TEXT NOT NULL CHECK (module IN ('worship', 'rooms')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  granted_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  grant_reason TEXT CHECK (
    grant_reason IS NULL
    OR char_length(trim(grant_reason)) BETWEEN 1 AND 500
  ),
  ending_reason TEXT CHECK (
    ending_reason IS NULL
    OR char_length(trim(ending_reason)) BETWEEN 1 AND 500
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_module_grant
  ON partner_module_grants(user_id, module) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_partner_module_grants_user
  ON partner_module_grants(user_id, module, ended_at);
CREATE INDEX IF NOT EXISTS idx_partner_module_grants_granted_by
  ON partner_module_grants(granted_by_user_id);
CREATE INDEX IF NOT EXISTS idx_partner_module_grants_ended_by
  ON partner_module_grants(ended_by_user_id)
  WHERE ended_by_user_id IS NOT NULL;

ALTER TABLE partner_module_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_module_grants FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_module_grants FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_module_grants FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1032, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
