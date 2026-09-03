-- LV Zion migration 049: the Worship schedule authority and its transition ledger.
--
-- Section 8B completes Vercel-side Worship authoring. Migration 048 built the
-- one-way Firebase to Vercel receiver and left Firebase as the authority.
-- This migration adds the record that says which side is authoritative, the
-- append-only evidence of every move between them, and a per-version snapshot
-- of every authored service so history and rollback are auditable.
--
-- The plan named this file 048_worship_authority.sql before Section 7 took the
-- 048 ordinal for the sync receiver, so it lands as 049 with schema version
-- 1049.
--
--   worship_authority_state        one row: who is authoritative right now
--   worship_authority_transitions  append-only ledger of every move and refusal
--   worship_service_revisions      append-only snapshot of an authored service
--
-- Why one fixed scope rather than a per-department or per-source key.
--
-- Authority is a property of the whole Worship schedule, not of a department:
-- the Google Sheet, the Firebase bridge, and the Vercel authoring surface all
-- write the same services. A per-department key would let half the schedule
-- move while the other half stayed behind, which is precisely the split-brain
-- the transition exists to prevent. The scope column is therefore pinned by a
-- CHECK to a single value, so a second authority row is unrepresentable.
--
-- Why refusals are written to the ledger, not only successes.
--
-- A transition that was attempted and refused is evidence about the state of
-- the cutover: it says somebody tried to move with stale parity, or after a
-- Vercel write had already landed. The service layer therefore evaluates a
-- refusal without throwing, appends its ledger row inside the same
-- transaction, and converts the result to a 409 above the transaction
-- boundary, the same shape the receiver in 048 uses for its own conflicts.
--
-- Why the authored-field inventory added exactly one column.
--
-- Media, Parking Lot, and Offering are departments with duty roles, not
-- columns on a service: Media already exists as a department (Media Booth #1
-- and #2) and docs/PLAN-WORSHIP-PARKING-OFFERING.md defines Parking Lot and
-- Offering the same way, as database rows in worship_departments and
-- worship_duty_roles. An extra service is worship_services.service_slot
-- 'special', which uniq_worship_standard_service_slot deliberately excludes
-- from its one-per-date rule so a date may carry several. The service label is
-- service_slot and the worship label is worship_services.name, which is what
-- the Sheet reader in entry-repair.ts already fills from the human grid's
-- "Worship" column. Only the choir song line had no representation anywhere in
-- worship_services, so only choir_song is added here.
--
-- Nothing here stores a secret, a token, a signature, or a raw body. The
-- transition ledger holds identifiers, hashes, counts, a bounded reason, and
-- timing. Member labels never appear in it.

BEGIN;

-- ---------------------------------------------------------------------------
-- The one authored field that had no representation
-- ---------------------------------------------------------------------------

ALTER TABLE worship_services
  ADD COLUMN IF NOT EXISTS choir_song TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'worship_services_choir_song_bounded'
  ) THEN
    ALTER TABLE worship_services
      ADD CONSTRAINT worship_services_choir_song_bounded
      CHECK (
        choir_song IS NULL
        OR char_length(trim(choir_song)) BETWEEN 1 AND 128
      );
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Who is authoritative right now
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_authority_state (
  -- Pinned to one value so a second authority row cannot exist.
  scope TEXT PRIMARY KEY DEFAULT 'lv_zion_worship'
    CHECK (scope = 'lv_zion_worship'),
  authoritative_source TEXT NOT NULL DEFAULT 'firebase'
    CHECK (authoritative_source IN ('firebase', 'vercel')),
  -- Monotonic. Every accepted move increments it, and a caller must present
  -- the value it read, so two administrators cannot transition concurrently.
  authority_revision INTEGER NOT NULL DEFAULT 0
    CHECK (authority_revision >= 0),
  transitioned_at_ms BIGINT
    CHECK (transitioned_at_ms IS NULL OR transitioned_at_ms >= 0),
  -- The parity evidence the accepted transition was granted on, kept so the
  -- status surface can show what the cutover was actually proved against.
  evidence_sequence BIGINT
    CHECK (evidence_sequence IS NULL OR evidence_sequence BETWEEN -1 AND 9007199254740991),
  evidence_full_sha256 TEXT
    CHECK (evidence_full_sha256 IS NULL OR evidence_full_sha256 ~ '^[a-f0-9]{64}$'),
  -- The rollback fuse, counted PER AUTHORITY EPOCH rather than for the life of
  -- the row. An epoch begins at each accepted move, so this counts only the
  -- Vercel-authored writes made since the current authority took effect and an
  -- automatic rollback is permitted while it is 0. Counting for the lifetime
  -- would let one routine pre-cutover edit, made weeks earlier against a
  -- service the bridge never owned, freeze a rollback that has nothing to
  -- reconcile. The plan scopes the freeze to a SUBSEQUENT Vercel-authored
  -- write, and each accepted transition's ledger row keeps the previous
  -- epoch's count, so the history is preserved rather than discarded.
  vercel_write_count INTEGER NOT NULL DEFAULT 0
    CHECK (vercel_write_count >= 0),
  first_vercel_write_at_ms BIGINT
    CHECK (first_vercel_write_at_ms IS NULL OR first_vercel_write_at_ms >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- The counter and its first-write stamp move together or not at all.
  CHECK ((vercel_write_count = 0) = (first_vercel_write_at_ms IS NULL))
);

-- Firebase is authoritative until a reviewed cutover says otherwise.
INSERT INTO worship_authority_state (scope, authoritative_source)
VALUES ('lv_zion_worship', 'firebase')
ON CONFLICT (scope) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Append-only ledger of every transition, rollback, and refusal
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_authority_transitions (
  id TEXT PRIMARY KEY CHECK (id ~ '^wat_[0-9a-f]{32}$'),
  scope TEXT NOT NULL DEFAULT 'lv_zion_worship'
    CHECK (scope = 'lv_zion_worship'),
  action TEXT NOT NULL
    CHECK (action IN ('transition_to_vercel', 'rollback_to_firebase')),
  from_source TEXT NOT NULL CHECK (from_source IN ('firebase', 'vercel')),
  to_source TEXT NOT NULL CHECK (to_source IN ('firebase', 'vercel')),
  from_authority_revision INTEGER NOT NULL CHECK (from_authority_revision >= 0),
  to_authority_revision INTEGER NOT NULL CHECK (to_authority_revision >= 0),
  succeeded BOOLEAN NOT NULL,
  -- 'transitioned', 'rolled_back', or the exact refusal code the caller saw.
  outcome TEXT NOT NULL CHECK (outcome ~ '^[a-z][a-z0-9_]{2,63}$'),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 1 AND 500),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  -- The parity evidence read from worship_firebase_sync_state at decision
  -- time. Hashes, sequence numbers, counts, and timing only.
  evidence_sequence BIGINT
    CHECK (evidence_sequence IS NULL OR evidence_sequence BETWEEN -1 AND 9007199254740991),
  evidence_full_sha256 TEXT
    CHECK (evidence_full_sha256 IS NULL OR evidence_full_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_adopted_at_ms BIGINT
    CHECK (evidence_adopted_at_ms IS NULL OR evidence_adopted_at_ms >= 0),
  evidence_service_count INTEGER
    CHECK (evidence_service_count IS NULL OR evidence_service_count >= 0),
  staged_part_count INTEGER
    CHECK (staged_part_count IS NULL OR staged_part_count >= 0),
  unresolved_count INTEGER
    CHECK (unresolved_count IS NULL OR unresolved_count >= 0),
  -- The OUTGOING epoch's fuse reading at decision time: how many
  -- Vercel-authored writes had landed under the authority this row is leaving.
  -- A refused rollback records why it was refused, and an accepted move
  -- records the count that the reset on worship_authority_state then clears,
  -- which is what keeps the reset from losing history.
  vercel_write_count INTEGER NOT NULL DEFAULT 0 CHECK (vercel_write_count >= 0),
  decided_at_ms BIGINT NOT NULL CHECK (decided_at_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- A refusal changes nothing, so it names the same source and revision on
  -- both sides; an accepted move must actually move and must step the
  -- revision by exactly one.
  CHECK (
    (succeeded
      AND from_source <> to_source
      AND to_authority_revision = from_authority_revision + 1)
    OR (NOT succeeded
      AND from_source = to_source
      AND to_authority_revision = from_authority_revision)
  ),
  CHECK (
    (action = 'transition_to_vercel' AND to_source = 'vercel')
    OR (action = 'rollback_to_firebase' AND to_source = 'firebase')
    OR NOT succeeded
  )
);

CREATE INDEX IF NOT EXISTS idx_worship_authority_transition_recent
  ON worship_authority_transitions(scope, decided_at_ms DESC, id);
CREATE INDEX IF NOT EXISTS idx_worship_authority_transition_actor
  ON worship_authority_transitions(actor_user_id, decided_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_worship_authority_transition_accepted
  ON worship_authority_transitions(scope, decided_at_ms DESC)
  WHERE succeeded;

-- ---------------------------------------------------------------------------
-- Append-only snapshot of an authored service at each version
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_service_revisions (
  id TEXT PRIMARY KEY CHECK (id ~ '^wsr_[0-9a-f]{32}$'),
  service_id TEXT NOT NULL REFERENCES worship_services(id),
  version INTEGER NOT NULL CHECK (version > 0),
  action TEXT NOT NULL
    CHECK (action IN ('create', 'edit', 'publish', 'cancel', 'rollback')),
  -- The authored fields of the worship_services row as they stand after this
  -- version. A rollback writes a new version carrying an earlier snapshot, so
  -- no row here is ever rewritten and no service row is ever deleted.
  fields JSONB NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  reason TEXT CHECK (reason IS NULL OR char_length(trim(reason)) BETWEEN 1 AND 500),
  rolled_back_from_version INTEGER
    CHECK (rolled_back_from_version IS NULL OR rolled_back_from_version > 0),
  created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (service_id, version),
  CHECK (
    (action = 'rollback') = (rolled_back_from_version IS NOT NULL)
  ),
  CHECK (rolled_back_from_version IS NULL OR rolled_back_from_version < version)
);

CREATE INDEX IF NOT EXISTS idx_worship_service_revision_history
  ON worship_service_revisions(service_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_worship_service_revision_actor
  ON worship_service_revisions(actor_user_id, created_at_ms DESC);

-- ---------------------------------------------------------------------------
-- Database-owned guards
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS partner_internal;

-- The transition ledger is evidence of a cutover decision. It is written once
-- and never edited or removed, so a refused attempt cannot be tidied away.
CREATE OR REPLACE FUNCTION public.worship_authority_transition_append_only_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Worship authority transitions are append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_authority_transition_guard
  ON worship_authority_transitions;
CREATE TRIGGER trg_worship_authority_transition_guard
BEFORE UPDATE OR DELETE ON worship_authority_transitions
FOR EACH ROW EXECUTE FUNCTION public.worship_authority_transition_append_only_guard();

-- A service revision is the history a rollback reads. Editing one would let
-- the record of what a service used to say be rewritten after the fact, and
-- deleting one would break the version chain the rollback walks.
CREATE OR REPLACE FUNCTION public.worship_service_revision_append_only_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Worship service revisions are append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_service_revision_guard
  ON worship_service_revisions;
CREATE TRIGGER trg_worship_service_revision_guard
BEFORE UPDATE OR DELETE ON worship_service_revisions
FOR EACH ROW EXECUTE FUNCTION public.worship_service_revision_append_only_guard();

-- The authority row itself is updated in place, by design: it is current
-- state, and its history lives in the ledger beside it. What it must never do
-- is multiply, lose its fuse, or step its revision by anything but one.
CREATE OR REPLACE FUNCTION public.worship_authority_state_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'The Worship authority row is never deleted';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.scope IS DISTINCT FROM OLD.scope THEN
      RAISE EXCEPTION 'The Worship authority scope is immutable';
    END IF;
    IF NEW.authority_revision < OLD.authority_revision THEN
      RAISE EXCEPTION 'The Worship authority revision never moves backward';
    END IF;
    IF NEW.authoritative_source IS DISTINCT FROM OLD.authoritative_source
       AND NEW.authority_revision <> OLD.authority_revision + 1 THEN
      RAISE EXCEPTION 'A Worship authority move steps the revision by exactly one';
    END IF;
    IF NEW.authoritative_source IS DISTINCT FROM OLD.authoritative_source THEN
      -- An accepted move starts a new authority epoch, and the write counter
      -- measures that epoch only. This is the ONE place it may go back to
      -- zero, and here it must: a move that carried a stale count forward
      -- would keep freezing rollbacks over writes the previous authority
      -- already accounted for. The outgoing count is preserved on the
      -- transition's own ledger row, so nothing is lost by resetting it.
      IF NEW.vercel_write_count <> 0 OR NEW.first_vercel_write_at_ms IS NOT NULL THEN
        RAISE EXCEPTION 'A Worship authority move resets the write counter to zero';
      END IF;
    ELSE
      IF NEW.vercel_write_count < OLD.vercel_write_count THEN
        RAISE EXCEPTION 'The Worship Vercel write counter never decreases within an authority epoch';
      END IF;
      IF OLD.first_vercel_write_at_ms IS NOT NULL
         AND NEW.first_vercel_write_at_ms IS DISTINCT FROM OLD.first_vercel_write_at_ms THEN
        RAISE EXCEPTION 'The first Worship Vercel write stamp is written once per authority epoch';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_authority_state_guard
  ON worship_authority_state;
CREATE TRIGGER trg_worship_authority_state_guard
BEFORE INSERT OR UPDATE OR DELETE ON worship_authority_state
FOR EACH ROW EXECUTE FUNCTION public.worship_authority_state_guard();

-- ---------------------------------------------------------------------------
-- Account-transfer freeze coverage (migration 045's sweep ran once, at apply
-- time, so every table created after it attaches the guard itself)
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_authority_state;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_authority_state
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_authority_transitions;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_authority_transitions
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_service_revisions;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_service_revisions
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

-- ---------------------------------------------------------------------------
-- Server-only access boundary
-- ---------------------------------------------------------------------------

ALTER TABLE worship_authority_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_authority_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_service_revisions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE worship_authority_state,
  worship_authority_transitions, worship_service_revisions
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_authority_transition_append_only_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_service_revision_append_only_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_authority_state_guard() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE worship_authority_state,
      worship_authority_transitions, worship_service_revisions
      FROM anon;
    REVOKE ALL ON FUNCTION public.worship_authority_transition_append_only_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_service_revision_append_only_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_authority_state_guard() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE worship_authority_state,
      worship_authority_transitions, worship_service_revisions
      FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_authority_transition_append_only_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_service_revision_append_only_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_authority_state_guard() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE worship_authority_state,
      worship_authority_transitions, worship_service_revisions
      FROM service_role;
    REVOKE ALL ON FUNCTION public.worship_authority_transition_append_only_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.worship_service_revision_append_only_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.worship_authority_state_guard() FROM service_role;
    -- Nothing is re-granted, for the reason migrations 047 and 048 recorded:
    -- the guard functions run only from their own triggers, PostgreSQL checks
    -- EXECUTE when a trigger is created rather than when it fires, and the
    -- application reaches these tables as the owning database role over the
    -- transaction pooler, never as service_role.
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1049, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
