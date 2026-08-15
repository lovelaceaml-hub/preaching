-- LV Zion Study Rooms migration 041
-- Section 5: day-of reservation tools. Adds the optional "I'm here" check-in,
-- the permanent record of every conflict-safe extension, opt-in reminder
-- preferences, privacy-safe calendar-export evidence, owner-offered reservation
-- transfers that only an accepting Rooms-approved member can complete, and
-- text-only resource issue reports with coordinator acknowledgement.
--
-- Everything here is additive. Migrations 026, 039, and 040 are never edited.
--
-- Two boundaries this migration deliberately encodes:
--   * Nothing in here can change availability. Issue reports carry no window, no
--     unit hold, and no allocation; a missing check-in is a fact, never a state
--     change. Only `rooms_reservations` and `rooms_reservation_allocations` —
--     both untouched by this file — decide whether a unit is free.
--   * No free text written here ever reaches another member. Report text and
--     coordinator acknowledgement notes stay on their own rows, read by the
--     server and by a Room Coordinator working the queue, and never enter an
--     audit payload, a notification body, a push payload, a URL, or a calendar
--     export.

BEGIN;

-- The optional check-in. One per reservation, written once, never rewritten.
-- Its absence carries no penalty: no no-show history exists, nothing is
-- cancelled, and only a coordinator may read "not checked in" at all.
CREATE TABLE IF NOT EXISTS rooms_reservation_check_ins (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL UNIQUE
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  member_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  booking_date DATE NOT NULL,
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rooms_check_ins_member
  ON rooms_reservation_check_ins(member_user_id, checked_in_at DESC);
-- The coordinator's "not checked in" read walks one date at a time.
CREATE INDEX IF NOT EXISTS idx_rooms_check_ins_date
  ON rooms_reservation_check_ins(booking_date, checked_in_at);

-- Every extension that was granted, with the window it added and the version it
-- was applied to. Append-only: this is the evidence that an in-progress
-- reservation grew only at its end and only while the same unit stayed open.
CREATE TABLE IF NOT EXISTS rooms_reservation_extensions (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  extended_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  resource_unit_id TEXT NOT NULL REFERENCES rooms_resource_units(id),
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  booking_date DATE NOT NULL,
  previous_ends_at TIMESTAMPTZ NOT NULL,
  new_ends_at TIMESTAMPTZ NOT NULL,
  -- One-tap extension means 30-minute increments and nothing else.
  added_minutes SMALLINT NOT NULL
    CHECK (added_minutes > 0 AND added_minutes % 30 = 0),
  version_before INTEGER NOT NULL CHECK (version_before > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (new_ends_at > previous_ends_at)
);

CREATE INDEX IF NOT EXISTS idx_rooms_extensions_reservation
  ON rooms_reservation_extensions(reservation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_rooms_extensions_actor
  ON rooms_reservation_extensions(extended_by_user_id, created_at DESC);

-- Opt-in reminders. The preference is the only thing stored; delivery is the
-- Section 4 notification seam and, from Section 6, real Web Push. A reminder
-- never alters the reservation it belongs to.
CREATE TABLE IF NOT EXISTS rooms_reservation_reminders (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  -- The locked default is 30 minutes before the reservation.
  lead_minutes SMALLINT NOT NULL DEFAULT 30
    CHECK (lead_minutes IN (10, 15, 30, 60, 120)),
  remind_at TIMESTAMPTZ NOT NULL,
  notified_at TIMESTAMPTZ,
  notification_id TEXT REFERENCES rooms_notifications(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (reservation_id, user_id)
);

-- The due sweep reads exactly this shape: still opted in, not yet sent, due now.
CREATE INDEX IF NOT EXISTS idx_rooms_reminders_due
  ON rooms_reservation_reminders(remind_at)
  WHERE enabled AND notified_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_rooms_reminders_user
  ON rooms_reservation_reminders(user_id, remind_at);

-- Privacy-safe calendar exports. The row records only WHO exported WHICH
-- reservation and whether they chose to include their own purpose. The exported
-- file itself carries time and resource, plus that purpose label only on this
-- explicit choice; no other member, no coordinator reason, and no free text
-- ever enters it.
CREATE TABLE IF NOT EXISTS rooms_calendar_exports (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  include_purpose BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rooms_calendar_exports_reservation
  ON rooms_calendar_exports(reservation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_calendar_exports_user
  ON rooms_calendar_exports(user_id, created_at DESC);

-- An owner-offered transfer. Offering changes nothing: the reservation stays
-- confirmed, in the owner's name, holding the same unit, until another
-- Rooms-approved member accepts. The owner may revoke it until then.
--
-- `offered_to_user_id` is optional. A directed offer may be accepted only by
-- that member; an open offer may be accepted by any Rooms-approved member other
-- than the owner. Approval is re-derived from the database at acceptance —
-- never from the accepting member's session.
CREATE TABLE IF NOT EXISTS rooms_reservation_transfers (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL
    REFERENCES rooms_reservations(id) ON DELETE CASCADE,
  offered_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  offered_to_user_id TEXT REFERENCES partner_profiles(id),
  reservation_version_at_offer INTEGER NOT NULL
    CHECK (reservation_version_at_offer > 0),
  booking_date DATE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'accepted', 'revoked', 'superseded')),
  accepted_by_user_id TEXT REFERENCES partner_profiles(id),
  responded_at TIMESTAMPTZ,
  responded_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ends_at > starts_at),
  CHECK (booking_date = (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE),
  CHECK (offered_to_user_id IS NULL OR offered_to_user_id <> offered_by_user_id),
  CHECK (state = 'pending' OR (responded_at IS NOT NULL AND responded_by_user_id IS NOT NULL)),
  CHECK (
    (state = 'accepted' AND accepted_by_user_id IS NOT NULL
      AND accepted_by_user_id <> offered_by_user_id)
    OR (state <> 'accepted' AND accepted_by_user_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_rooms_transfer_pending_offer
  ON rooms_reservation_transfers(reservation_id)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_rooms_transfers_offerer
  ON rooms_reservation_transfers(offered_by_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_transfers_recipient
  ON rooms_reservation_transfers(offered_to_user_id, state, created_at DESC)
  WHERE offered_to_user_id IS NOT NULL;
-- The "offers I could accept" read walks every live offer for an eligible date.
CREATE INDEX IF NOT EXISTS idx_rooms_transfers_open
  ON rooms_reservation_transfers(booking_date, created_at)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_rooms_transfers_accepter
  ON rooms_reservation_transfers(accepted_by_user_id, created_at DESC)
  WHERE accepted_by_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION rooms_transfer_offer_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms transfer offers are permanent';
  END IF;
  IF OLD.state <> 'pending' THEN
    RAISE EXCEPTION 'Study Rooms transfer offer is already resolved';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.reservation_id IS DISTINCT FROM OLD.reservation_id
     OR NEW.offered_by_user_id IS DISTINCT FROM OLD.offered_by_user_id
     OR NEW.offered_to_user_id IS DISTINCT FROM OLD.offered_to_user_id
     OR NEW.reservation_version_at_offer IS DISTINCT FROM OLD.reservation_version_at_offer
     OR NEW.booking_date IS DISTINCT FROM OLD.booking_date
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms transfer offer terms are immutable';
  END IF;
  IF NEW.state NOT IN ('accepted', 'revoked', 'superseded') THEN
    RAISE EXCEPTION 'Study Rooms transfer offer state transition is not allowed';
  END IF;
  -- A directed offer may only ever be accepted by the member it names. The
  -- table CHECK already refuses an acceptance by the offering owner; this is
  -- the other half, and it lives in the trigger because it compares the two
  -- columns only on the accepting transition.
  IF NEW.state = 'accepted'
     AND OLD.offered_to_user_id IS NOT NULL
     AND NEW.accepted_by_user_id IS DISTINCT FROM OLD.offered_to_user_id THEN
    RAISE EXCEPTION 'Study Rooms transfer offer was directed at another member';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_transfer_offer_guard
  ON rooms_reservation_transfers;
CREATE TRIGGER trg_rooms_transfer_offer_guard
BEFORE UPDATE OR DELETE ON rooms_reservation_transfers
FOR EACH ROW EXECUTE FUNCTION rooms_transfer_offer_guard();

-- Text-only resource problems. This table has no window, no hold, and no
-- allocation on purpose: a report tells a coordinator something is wrong, and
-- nothing else. Closing a broken resource remains a separate, deliberate
-- coordinator hold in `rooms_schedule_blocks`.
CREATE TABLE IF NOT EXISTS rooms_resource_issue_reports (
  id TEXT PRIMARY KEY,
  resource_unit_id TEXT NOT NULL REFERENCES rooms_resource_units(id),
  resource_type TEXT NOT NULL
    CHECK (resource_type IN ('room', 'whiteboard', 'tv')),
  reported_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  reservation_id TEXT REFERENCES rooms_reservations(id) ON DELETE SET NULL,
  -- Server-only free text, screened for phone numbers, email addresses, and
  -- names before it is accepted.
  report_text TEXT NOT NULL
    CHECK (char_length(trim(report_text)) BETWEEN 10 AND 500),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'acknowledged')),
  acknowledged_by_user_id TEXT REFERENCES partner_profiles(id),
  acknowledged_at TIMESTAMPTZ,
  acknowledgement_note TEXT
    CHECK (acknowledgement_note IS NULL
           OR char_length(trim(acknowledgement_note)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (status = 'open' AND acknowledged_at IS NULL AND acknowledged_by_user_id IS NULL)
    OR (status = 'acknowledged'
        AND acknowledged_at IS NOT NULL AND acknowledged_by_user_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_rooms_issue_reports_queue
  ON rooms_resource_issue_reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_rooms_issue_reports_unit
  ON rooms_resource_issue_reports(resource_unit_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_issue_reports_reporter
  ON rooms_resource_issue_reports(reported_by_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_issue_reports_ack
  ON rooms_resource_issue_reports(acknowledged_by_user_id, acknowledged_at DESC)
  WHERE acknowledged_by_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION rooms_issue_report_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms issue reports are permanent';
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'Study Rooms issue report is already acknowledged';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.resource_unit_id IS DISTINCT FROM OLD.resource_unit_id
     OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.reported_by_user_id IS DISTINCT FROM OLD.reported_by_user_id
     OR NEW.reservation_id IS DISTINCT FROM OLD.reservation_id
     OR NEW.report_text IS DISTINCT FROM OLD.report_text
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms issue report evidence is immutable';
  END IF;
  IF NEW.status <> 'acknowledged' THEN
    RAISE EXCEPTION 'Study Rooms issue report status transition is not allowed';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_issue_report_guard
  ON rooms_resource_issue_reports;
CREATE TRIGGER trg_rooms_issue_report_guard
BEFORE UPDATE OR DELETE ON rooms_resource_issue_reports
FOR EACH ROW EXECUTE FUNCTION rooms_issue_report_guard();

-- A reminder preference is the one row here a member is allowed to change, and
-- only its own opt-in fields move. Which reservation and which member it belongs
-- to are fixed, and it can never be deleted out from under the audit trail.
CREATE OR REPLACE FUNCTION rooms_reminder_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Study Rooms reminder preferences are permanent';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.reservation_id IS DISTINCT FROM OLD.reservation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Study Rooms reminder ownership is immutable';
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_reminder_guard ON rooms_reservation_reminders;
CREATE TRIGGER trg_rooms_reminder_guard
BEFORE UPDATE OR DELETE ON rooms_reservation_reminders
FOR EACH ROW EXECUTE FUNCTION rooms_reminder_guard();

-- Check-ins, extensions, and calendar exports are written once and never
-- touched again.
CREATE OR REPLACE FUNCTION rooms_reject_day_of_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms day-of history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_rooms_check_ins_append_only
  ON rooms_reservation_check_ins;
CREATE TRIGGER trg_rooms_check_ins_append_only
BEFORE UPDATE OR DELETE ON rooms_reservation_check_ins
FOR EACH ROW EXECUTE FUNCTION rooms_reject_day_of_history_mutation();

DROP TRIGGER IF EXISTS trg_rooms_extensions_append_only
  ON rooms_reservation_extensions;
CREATE TRIGGER trg_rooms_extensions_append_only
BEFORE UPDATE OR DELETE ON rooms_reservation_extensions
FOR EACH ROW EXECUTE FUNCTION rooms_reject_day_of_history_mutation();

DROP TRIGGER IF EXISTS trg_rooms_calendar_exports_append_only
  ON rooms_calendar_exports;
CREATE TRIGGER trg_rooms_calendar_exports_append_only
BEFORE UPDATE OR DELETE ON rooms_calendar_exports
FOR EACH ROW EXECUTE FUNCTION rooms_reject_day_of_history_mutation();

-- Row-level guards never see a TRUNCATE, which would erase day-of evidence in
-- one statement. Close that door on every table this migration adds.
CREATE OR REPLACE FUNCTION rooms_reject_day_of_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Study Rooms day-of evidence cannot be truncated';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'rooms_reservation_check_ins',
    'rooms_reservation_extensions',
    'rooms_reservation_reminders',
    'rooms_calendar_exports',
    'rooms_reservation_transfers',
    'rooms_resource_issue_reports'
  ]
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%s_no_truncate ON public.%I',
      table_name, table_name
    );
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON public.%I '
      || 'FOR EACH STATEMENT EXECUTE FUNCTION rooms_reject_day_of_truncate()',
      table_name, table_name
    );
  END LOOP;
END;
$$;

-- Section 5 adds its own notification kinds to the Section 4 record. The list is
-- replaced rather than widened in place so the constraint stays one readable
-- whitelist; the earlier kinds are all still here.
ALTER TABLE rooms_notifications
  DROP CONSTRAINT IF EXISTS rooms_notifications_kind_check;
ALTER TABLE rooms_notifications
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
      'issue_acknowledged'
    )
  );

REVOKE ALL ON FUNCTION public.rooms_transfer_offer_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_issue_report_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reminder_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reject_day_of_history_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rooms_reject_day_of_truncate() FROM PUBLIC;

-- Migration 026's loop ran before these tables existed, so repeat the explicit
-- server-only boundary for every table added here.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN (
         'rooms_reservation_check_ins',
         'rooms_reservation_extensions',
         'rooms_reservation_reminders',
         'rooms_calendar_exports',
         'rooms_reservation_transfers',
         'rooms_resource_issue_reports'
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
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.rooms_transfer_offer_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_issue_report_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_reminder_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_reject_day_of_history_mutation() FROM anon;
    REVOKE ALL ON FUNCTION public.rooms_reject_day_of_truncate() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.rooms_transfer_offer_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_issue_report_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_reminder_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_reject_day_of_history_mutation() FROM authenticated;
    REVOKE ALL ON FUNCTION public.rooms_reject_day_of_truncate() FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1041, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
