-- LV Zion Study Rooms migration 039
-- Section 2 foundations: access requests, resource traits, explicit scheduling
-- blocks, single-resource writes, and the server-side preference/history fields.
-- Legacy Firebase bundles remain readable and are marked as history; every new
-- member/coordinator reservation must name exactly one resource type.

BEGIN;

ALTER TABLE rooms_reservations
  ADD COLUMN IF NOT EXISTS preferred_unit_id TEXT,
  ADD COLUMN IF NOT EXISTS legacy_bundle BOOLEAN NOT NULL DEFAULT FALSE;

-- Rows imported before this migration may contain the old room + whiteboard +
-- TV bundle. Preserve them as history instead of trying to rewrite a live
-- reservation into a different shape.
UPDATE rooms_reservations
   SET legacy_bundle = TRUE
 WHERE cardinality(requested_resource_types) <> 1
    OR source = 'firebase_import'
    OR status = 'pending_legacy';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'rooms_new_reservation_single_resource'
       AND conrelid = 'public.rooms_reservations'::regclass
  ) THEN
    ALTER TABLE rooms_reservations
      ADD CONSTRAINT rooms_new_reservation_single_resource
      CHECK (
        cardinality(requested_resource_types) = 1
        OR (legacy_bundle AND source = 'firebase_import')
      );
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS rooms_resource_feature_tags (
  resource_unit_id TEXT NOT NULL
    REFERENCES rooms_resource_units(id) ON DELETE CASCADE,
  feature_key TEXT NOT NULL
    CHECK (feature_key ~ '^[a-z][a-z0-9_]{1,60}$'),
  feature_value TEXT NOT NULL
    CHECK (char_length(trim(feature_value)) BETWEEN 1 AND 120),
  feature_label TEXT NOT NULL
    CHECK (char_length(trim(feature_label)) BETWEEN 1 AND 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (resource_unit_id, feature_key)
);

CREATE INDEX IF NOT EXISTS idx_rooms_resource_feature_tags_unit
  ON rooms_resource_feature_tags(resource_unit_id, feature_key);

-- The approved Open Span fixture restores the known whiteboard traits: units
-- 1–3 are Large and units 4–5 are Vertical; all five have matching podiums.
INSERT INTO rooms_resource_feature_tags
  (resource_unit_id, feature_key, feature_value, feature_label)
VALUES
  ('wb-1', 'whiteboard_size', 'large', 'Large'),
  ('wb-2', 'whiteboard_size', 'large', 'Large'),
  ('wb-3', 'whiteboard_size', 'large', 'Large'),
  ('wb-4', 'whiteboard_size', 'vertical', 'Vertical'),
  ('wb-5', 'whiteboard_size', 'vertical', 'Vertical'),
  ('wb-1', 'podium', 'matching', 'Matching podium'),
  ('wb-2', 'podium', 'matching', 'Matching podium'),
  ('wb-3', 'podium', 'matching', 'Matching podium'),
  ('wb-4', 'podium', 'matching', 'Matching podium'),
  ('wb-5', 'podium', 'matching', 'Matching podium')
ON CONFLICT (resource_unit_id, feature_key) DO NOTHING;

-- Coordinator-controlled closures/maintenance windows are separate from the
-- hard-coded worship service bands in policy.ts. They are checked inside the
-- booking transaction, so an inactive/closed interval cannot be raced by a
-- second writer.
CREATE TABLE IF NOT EXISTS rooms_schedule_blocks (
  id TEXT PRIMARY KEY,
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  block_type TEXT NOT NULL
    CHECK (block_type IN ('closure', 'service', 'maintenance')),
  label TEXT NOT NULL
    CHECK (char_length(trim(label)) BETWEEN 1 AND 160),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (booking_date = (ends_at AT TIME ZONE 'America/Los_Angeles')::DATE)
);

CREATE INDEX IF NOT EXISTS idx_rooms_schedule_blocks_date
  ON rooms_schedule_blocks(booking_date, starts_at, ends_at)
  WHERE active;

-- A booking and a coordinator closure use the same per-day transaction lock.
-- This trigger protects direct schedule-block writes too, so a closure cannot
-- commit between a booking's availability check and its reservation insert.
CREATE OR REPLACE FUNCTION rooms_schedule_block_lock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM pg_advisory_xact_lock(hashtext('rooms-schedule:' || OLD.booking_date::TEXT));
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.booking_date <> OLD.booking_date THEN
    IF OLD.booking_date < NEW.booking_date THEN
      PERFORM pg_advisory_xact_lock(hashtext('rooms-schedule:' || OLD.booking_date::TEXT));
      PERFORM pg_advisory_xact_lock(hashtext('rooms-schedule:' || NEW.booking_date::TEXT));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtext('rooms-schedule:' || NEW.booking_date::TEXT));
      PERFORM pg_advisory_xact_lock(hashtext('rooms-schedule:' || OLD.booking_date::TEXT));
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('rooms-schedule:' || NEW.booking_date::TEXT));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rooms_schedule_blocks_lock ON rooms_schedule_blocks;
CREATE TRIGGER rooms_schedule_blocks_lock
  BEFORE INSERT OR UPDATE OR DELETE ON rooms_schedule_blocks
  FOR EACH ROW EXECUTE FUNCTION rooms_schedule_block_lock();

CREATE TABLE IF NOT EXISTS rooms_access_requests (
  id TEXT PRIMARY KEY,
  requester_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'declined', 'cancelled')),
  request_reason TEXT
    CHECK (request_reason IS NULL OR char_length(trim(request_reason)) BETWEEN 1 AND 500),
  reviewed_by_user_id TEXT REFERENCES partner_profiles(id),
  review_reason TEXT
    CHECK (review_reason IS NULL OR char_length(trim(review_reason)) BETWEEN 1 AND 500),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (status = 'pending' AND reviewed_at IS NULL AND reviewed_by_user_id IS NULL)
    OR (status <> 'pending' AND reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_pending_access_request
  ON rooms_access_requests(requester_user_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_rooms_access_requests_review
  ON rooms_access_requests(status, requested_at, id);
CREATE INDEX IF NOT EXISTS idx_rooms_access_requests_requester
  ON rooms_access_requests(requester_user_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_access_requests_reviewer
  ON rooms_access_requests(reviewed_by_user_id, reviewed_at DESC)
  WHERE reviewed_by_user_id IS NOT NULL;

ALTER TABLE rooms_reservations
  ADD CONSTRAINT rooms_preferred_unit_id_length
  CHECK (preferred_unit_id IS NULL OR char_length(trim(preferred_unit_id)) BETWEEN 1 AND 120);

-- New tables are server-only. Migration 026's loop ran before they existed, so
-- repeat the explicit RLS/revoke boundary here.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN (
         'rooms_resource_feature_tags',
         'rooms_schedule_blocks',
         'rooms_access_requests'
       )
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

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1039, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
