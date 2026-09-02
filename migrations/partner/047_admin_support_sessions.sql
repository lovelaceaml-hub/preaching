-- LV Zion migration 047: administrator support-session security foundation.
--
-- Support mode lets a current app-admin actor read a small, fixed set of an
-- ordinary member's own pages for at most fifteen minutes. This schema stores
-- the credential as a hash only, records both identities exactly once in a
-- permanent append-only record, and refuses an Administrator subject at the
-- database boundary rather than only in application code.
--
-- Why the subject identity does NOT live on the mutable session row.
--
-- Migration 045 attaches partner_internal.account_transfer_source_write_guard
-- to every current public table. That guard refuses ANY insert, update, or
-- delete whose row names a profile whose transfer_in_progress flag is true, and
-- the flag stays true on a transferred-away source. If the subject id sat on
-- partner_support_sessions, terminating a live support session for a subject
-- that entered a transfer would be refused forever, and the actor's single
-- active-session slot could never be released. So the mutable row carries only
-- the actor and the credential, and the subject identity lives once, immutably,
-- on partner_support_session_activity, which is inserted at start (when the
-- subject is provably not frozen) and never updated. partner_support_session_audit
-- joins the two so every audit event still resolves to both identities.
--
-- Nothing here stores a token value, a password, a contact value, a recovery
-- secret, or any member free text other than the administrator's own bounded
-- reason.

BEGIN;

-- ---------------------------------------------------------------------------
-- Credential and lifecycle row (mutable; actor-only identity)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS partner_support_sessions (
  id TEXT PRIMARY KEY CHECK (id ~ '^sup_[0-9a-f]{32}$'),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  actor_session_id TEXT NOT NULL REFERENCES partner_sessions(id),
  token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  scope_key TEXT NOT NULL CHECK (scope_key ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$'),
  request_fingerprint_hash BYTEA NOT NULL
    CHECK (octet_length(request_fingerprint_hash) = 32),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  terminated_at TIMESTAMPTZ,
  termination_reason TEXT CHECK (
    termination_reason IS NULL
    OR termination_reason IN (
      'explicit_exit', 'absolute_expiry', 'actor_logout',
      'actor_authority_lost', 'actor_account_lost', 'actor_session_lost',
      'target_suspended', 'target_deactivated', 'target_state_lost',
      'target_transfer_freeze', 'support_mode_disabled', 'superseded'
    )
  ),
  -- The fifteen-minute absolute lifetime is a database invariant, not an
  -- application convention. There is no idle timeout and no extension.
  CHECK (expires_at = started_at + INTERVAL '15 minutes'),
  CHECK (
    (terminated_at IS NULL AND termination_reason IS NULL)
    OR (terminated_at IS NOT NULL AND termination_reason IS NOT NULL)
  ),
  CHECK (last_used_at IS NULL OR last_used_at >= started_at),
  CHECK (terminated_at IS NULL OR terminated_at >= started_at)
);

-- One active support session per administrator. The start path terminates any
-- expired row for the actor first, so an abandoned session never locks the slot.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_support_session_active
  ON partner_support_sessions(actor_user_id)
  WHERE terminated_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_partner_support_session_actor
  ON partner_support_sessions(actor_user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_support_session_actor_session
  ON partner_support_sessions(actor_session_id);

-- ---------------------------------------------------------------------------
-- Member-visible activity and the permanent subject-identity anchor
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS partner_support_session_activity (
  id TEXT PRIMARY KEY CHECK (id ~ '^sac_[0-9a-f]{32}$'),
  support_session_id TEXT NOT NULL UNIQUE REFERENCES partner_support_sessions(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  subject_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  reason_category TEXT NOT NULL CHECK (
    reason_category IN ('account_access', 'module_access', 'member_journey', 'other')
  ),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 2 AND 500),
  scope_key TEXT NOT NULL CHECK (scope_key ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$'),
  started_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (actor_user_id <> subject_user_id),
  CHECK (expires_at > started_at)
);

CREATE INDEX IF NOT EXISTS idx_partner_support_activity_subject
  ON partner_support_session_activity(subject_user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_support_activity_actor_subject
  ON partner_support_session_activity(actor_user_id, subject_user_id, started_at DESC);

-- ---------------------------------------------------------------------------
-- Start ledger: the rolling-window quota source and the failed-start audit
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS partner_support_session_start_attempts (
  id TEXT PRIMARY KEY CHECK (id ~ '^ssa_[0-9a-f]{32}$'),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  subject_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed')),
  failure_code TEXT CHECK (
    failure_code IS NULL OR failure_code ~ '^[a-z][a-z0-9_]{2,63}$'
  ),
  support_session_id TEXT UNIQUE REFERENCES partner_support_sessions(id),
  reason_category TEXT NOT NULL CHECK (
    reason_category IN ('account_access', 'module_access', 'member_journey', 'other')
  ),
  request_fingerprint_hash BYTEA NOT NULL
    CHECK (octet_length(request_fingerprint_hash) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (actor_user_id <> subject_user_id),
  -- A failed start is audited and rate limited, and never carries a session, so
  -- it can never be counted as one of the five successful starts in the window.
  CHECK (
    (outcome = 'succeeded' AND failure_code IS NULL AND support_session_id IS NOT NULL)
    OR (outcome = 'failed' AND failure_code IS NOT NULL AND support_session_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_support_start_attempt_pair
  ON partner_support_session_start_attempts(
    actor_user_id, subject_user_id, outcome, created_at DESC
  );

-- ---------------------------------------------------------------------------
-- Permanent append-only disclosure audit
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS partner_support_session_events (
  id TEXT PRIMARY KEY CHECK (id ~ '^sev_[0-9a-f]{32}$'),
  support_session_id TEXT NOT NULL REFERENCES partner_support_sessions(id),
  event_sequence INTEGER NOT NULL CHECK (event_sequence > 0),
  event_type TEXT NOT NULL CHECK (
    event_type IN ('started', 'used', 'terminated', 'expired')
  ),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  route TEXT NOT NULL CHECK (
    char_length(route) BETWEEN 1 AND 200 AND route LIKE '/api/%'
  ),
  method TEXT NOT NULL CHECK (method IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'terminated')),
  detail_code TEXT CHECK (
    detail_code IS NULL OR detail_code ~ '^[a-z][a-z0-9_]{2,63}$'
  ),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (support_session_id, event_sequence)
);

CREATE INDEX IF NOT EXISTS idx_partner_support_event_session
  ON partner_support_session_events(support_session_id, event_sequence);
CREATE INDEX IF NOT EXISTS idx_partner_support_event_actor
  ON partner_support_session_events(actor_user_id, occurred_at DESC);

-- Both identities on one audit row. The subject comes from the immutable
-- activity anchor, so a later account freeze can never rewrite or hide it.
CREATE OR REPLACE VIEW partner_support_session_audit AS
SELECT event.id,
       event.support_session_id,
       event.event_sequence,
       event.event_type,
       event.actor_user_id,
       activity.subject_user_id,
       activity.reason_category,
       event.route,
       event.method,
       event.outcome,
       event.detail_code,
       event.occurred_at
  FROM partner_support_session_events event
  JOIN partner_support_session_activity activity
    ON activity.support_session_id = event.support_session_id;

-- ---------------------------------------------------------------------------
-- Database-owned guards
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS partner_internal;

-- Administrator targets are refused by the database, not only by the route.
-- The subject must also be an operational, active, unfrozen, unlocked account.
CREATE OR REPLACE FUNCTION partner_internal.assert_support_subject_eligible(
  p_subject_user_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE subject RECORD;
BEGIN
  SELECT profile.active, profile.lifecycle_state, profile.deleted_at,
         profile.auth_locked_at, profile.transfer_in_progress
    INTO subject
    FROM public.partner_profiles profile
   WHERE profile.id = p_subject_user_id
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support mode subject is unavailable';
  END IF;
  IF subject.active <> 1
     OR subject.lifecycle_state <> 'operational'
     OR subject.deleted_at IS NOT NULL
     OR subject.auth_locked_at IS NOT NULL
     OR subject.transfer_in_progress THEN
    RAISE EXCEPTION 'Support mode subject is unavailable';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM public.partner_global_role_appointments appointment
     WHERE appointment.user_id = p_subject_user_id
       AND appointment.role = 'app_admin'
       AND appointment.started_at <= CURRENT_TIMESTAMP
       AND appointment.ended_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Support mode never targets an Administrator account';
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.support_session_activity_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Support session activity is append-only';
  END IF;
  PERFORM partner_internal.assert_support_subject_eligible(NEW.subject_user_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_support_session_activity_guard
  ON partner_support_session_activity;
CREATE TRIGGER trg_partner_support_session_activity_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_support_session_activity
FOR EACH ROW EXECUTE FUNCTION partner_internal.support_session_activity_guard();

CREATE OR REPLACE FUNCTION public.partner_support_session_append_only_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Support session records are append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_support_start_attempt_guard
  ON partner_support_session_start_attempts;
CREATE TRIGGER trg_partner_support_start_attempt_guard
BEFORE UPDATE OR DELETE ON partner_support_session_start_attempts
FOR EACH ROW EXECUTE FUNCTION public.partner_support_session_append_only_guard();

DROP TRIGGER IF EXISTS trg_partner_support_event_guard
  ON partner_support_session_events;
CREATE TRIGGER trg_partner_support_event_guard
BEFORE UPDATE OR DELETE ON partner_support_session_events
FOR EACH ROW EXECUTE FUNCTION public.partner_support_session_append_only_guard();

-- The session row is never deleted. Only the two lifecycle columns move, and
-- a termination is written once.
CREATE OR REPLACE FUNCTION public.partner_support_session_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Support session history is retained';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id
     OR NEW.actor_session_id IS DISTINCT FROM OLD.actor_session_id
     OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.scope_key IS DISTINCT FROM OLD.scope_key
     OR NEW.request_fingerprint_hash IS DISTINCT FROM OLD.request_fingerprint_hash
     OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'Support session identity and lifetime are immutable';
  END IF;
  IF OLD.terminated_at IS NOT NULL
     AND (NEW.terminated_at IS DISTINCT FROM OLD.terminated_at
       OR NEW.termination_reason IS DISTINCT FROM OLD.termination_reason) THEN
    RAISE EXCEPTION 'Support session termination is written once';
  END IF;
  IF OLD.last_used_at IS NOT NULL
     AND NEW.last_used_at IS NOT NULL
     AND NEW.last_used_at < OLD.last_used_at THEN
    RAISE EXCEPTION 'Support session use never moves backwards';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_support_session_guard ON partner_support_sessions;
CREATE TRIGGER trg_partner_support_session_guard
BEFORE UPDATE OR DELETE ON partner_support_sessions
FOR EACH ROW EXECUTE FUNCTION public.partner_support_session_guard();

-- ---------------------------------------------------------------------------
-- Account-transfer freeze coverage (migration 045's sweep ran once, at apply
-- time, so every table created after it attaches the guard itself)
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze ON partner_support_sessions;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON partner_support_sessions
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON partner_support_session_activity;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON partner_support_session_activity
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON partner_support_session_start_attempts;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON partner_support_session_start_attempts
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON partner_support_session_events;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON partner_support_session_events
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

-- ---------------------------------------------------------------------------
-- Server-only access boundary
-- ---------------------------------------------------------------------------

ALTER TABLE partner_support_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_support_session_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_support_session_start_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_support_session_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE partner_support_sessions,
  partner_support_session_activity, partner_support_session_start_attempts,
  partner_support_session_events FROM PUBLIC;
REVOKE ALL ON TABLE partner_support_session_audit FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.assert_support_subject_eligible(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.support_session_activity_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_support_session_append_only_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_support_session_guard() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_support_sessions,
      partner_support_session_activity, partner_support_session_start_attempts,
      partner_support_session_events FROM anon;
    REVOKE ALL ON TABLE partner_support_session_audit FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.assert_support_subject_eligible(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION partner_internal.support_session_activity_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_support_session_append_only_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_support_session_guard() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_support_sessions,
      partner_support_session_activity, partner_support_session_start_attempts,
      partner_support_session_events FROM authenticated;
    REVOKE ALL ON TABLE partner_support_session_audit FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.assert_support_subject_eligible(TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION partner_internal.support_session_activity_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_support_session_append_only_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_support_session_guard() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE partner_support_sessions,
      partner_support_session_activity, partner_support_session_start_attempts,
      partner_support_session_events FROM service_role;
    REVOKE ALL ON TABLE partner_support_session_audit FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.assert_support_subject_eligible(TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.support_session_activity_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.partner_support_session_append_only_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.partner_support_session_guard() FROM service_role;
    -- Nothing is re-granted. Migrations 044 and 045 hand service_role EXECUTE
    -- only on the SECURITY DEFINER entry points the application calls by name
    -- (transition_profile, advance_authority, freeze_transfer_source). Support
    -- mode has no such entry point: all four functions above run only from
    -- their own triggers, and PostgreSQL checks EXECUTE on a trigger function
    -- when the trigger is created, never when it fires. The application reaches
    -- these tables as the owning database role over the transaction pooler
    -- (see assertServerlessDatabaseUrl in src/lib/db/connection.ts), never as
    -- service_role, so service_role needs no privilege here at all.
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1047, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
