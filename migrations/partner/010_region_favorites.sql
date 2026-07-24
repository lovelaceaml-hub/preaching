-- Partner Scheduling migration 010
-- Adds member-owned favorite regions for location recommendations.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_member_region_favorites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  region TEXT NOT NULL CHECK (char_length(btrim(region)) BETWEEN 2 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at TIMESTAMPTZ,
  removed_by_user_id TEXT REFERENCES partner_profiles(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_region_favorite
  ON partner_member_region_favorites(user_id, region)
  WHERE removed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_region_favorites_region
  ON partner_member_region_favorites(region)
  WHERE removed_at IS NULL;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1010, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
