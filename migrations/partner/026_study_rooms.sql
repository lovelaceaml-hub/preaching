-- LV Zion Study Rooms migration 026
-- Adds server-only room scheduling on the shared LV Zion identity. A logical
-- reservation may allocate several resource types, while PostgreSQL prevents
-- overlapping use of each exact numbered unit with a half-open [start, end)
-- exclusion constraint.

BEGIN;

CREATE TABLE IF NOT EXISTS rooms_resource_units (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  unit_number SMALLINT NOT NULL CHECK (unit_number > 0),
  label TEXT NOT NULL CHECK (char_length(trim(label)) BETWEEN 2 AND 80),
  sort_order SMALLINT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (resource_type, unit_number),
  UNIQUE (id, resource_type)
);

INSERT INTO rooms_resource_units
  (id, resource_type, unit_number, label, sort_order)
VALUES
  ('room-1', 'room', 1, 'Study Room 1', 1),
  ('room-2', 'room', 2, 'Study Room 2', 2),
  ('room-3', 'room', 3, 'Study Room 3', 3),
  ('room-4', 'room', 4, 'Study Room 4', 4),
  ('wb-1', 'whiteboard', 1, 'Whiteboard 1', 1),
  ('wb-2', 'whiteboard', 2, 'Whiteboard 2', 2),
  ('wb-3', 'whiteboard', 3, 'Whiteboard 3', 3),
  ('wb-4', 'whiteboard', 4, 'Whiteboard 4', 4),
  ('wb-5', 'whiteboard', 5, 'Whiteboard 5', 5),
  ('tv-1', 'tv', 1, 'TV 1', 1),
  ('tv-2', 'tv', 2, 'TV 2', 2),
  ('tv-3', 'tv', 3, 'TV 3', 3)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS rooms_coordinator_appointments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  appointed_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  appointment_reason TEXT CHECK (
    appointment_reason IS NULL
    OR char_length(trim(appointment_reason)) BETWEEN 1 AND 500
  ),
  ending_reason TEXT CHECK (
    ending_reason IS NULL
    OR char_length(trim(ending_reason)) BETWEEN 1 AND 500
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_active_coordinator
  ON rooms_coordinator_appointments(user_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_coordinator_user
  ON rooms_coordinator_appointments(user_id, ended_at);
CREATE INDEX IF NOT EXISTS idx_rooms_coordinator_appointed_by
  ON rooms_coordinator_appointments(appointed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_rooms_coordinator_ended_by
  ON rooms_coordinator_appointments(ended_by_user_id)
  WHERE ended_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS rooms_reservations (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT REFERENCES partner_profiles(id),
  display_name_snapshot TEXT NOT NULL
    CHECK (char_length(trim(display_name_snapshot)) BETWEEN 2 AND 120),
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  original_ends_at TIMESTAMPTZ NOT NULL,
  requested_resource_types TEXT[] NOT NULL,
  purpose TEXT NOT NULL CHECK (
    purpose IN (
      'contact', 'new-member', 'group', 'study-member',
      'meeting', 'other', 'blocked'
    )
  ),
  purpose_details TEXT CHECK (
    purpose_details IS NULL OR char_length(trim(purpose_details)) <= 240
  ),
  status TEXT NOT NULL CHECK (
    status IN ('confirmed', 'pending_legacy', 'cancelled', 'declined')
  ),
  source TEXT NOT NULL CHECK (
    source IN ('member', 'coordinator', 'firebase_import')
  ),
  created_by_user_id TEXT REFERENCES partner_profiles(id),
  decided_at TIMESTAMPTZ,
  decided_by_user_id TEXT REFERENCES partner_profiles(id),
  cancelled_at TIMESTAMPTZ,
  cancelled_by_user_id TEXT REFERENCES partner_profiles(id),
  ended_early_at TIMESTAMPTZ,
  ended_early_by_user_id TEXT REFERENCES partner_profiles(id),
  legacy_firestore_id TEXT UNIQUE,
  legacy_source_sha256 TEXT CHECK (
    legacy_source_sha256 IS NULL OR legacy_source_sha256 ~ '^[a-f0-9]{64}$'
  ),
  source_created_at TIMESTAMPTZ,
  source_updated_at TIMESTAMPTZ,
  source_decided_at TIMESTAMPTZ,
  imported_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (ends_at > starts_at),
  CHECK (original_ends_at >= ends_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (booking_date = (ends_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (cardinality(requested_resource_types) BETWEEN 1 AND 3),
  CHECK (
    requested_resource_types <@ ARRAY['room', 'whiteboard', 'tv']::TEXT[]
  ),
  CHECK (
    cardinality(requested_resource_types) = 1
    OR (
      cardinality(requested_resource_types) = 2
      AND requested_resource_types[1] <> requested_resource_types[2]
    )
    OR (
      cardinality(requested_resource_types) = 3
      AND requested_resource_types[1] <> requested_resource_types[2]
      AND requested_resource_types[1] <> requested_resource_types[3]
      AND requested_resource_types[2] <> requested_resource_types[3]
    )
  ),
  CHECK (purpose <> 'other' OR nullif(trim(purpose_details), '') IS NOT NULL),
  CHECK (
    (status = 'cancelled' AND cancelled_at IS NOT NULL
      AND cancelled_by_user_id IS NOT NULL)
    OR status <> 'cancelled'
  )
);

CREATE INDEX IF NOT EXISTS idx_rooms_reservation_schedule
  ON rooms_reservations(booking_date, status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_rooms_reservation_owner
  ON rooms_reservations(owner_user_id, booking_date, status)
  WHERE owner_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_reservation_created_by
  ON rooms_reservations(created_by_user_id)
  WHERE created_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_reservation_decided_by
  ON rooms_reservations(decided_by_user_id)
  WHERE decided_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_reservation_cancelled_by
  ON rooms_reservations(cancelled_by_user_id)
  WHERE cancelled_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_reservation_ended_early_by
  ON rooms_reservations(ended_early_by_user_id)
  WHERE ended_early_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_pending_legacy
  ON rooms_reservations(booking_date, starts_at)
  WHERE status = 'pending_legacy';

CREATE TABLE IF NOT EXISTS rooms_reservation_allocations (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  resource_unit_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  occupied_during TSTZRANGE GENERATED ALWAYS AS (
    tstzrange(starts_at, ends_at, '[)')
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (resource_unit_id, resource_type)
    REFERENCES rooms_resource_units(id, resource_type),
  UNIQUE (reservation_id, resource_type),
  CHECK (ends_at > starts_at)
);

-- PGlite does not bundle btree_gist, so each known unit receives its own
-- partial GiST exclusion over the range. The resource-unit predicate makes
-- these equivalent to a compound (unit equality, range overlap) constraint
-- while remaining rehearsal-compatible and race-proof in production.
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_room_1_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-1');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_room_2_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-2');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_room_3_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-3');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_room_4_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-4');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_wb_1_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-1');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_wb_2_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-2');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_wb_3_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-3');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_wb_4_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-4');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_wb_5_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-5');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_tv_1_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'tv-1');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_tv_2_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'tv-2');
ALTER TABLE rooms_reservation_allocations
  ADD CONSTRAINT rooms_tv_3_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'tv-3');

CREATE INDEX IF NOT EXISTS idx_rooms_allocation_reservation
  ON rooms_reservation_allocations(reservation_id);
CREATE INDEX IF NOT EXISTS idx_rooms_allocation_unit_schedule
  ON rooms_reservation_allocations(resource_unit_id, starts_at, ends_at)
  WHERE active;
CREATE INDEX IF NOT EXISTS idx_rooms_allocation_unit_type
  ON rooms_reservation_allocations(resource_unit_id, resource_type);

CREATE OR REPLACE FUNCTION rooms_prepare_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  reservation rooms_reservations%ROWTYPE;
  unit rooms_resource_units%ROWTYPE;
BEGIN
  SELECT * INTO reservation
    FROM rooms_reservations WHERE id = NEW.reservation_id;
  SELECT * INTO unit
    FROM rooms_resource_units WHERE id = NEW.resource_unit_id;
  IF NOT FOUND OR NOT unit.active OR unit.resource_type <> NEW.resource_type THEN
    RAISE EXCEPTION 'Study Rooms allocation requires an active matching unit';
  END IF;
  IF NOT (NEW.resource_type = ANY(reservation.requested_resource_types)) THEN
    RAISE EXCEPTION 'Study Rooms allocation type was not requested';
  END IF;
  NEW.starts_at := reservation.starts_at;
  NEW.ends_at := reservation.ends_at;
  NEW.active := reservation.status = 'confirmed';
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_prepare_allocation
  ON rooms_reservation_allocations;
CREATE TRIGGER trg_rooms_prepare_allocation
BEFORE INSERT OR UPDATE OF
  reservation_id, resource_unit_id, resource_type, starts_at, ends_at, active
ON rooms_reservation_allocations
FOR EACH ROW EXECUTE FUNCTION rooms_prepare_allocation();

CREATE OR REPLACE FUNCTION rooms_sync_reservation_allocations()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE rooms_reservation_allocations
     SET starts_at = NEW.starts_at,
         ends_at = NEW.ends_at,
         active = NEW.status = 'confirmed',
         updated_at = CURRENT_TIMESTAMP
   WHERE reservation_id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_sync_reservation_allocations
  ON rooms_reservations;
CREATE TRIGGER trg_rooms_sync_reservation_allocations
AFTER UPDATE OF starts_at, ends_at, status ON rooms_reservations
FOR EACH ROW EXECUTE FUNCTION rooms_sync_reservation_allocations();

CREATE TABLE IF NOT EXISTS rooms_private_notes (
  reservation_id TEXT PRIMARY KEY
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL CHECK (octet_length(encryption_iv) = 12),
  encryption_auth_tag BYTEA NOT NULL
    CHECK (octet_length(encryption_auth_tag) = 16),
  encryption_key_version INTEGER NOT NULL
    CHECK (encryption_key_version > 0),
  updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rooms_private_note_updated_by
  ON rooms_private_notes(updated_by_user_id);

CREATE TABLE IF NOT EXISTS rooms_audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES partner_profiles(id),
  action TEXT NOT NULL CHECK (char_length(trim(action)) BETWEEN 2 AND 100),
  resource_type TEXT NOT NULL
    CHECK (char_length(trim(resource_type)) BETWEEN 2 AND 100),
  resource_id TEXT,
  before_json JSONB,
  after_json JSONB,
  reason TEXT CHECK (
    reason IS NULL OR char_length(trim(reason)) BETWEEN 1 AND 500
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rooms_audit_actor
  ON rooms_audit_events(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_audit_resource
  ON rooms_audit_events(resource_type, resource_id, created_at DESC);

CREATE OR REPLACE FUNCTION rooms_reject_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms audit history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_audit_append_only ON rooms_audit_events;
CREATE TRIGGER trg_rooms_audit_append_only
BEFORE UPDATE OR DELETE ON rooms_audit_events
FOR EACH ROW EXECUTE FUNCTION rooms_reject_audit_mutation();

REVOKE ALL ON FUNCTION public.rooms_prepare_allocation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_sync_reservation_allocations() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reject_audit_mutation() FROM PUBLIC;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public' AND tablename LIKE 'rooms\_%' ESCAPE '\'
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
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.rooms_prepare_allocation() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_sync_reservation_allocations() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_reject_audit_mutation() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.rooms_prepare_allocation() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_sync_reservation_allocations() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_reject_audit_mutation() FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1026, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
