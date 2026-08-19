-- LV Zion Study Rooms migration 043
-- Section 7: coordinator operations console. Manual unit holds and append-only
-- evidence of coordinator follow-up on failed push delivery.

BEGIN;

CREATE TABLE IF NOT EXISTS rooms_resource_holds (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  resource_unit_id TEXT NOT NULL,
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  hold_kind TEXT NOT NULL
    CHECK (hold_kind IN ('maintenance', 'safety', 'coordinator_reserved')),
  label TEXT NOT NULL
    CHECK (char_length(trim(label)) BETWEEN 1 AND 160),
  reason TEXT NOT NULL
    CHECK (char_length(trim(reason)) BETWEEN 2 AND 500),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  ending_reason TEXT
    CHECK (ending_reason IS NULL OR char_length(trim(ending_reason)) BETWEEN 2 AND 500),
  occupied_during TSTZRANGE GENERATED ALWAYS AS (
    tstzrange(starts_at, ends_at, '[)')
  ) STORED,
  FOREIGN KEY (resource_unit_id, resource_type)
    REFERENCES rooms_resource_units(id, resource_type),
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (booking_date = (ends_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (
    (active AND ended_at IS NULL AND ended_by_user_id IS NULL AND ending_reason IS NULL)
    OR (NOT active AND ended_at IS NOT NULL AND ended_by_user_id IS NOT NULL AND ending_reason IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_rooms_resource_holds_window
  ON rooms_resource_holds(resource_type, booking_date, starts_at, ends_at)
  WHERE active;

ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_room_1_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-1');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_room_2_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-2');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_room_3_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-3');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_room_4_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'room-4');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_wb_1_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-1');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_wb_2_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-2');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_wb_3_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-3');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_wb_4_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-4');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_wb_5_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'wb-5');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_tv_1_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'tv-1');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_tv_2_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'tv-2');
ALTER TABLE rooms_resource_holds
  ADD CONSTRAINT rooms_tv_3_hold_time_no_overlap
  EXCLUDE USING gist (occupied_during WITH &&)
  WHERE (active AND resource_unit_id = 'tv-3');

CREATE OR REPLACE FUNCTION rooms_resource_hold_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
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

CREATE OR REPLACE FUNCTION rooms_resource_hold_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms manual holds are permanent';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.resource_unit_id IS DISTINCT FROM OLD.resource_unit_id
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.hold_kind IS DISTINCT FROM OLD.hold_kind
     OR NEW.label IS DISTINCT FROM OLD.label
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms manual hold terms are immutable';
  END IF;
  IF OLD.active IS DISTINCT FROM TRUE
     OR NEW.active IS DISTINCT FROM FALSE
     OR NEW.ended_at IS NULL
     OR NEW.ended_by_user_id IS NULL
     OR NEW.ending_reason IS NULL THEN
    RAISE EXCEPTION 'Study Rooms manual hold may only be ended once';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_resource_hold_lock ON rooms_resource_holds;
CREATE TRIGGER trg_rooms_resource_hold_lock
BEFORE INSERT OR UPDATE OR DELETE ON rooms_resource_holds
FOR EACH ROW EXECUTE FUNCTION rooms_resource_hold_lock();

DROP TRIGGER IF EXISTS trg_rooms_resource_hold_guard ON rooms_resource_holds;
CREATE TRIGGER trg_rooms_resource_hold_guard
BEFORE UPDATE OR DELETE ON rooms_resource_holds
FOR EACH ROW EXECUTE FUNCTION rooms_resource_hold_guard();

CREATE TABLE IF NOT EXISTS rooms_push_follow_ups (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL
    REFERENCES rooms_notifications(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('retried', 'resolved')),
  reason TEXT CHECK (reason IS NULL OR char_length(trim(reason)) BETWEEN 2 AND 300),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (action <> 'resolved' OR reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_rooms_push_follow_ups_notification
  ON rooms_push_follow_ups(notification_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_push_follow_up_resolved
  ON rooms_push_follow_ups(notification_id)
  WHERE action = 'resolved';

CREATE OR REPLACE FUNCTION rooms_push_follow_up_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms push follow-up evidence is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_push_follow_up_guard ON rooms_push_follow_ups;
CREATE TRIGGER trg_rooms_push_follow_up_guard
BEFORE UPDATE OR DELETE ON rooms_push_follow_ups
FOR EACH ROW EXECUTE FUNCTION rooms_push_follow_up_guard();

CREATE OR REPLACE FUNCTION rooms_reject_console_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms console evidence cannot be truncated';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'rooms_resource_holds', 'rooms_push_follow_ups'
  ]
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%s_no_truncate ON public.%I',
      table_name, table_name
    );
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON public.%I '
      || 'FOR EACH STATEMENT EXECUTE FUNCTION rooms_reject_console_truncate()',
      table_name, table_name
    );
  END LOOP;
END;
$$;

ALTER TABLE rooms_notifications
  DROP CONSTRAINT IF EXISTS rooms_notifications_kind_check,
  DROP CONSTRAINT IF EXISTS rooms_notifications_kind_allowed;
ALTER TABLE rooms_notifications
  ADD CONSTRAINT rooms_notifications_kind_allowed CHECK (
    kind IN (
      'override_submitted', 'override_approved', 'override_declined',
      'override_displaced', 'override_moved', 'override_shortened',
      'replacement_offered', 'priority_reclassified',
      'restoration_offered', 'appeal_decided',
      'reservation_reminder', 'reservation_extended',
      'transfer_offered', 'transfer_accepted', 'transfer_revoked',
      'issue_acknowledged', 'waitlist_offer', 'waitlist_claimed',
      'waitlist_passed', 'waitlist_expired',
      'coordinator_reservation_edited'
    )
  );

REVOKE ALL ON FUNCTION public.rooms_resource_hold_lock() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_resource_hold_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_push_follow_up_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reject_console_truncate() FROM PUBLIC;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN ('rooms_resource_holds', 'rooms_push_follow_ups')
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
    REVOKE ALL ON FUNCTION public.rooms_resource_hold_lock() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_resource_hold_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_push_follow_up_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_reject_console_truncate() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.rooms_resource_hold_lock() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_resource_hold_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_push_follow_up_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_reject_console_truncate() FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1043, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
