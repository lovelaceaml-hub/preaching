-- LV Zion Study Rooms migration 042
-- Section 6: priority/FIFO waitlists, module-scoped encrypted push consent,
-- and durable offer/delivery evidence. Everything is additive after 041.
-- No browser role receives access to these server-only tables.

BEGIN;

-- The trigger is SECURITY INVOKER and only uses pg_catalog built-ins. Pinning
-- its runtime search path removes the mutable-path advisor warning without
-- changing the trigger's lock semantics.
ALTER FUNCTION public.rooms_schedule_block_lock() SET search_path = '';

ALTER TABLE rooms_notifications
  ADD COLUMN IF NOT EXISTS waitlist_entry_id TEXT,
  ADD COLUMN IF NOT EXISTS waitlist_offer_id TEXT;

CREATE TABLE IF NOT EXISTS rooms_waitlist_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  preferred_unit_id TEXT,
  purpose TEXT NOT NULL CHECK (
    purpose IN ('contact', 'new-member', 'group', 'study-member', 'meeting', 'other')
  ),
  purpose_details TEXT
    CHECK (purpose_details IS NULL OR char_length(trim(purpose_details)) <= 240),
  priority_level SMALLINT NOT NULL CHECK (priority_level BETWEEN 1 AND 4),
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'offered', 'claimed', 'withdrawn', 'expired')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TIMESTAMPTZ,
  claimed_reservation_id TEXT REFERENCES rooms_reservations(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (booking_date = (ends_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (preferred_unit_id IS NULL OR char_length(trim(preferred_unit_id)) BETWEEN 1 AND 120),
  CHECK (purpose <> 'other' OR nullif(trim(purpose_details), '') IS NOT NULL),
  CHECK (status IN ('waiting', 'offered') OR resolved_at IS NOT NULL),
  CHECK (status <> 'claimed' OR claimed_reservation_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_waitlist_live_entry
  ON rooms_waitlist_entries(user_id, booking_date, resource_type, starts_at, ends_at)
  WHERE status IN ('waiting', 'offered');
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_queue
  ON rooms_waitlist_entries(
    booking_date, resource_type, starts_at, ends_at,
    priority_level, requested_at, id
  )
  WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_member
  ON rooms_waitlist_entries(user_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_status
  ON rooms_waitlist_entries(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_claimed_reservation
  ON rooms_waitlist_entries(claimed_reservation_id)
  WHERE claimed_reservation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS rooms_waitlist_offers (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES rooms_waitlist_entries(id) ON DELETE CASCADE,
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  offered_unit_id TEXT REFERENCES rooms_resource_units(id),
  offered_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'claimed', 'passed', 'expired', 'withdrawn', 'superseded')),
  claimed_reservation_id TEXT REFERENCES rooms_reservations(id) ON DELETE SET NULL,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (booking_date = (ends_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (expires_at <= starts_at),
  CHECK (state = 'pending' OR responded_at IS NOT NULL),
  CHECK (state <> 'claimed' OR claimed_reservation_id IS NOT NULL)
);

-- One offer can own a newly-opened exact capacity. The transaction holding the
-- rooms-capacity lock creates it, and this unique backstop makes concurrent
-- openings converge to one valid offer even if callers race.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_waitlist_pending_capacity
  ON rooms_waitlist_offers(booking_date, resource_type, starts_at, ends_at)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_offers_entry
  ON rooms_waitlist_offers(entry_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_offers_expiry
  ON rooms_waitlist_offers(state, expires_at, created_at)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_offers_member
  ON rooms_waitlist_offers(entry_id, state, expires_at);

-- A release can race a live offer, a restoration hold, or a transient database
-- failure. Keep one durable retry row per released capacity unit so a later
-- claim/pass/expiry or the minute scheduler can retry without changing the
-- booking that created the opening.
CREATE TABLE IF NOT EXISTS rooms_waitlist_advancement_jobs (
  id TEXT PRIMARY KEY,
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'completed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_attempt_at TIMESTAMPTZ,
  last_error_code TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (booking_date = (ends_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (state = 'pending' OR completed_at IS NOT NULL)
);

-- Keep one durable row per release. Multiple units can open in the same span
-- while the first offer is pending; collapsing those rows would strand the
-- later unit after the first member claims or passes.
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_advancement_jobs_opening
  ON rooms_waitlist_advancement_jobs(booking_date, resource_type, starts_at, ends_at, state);
CREATE INDEX IF NOT EXISTS idx_rooms_waitlist_advancement_jobs_pending
  ON rooms_waitlist_advancement_jobs(state, created_at, id)
  WHERE state = 'pending';

CREATE OR REPLACE FUNCTION rooms_waitlist_advancement_job_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms waitlist advancement evidence is permanent';
  END IF;
  IF OLD.state = 'completed' THEN
    RAISE EXCEPTION 'Study Rooms waitlist advancement job is already completed';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms waitlist advancement terms are immutable';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NEW.state <> 'completed' THEN
    RAISE EXCEPTION 'Study Rooms waitlist advancement status transition is not allowed';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_waitlist_advancement_job_guard ON rooms_waitlist_advancement_jobs;
CREATE TRIGGER trg_rooms_waitlist_advancement_job_guard
BEFORE UPDATE OR DELETE ON rooms_waitlist_advancement_jobs
FOR EACH ROW EXECUTE FUNCTION rooms_waitlist_advancement_job_guard();

CREATE OR REPLACE FUNCTION rooms_waitlist_entry_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms waitlist entries are permanent';
  END IF;
  IF OLD.status IN ('claimed', 'withdrawn', 'expired') THEN
    RAISE EXCEPTION 'Study Rooms waitlist entry is already resolved';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.preferred_unit_id IS DISTINCT FROM OLD.preferred_unit_id
     OR NEW.purpose IS DISTINCT FROM OLD.purpose
     OR NEW.purpose_details IS DISTINCT FROM OLD.purpose_details
     OR NEW.priority_level IS DISTINCT FROM OLD.priority_level
     OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms waitlist evidence is immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'waiting' AND NEW.status IN ('offered', 'withdrawn', 'expired'))
    OR (OLD.status = 'offered' AND NEW.status IN ('waiting', 'claimed', 'withdrawn', 'expired'))
  ) THEN
    RAISE EXCEPTION 'Study Rooms waitlist status transition is not allowed';
  END IF;
  IF NEW.status = 'claimed' AND NEW.claimed_reservation_id IS NULL THEN
    RAISE EXCEPTION 'A claimed waitlist entry needs a reservation';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_waitlist_entry_guard ON rooms_waitlist_entries;
CREATE TRIGGER trg_rooms_waitlist_entry_guard
BEFORE UPDATE OR DELETE ON rooms_waitlist_entries
FOR EACH ROW EXECUTE FUNCTION rooms_waitlist_entry_guard();

CREATE OR REPLACE FUNCTION rooms_waitlist_offer_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms waitlist offers are permanent';
  END IF;
  IF OLD.state <> 'pending' THEN
    RAISE EXCEPTION 'Study Rooms waitlist offer is already resolved';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.entry_id IS DISTINCT FROM OLD.entry_id
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.offered_unit_id IS DISTINCT FROM OLD.offered_unit_id
     OR NEW.offered_at IS DISTINCT FROM OLD.offered_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms waitlist offer terms are immutable';
  END IF;
  IF NEW.state NOT IN ('claimed', 'passed', 'expired', 'withdrawn', 'superseded') THEN
    RAISE EXCEPTION 'Study Rooms waitlist offer status transition is not allowed';
  END IF;
  IF NEW.state = 'claimed' AND NEW.claimed_reservation_id IS NULL THEN
    RAISE EXCEPTION 'A claimed waitlist offer needs a reservation';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_waitlist_offer_guard ON rooms_waitlist_offers;
CREATE TRIGGER trg_rooms_waitlist_offer_guard
BEFORE UPDATE OR DELETE ON rooms_waitlist_offers
FOR EACH ROW EXECUTE FUNCTION rooms_waitlist_offer_guard();

-- Rooms push is module-scoped. It deliberately does not reuse the Worship
-- subscription table, so turning Worship alerts off cannot disable a Rooms
-- subscription (or make a Rooms-only opt-in receive Worship payloads).
CREATE TABLE IF NOT EXISTS rooms_push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  endpoint_hash BYTEA NOT NULL UNIQUE,
  encrypted_subscription BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL CHECK (octet_length(encryption_iv) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  consented_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_rooms_push_subscriptions_user
  ON rooms_push_subscriptions(user_id, revoked_at, created_at DESC);

CREATE OR REPLACE FUNCTION rooms_push_subscription_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms push subscriptions are revoked, not deleted';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.endpoint_hash IS DISTINCT FROM OLD.endpoint_hash
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.consented_at IS DISTINCT FROM OLD.consented_at THEN
    RAISE EXCEPTION 'Study Rooms push subscription ownership is immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_push_subscription_guard ON rooms_push_subscriptions;
CREATE TRIGGER trg_rooms_push_subscription_guard
BEFORE UPDATE OR DELETE ON rooms_push_subscriptions
FOR EACH ROW EXECUTE FUNCTION rooms_push_subscription_guard();

ALTER TABLE rooms_notifications
  DROP CONSTRAINT IF EXISTS rooms_notifications_kind_allowed,
  DROP CONSTRAINT IF EXISTS rooms_notifications_kind_check;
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
      'waitlist_passed', 'waitlist_expired'
    )
  );

ALTER TABLE rooms_notifications
  ADD CONSTRAINT rooms_notifications_waitlist_entry_fk
    FOREIGN KEY (waitlist_entry_id)
    REFERENCES rooms_waitlist_entries(id) ON DELETE CASCADE,
  ADD CONSTRAINT rooms_notifications_waitlist_offer_fk
    FOREIGN KEY (waitlist_offer_id)
    REFERENCES rooms_waitlist_offers(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_rooms_notifications_waitlist_entry
  ON rooms_notifications(waitlist_entry_id, created_at DESC)
  WHERE waitlist_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_notifications_waitlist_offer
  ON rooms_notifications(waitlist_offer_id, created_at DESC)
  WHERE waitlist_offer_id IS NOT NULL;

CREATE OR REPLACE FUNCTION rooms_reject_waitlist_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms waitlist evidence cannot be truncated';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'rooms_waitlist_entries', 'rooms_waitlist_offers',
    'rooms_waitlist_advancement_jobs', 'rooms_push_subscriptions'
  ]
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%s_no_truncate ON public.%I',
      table_name, table_name
    );
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON public.%I '
      || 'FOR EACH STATEMENT EXECUTE FUNCTION rooms_reject_waitlist_truncate()',
      table_name, table_name
    );
  END LOOP;
END;
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN (
         'rooms_waitlist_entries', 'rooms_waitlist_offers',
         'rooms_waitlist_advancement_jobs', 'rooms_push_subscriptions'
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

REVOKE ALL ON FUNCTION public.rooms_waitlist_entry_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_waitlist_offer_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_waitlist_advancement_job_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_push_subscription_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reject_waitlist_truncate() FROM PUBLIC;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1042, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
