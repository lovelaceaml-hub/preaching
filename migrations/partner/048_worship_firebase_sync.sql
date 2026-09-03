-- LV Zion migration 048: the one-way Firebase to Vercel Worship sync receiver.
--
-- Section 7 owns the receiving half of the frozen wire contract at
-- docs/WORSHIP-FIREBASE-SYNC-CONTRACT.md. Firebase is the schedule authority
-- during transition; Vercel accepts a signed, bounded, ordered projection and
-- never writes back. Six tables carry the whole boundary:
--
--   worship_firebase_sync_runs             append-only privacy-safe run ledger
--   worship_firebase_sync_snapshot_parts   multipart staging with a numeric TTL
--   worship_firebase_sync_services         the source-owned service projection
--   worship_firebase_sync_assignments      the source-owned assignment rows
--   worship_firebase_sync_member_mappings  explicit, same-department roster map
--   worship_firebase_sync_unresolved_names the Administrator reconciliation queue
--   worship_firebase_sync_state            the last-adopted sequence tracker
--
-- Why the projection carries NO partner_profiles reference.
--
-- The wire contract sends assignment member LABELS, not Vercel account ids, and
-- the authority matrix forbids the bridge from creating or merging a Vercel
-- account. So the projection is keyed by the source's own opaque service id and
-- stores each assignment name as bounded text. That is deliberate on two
-- counts. It keeps a foreign schedule feed from ever becoming an account
-- identity carrier, so migration 045's account-transfer machinery has nothing
-- here to move, merge, or freeze. And it keeps the freeze guard from
-- deadlocking the feed: a profile that entered a transfer would otherwise
-- refuse every later projection replace that happened to name it.
--
-- Why the mapping table carries no actor id either.
--
-- Migration 047 recorded the same hazard for support sessions. The mapping row
-- is revocable, so an actor id on it would let one transferred-away
-- administrator freeze a mapping permanently. The actor, the reason, and the
-- before/after state of every mapping change are written to the existing
-- worship_audit_events table instead, which already carries that policy. The
-- mapping row itself holds only the department, the roster entry, and the
-- source label it resolves.
--
-- Nothing here stores a signature, a secret, a raw body, a Firebase token, a
-- push token, or a passcode hash. The run ledger holds identifiers, counts,
-- hashes, a key id, a status, and timing only, exactly as the contract's
-- privacy section requires. Member labels appear only where the projection and
-- the reconciliation queue genuinely need them, never in the ledger.

BEGIN;

-- ---------------------------------------------------------------------------
-- Privacy-safe append-only run ledger
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_firebase_sync_runs (
  id TEXT PRIMARY KEY CHECK (id ~ '^wfr_[0-9a-f]{32}$'),
  -- The log-safe source id grammar from the contract, repeated as a database
  -- invariant so a malformed identifier can never reach a log through a row.
  source TEXT NOT NULL CHECK (source ~ '^[A-Za-z0-9._:-]{1,128}$'),
  source_sequence BIGINT NOT NULL
    CHECK (source_sequence BETWEEN 0 AND 9007199254740991),
  mode TEXT NOT NULL CHECK (mode IN ('event', 'snapshot_part')),
  operation TEXT CHECK (operation IS NULL OR operation IN ('upsert', 'delete')),
  body_sha256 TEXT NOT NULL CHECK (body_sha256 ~ '^[a-f0-9]{64}$'),
  key_id TEXT NOT NULL CHECK (key_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  status INTEGER NOT NULL CHECK (status IN (200, 202, 400, 401, 409, 413)),
  outcome TEXT NOT NULL CHECK (outcome ~ '^[a-z][a-z0-9_]{2,63}$'),
  snapshot_id TEXT CHECK (snapshot_id IS NULL OR snapshot_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  part_index INTEGER CHECK (part_index IS NULL OR (part_index >= 0 AND part_index < 40)),
  part_count INTEGER CHECK (part_count IS NULL OR (part_count >= 1 AND part_count <= 40)),
  part_sha256 TEXT CHECK (part_sha256 IS NULL OR part_sha256 ~ '^[a-f0-9]{64}$'),
  full_sha256 TEXT CHECK (full_sha256 IS NULL OR full_sha256 ~ '^[a-f0-9]{64}$'),
  service_count INTEGER CHECK (service_count IS NULL OR service_count >= 0),
  assignment_count INTEGER CHECK (assignment_count IS NULL OR assignment_count >= 0),
  unresolved_count INTEGER CHECK (unresolved_count IS NULL OR unresolved_count >= 0),
  -- Accepted rows are the identity record the contract's repeat detection reads.
  -- Exactly one exists per wire identity, so a recognized exact repeat records
  -- its own evidence row with repeated = TRUE instead of a second anchor.
  accepted BOOLEAN NOT NULL DEFAULT FALSE,
  repeated BOOLEAN NOT NULL DEFAULT FALSE,
  -- A tombstone row records an expired or conflicting stage that was deleted.
  -- Its presence is what makes every later part for that identity a 409.
  tombstone BOOLEAN NOT NULL DEFAULT FALSE,
  db_now_ms BIGINT NOT NULL CHECK (db_now_ms >= 0),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (accepted = (status IN (200, 202) AND NOT repeated)),
  CHECK (NOT repeated OR status = 200),
  CHECK (NOT (accepted AND tombstone)),
  CHECK (NOT (repeated AND tombstone)),
  CHECK (
    (mode = 'event' AND snapshot_id IS NULL AND part_index IS NULL)
    OR mode = 'snapshot_part'
  ),
  CHECK (part_index IS NULL OR part_count IS NULL OR part_index < part_count)
);

-- One accepted row per wire identity: (source, sequence, mode) for an event and
-- that tuple plus the part index for a snapshot part. A second accepted row for
-- the same identity is impossible, so an exact repeat is recognized by matching
-- this row's body hash rather than by writing another one.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_firebase_sync_run_identity
  ON worship_firebase_sync_runs(
    source, source_sequence, mode, COALESCE(part_index, -1)
  )
  WHERE accepted;
CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_run_sequence
  ON worship_firebase_sync_runs(source, source_sequence, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_run_tombstone
  ON worship_firebase_sync_runs(source, source_sequence, snapshot_id)
  WHERE tombstone;
CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_run_recent
  ON worship_firebase_sync_runs(source, created_at DESC);

-- ---------------------------------------------------------------------------
-- Multipart snapshot staging with the fixed numeric database-clock TTL
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_firebase_sync_snapshot_parts (
  source TEXT NOT NULL CHECK (source ~ '^[A-Za-z0-9._:-]{1,128}$'),
  source_sequence BIGINT NOT NULL
    CHECK (source_sequence BETWEEN 0 AND 9007199254740991),
  snapshot_id TEXT NOT NULL CHECK (snapshot_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  part_index INTEGER NOT NULL CHECK (part_index >= 0 AND part_index < 40),
  part_count INTEGER NOT NULL CHECK (part_count >= 1 AND part_count <= 40),
  -- Shared manifest fields. Every part of one snapshot must agree on all of
  -- them, including the exact generated_at string, or the part is a 409.
  generated_at TEXT NOT NULL CHECK (generated_at ~ '^[0-9]{13}$'),
  full_sha256 TEXT NOT NULL CHECK (full_sha256 ~ '^[a-f0-9]{64}$'),
  part_sha256 TEXT NOT NULL CHECK (part_sha256 ~ '^[a-f0-9]{64}$'),
  body_sha256 TEXT NOT NULL CHECK (body_sha256 ~ '^[a-f0-9]{64}$'),
  is_final BOOLEAN NOT NULL,
  service_count INTEGER NOT NULL CHECK (service_count BETWEEN 0 AND 50),
  -- The staged part, stored as the EXACT canonical JSON text whose SHA-256 is
  -- part_sha256. It is deliberately not JSONB: jsonb normalizes key order, so a
  -- round trip through it would destroy the very bytes the part hash covers and
  -- the completeness recheck at adoption would be meaningless. This is non-live
  -- workflow state, not a log, so it may hold the member labels the projection
  -- will need.
  services_canonical_json TEXT NOT NULL
    CHECK (char_length(services_canonical_json) BETWEEN 2 AND 1048576),
  staged_at_ms BIGINT NOT NULL CHECK (staged_at_ms >= 0),
  expires_at_ms BIGINT NOT NULL,
  -- The 1,500,000 millisecond TTL is a database invariant, not an application
  -- convention. A stage is valid only while dbNowMs < expires_at_ms.
  CHECK (expires_at_ms = staged_at_ms + 1500000),
  CHECK (is_final = (part_index = part_count - 1)),
  PRIMARY KEY (source, source_sequence, snapshot_id, part_index)
);

CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_stage_identity
  ON worship_firebase_sync_snapshot_parts(source, source_sequence, snapshot_id);
CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_stage_expiry
  ON worship_firebase_sync_snapshot_parts(source, expires_at_ms);

-- ---------------------------------------------------------------------------
-- The source-owned projection. Replaced whole, never merged.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_firebase_sync_services (
  source TEXT NOT NULL CHECK (source ~ '^[A-Za-z0-9._:-]{1,128}$'),
  service_id TEXT NOT NULL CHECK (service_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  service_date DATE NOT NULL,
  -- HH:mm in the source service timezone. A display and scheduling field, kept
  -- as the contract's exact text so a round trip cannot drift it.
  service_time TEXT NOT NULL CHECK (service_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  service_label TEXT NOT NULL CHECK (char_length(service_label) BETWEEN 1 AND 128),
  worship_label TEXT NOT NULL CHECK (char_length(worship_label) BETWEEN 1 AND 128),
  choir_song TEXT CHECK (choir_song IS NULL OR char_length(choir_song) BETWEEN 1 AND 128),
  source_updated_at TEXT NOT NULL CHECK (source_updated_at ~ '^[0-9]{13}$'),
  -- Position in the assembled snapshot, so the projection can be read back in
  -- the exact order the source sent it.
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  adopted_sequence BIGINT NOT NULL
    CHECK (adopted_sequence BETWEEN 0 AND 9007199254740991),
  adopted_at_ms BIGINT NOT NULL CHECK (adopted_at_ms >= 0),
  PRIMARY KEY (source, service_id)
);

CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_service_date
  ON worship_firebase_sync_services(source, service_date, service_time);

CREATE TABLE IF NOT EXISTS worship_firebase_sync_assignments (
  source TEXT NOT NULL,
  service_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0 AND position < 40),
  duty_label TEXT NOT NULL CHECK (char_length(duty_label) BETWEEN 1 AND 128),
  member_label TEXT NOT NULL CHECK (char_length(member_label) BETWEEN 1 AND 128),
  PRIMARY KEY (source, service_id, position),
  FOREIGN KEY (source, service_id)
    REFERENCES worship_firebase_sync_services(source, service_id)
    ON DELETE CASCADE
);

-- ---------------------------------------------------------------------------
-- Explicit roster mapping. Same department only, never auto-created.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_firebase_sync_member_mappings (
  id TEXT PRIMARY KEY CHECK (id ~ '^wfm_[0-9a-f]{32}$'),
  source TEXT NOT NULL CHECK (source ~ '^[A-Za-z0-9._:-]{1,128}$'),
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  member_label TEXT NOT NULL CHECK (char_length(member_label) BETWEEN 1 AND 128),
  roster_entry_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  -- The composite reference is what makes a cross-department mapping
  -- unrepresentable: the roster entry must belong to the mapping's own
  -- department, and worship_roster_entries carries UNIQUE(id, department_id)
  -- for exactly this kind of check.
  FOREIGN KEY (roster_entry_id, department_id)
    REFERENCES worship_roster_entries(id, department_id),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

-- One live mapping per source label. Two departments cannot both claim a name,
-- so adoption never has to guess which roster entry a label meant.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_firebase_sync_mapping_label
  ON worship_firebase_sync_member_mappings(source, member_label)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_mapping_department
  ON worship_firebase_sync_member_mappings(department_id, member_label);
CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_mapping_roster
  ON worship_firebase_sync_member_mappings(roster_entry_id);

-- ---------------------------------------------------------------------------
-- Administrator reconciliation queue for names with no explicit mapping
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_firebase_sync_unresolved_names (
  id TEXT PRIMARY KEY CHECK (id ~ '^wfu_[0-9a-f]{32}$'),
  source TEXT NOT NULL CHECK (source ~ '^[A-Za-z0-9._:-]{1,128}$'),
  member_label TEXT NOT NULL CHECK (char_length(member_label) BETWEEN 1 AND 128),
  first_source_sequence BIGINT NOT NULL
    CHECK (first_source_sequence BETWEEN 0 AND 9007199254740991),
  last_source_sequence BIGINT NOT NULL
    CHECK (last_source_sequence BETWEEN 0 AND 9007199254740991),
  occurrence_count INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
  first_seen_at_ms BIGINT NOT NULL CHECK (first_seen_at_ms >= 0),
  last_seen_at_ms BIGINT NOT NULL CHECK (last_seen_at_ms >= 0),
  resolved_at TIMESTAMPTZ,
  resolved_mapping_id TEXT REFERENCES worship_firebase_sync_member_mappings(id),
  UNIQUE (source, member_label),
  CHECK (last_source_sequence >= first_source_sequence),
  CHECK (last_seen_at_ms >= first_seen_at_ms),
  CHECK (
    (resolved_at IS NULL AND resolved_mapping_id IS NULL)
    OR (resolved_at IS NOT NULL AND resolved_mapping_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_worship_firebase_sync_unresolved_open
  ON worship_firebase_sync_unresolved_names(source, last_seen_at_ms DESC)
  WHERE resolved_at IS NULL;

-- ---------------------------------------------------------------------------
-- Last-adopted sequence tracker. Written only inside an adoption transaction.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS worship_firebase_sync_state (
  source TEXT PRIMARY KEY CHECK (source ~ '^[A-Za-z0-9._:-]{1,128}$'),
  -- -1 means nothing has been adopted yet, so sequence 0 is still acceptable.
  last_adopted_sequence BIGINT NOT NULL DEFAULT -1
    CHECK (last_adopted_sequence BETWEEN -1 AND 9007199254740991),
  last_adopted_mode TEXT CHECK (
    last_adopted_mode IS NULL OR last_adopted_mode IN ('event', 'snapshot_part')
  ),
  last_snapshot_id TEXT CHECK (
    last_snapshot_id IS NULL OR last_snapshot_id ~ '^[A-Za-z0-9._:-]{1,128}$'
  ),
  last_full_sha256 TEXT CHECK (
    last_full_sha256 IS NULL OR last_full_sha256 ~ '^[a-f0-9]{64}$'
  ),
  last_adopted_at_ms BIGINT CHECK (last_adopted_at_ms IS NULL OR last_adopted_at_ms >= 0),
  service_count INTEGER NOT NULL DEFAULT 0 CHECK (service_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ---------------------------------------------------------------------------
-- Database-owned guards
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS partner_internal;

-- The ledger is evidence. It is written once and never rewritten or removed,
-- so a failed or conflicting run cannot be edited out of the record.
CREATE OR REPLACE FUNCTION public.worship_firebase_sync_run_append_only_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Worship Firebase sync runs are append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_firebase_sync_run_guard
  ON worship_firebase_sync_runs;
CREATE TRIGGER trg_worship_firebase_sync_run_guard
BEFORE UPDATE OR DELETE ON worship_firebase_sync_runs
FOR EACH ROW EXECUTE FUNCTION public.worship_firebase_sync_run_append_only_guard();

-- A staged part is written once and then either deleted whole with its stage or
-- adopted. An in-place edit would let a changed part masquerade as the one whose
-- hash was already checked.
CREATE OR REPLACE FUNCTION public.worship_firebase_sync_stage_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Worship Firebase sync snapshot parts are never updated in place';
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_firebase_sync_stage_guard
  ON worship_firebase_sync_snapshot_parts;
CREATE TRIGGER trg_worship_firebase_sync_stage_guard
BEFORE UPDATE ON worship_firebase_sync_snapshot_parts
FOR EACH ROW EXECUTE FUNCTION public.worship_firebase_sync_stage_guard();

-- A mapping is created by an Administrator, never by the receiver. The database
-- refuses one that points at an archived or inactive roster entry, and refuses
-- to move a mapping to another department or another label once written.
CREATE OR REPLACE FUNCTION public.worship_firebase_sync_mapping_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE entry RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Worship Firebase sync mappings are revoked, never deleted';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.department_id IS DISTINCT FROM OLD.department_id
       OR NEW.member_label IS DISTINCT FROM OLD.member_label
       OR NEW.roster_entry_id IS DISTINCT FROM OLD.roster_entry_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Worship Firebase sync mapping identity is immutable';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
      RAISE EXCEPTION 'Worship Firebase sync mapping revocation is written once';
    END IF;
    RETURN NEW;
  END IF;
  SELECT roster.active, roster.archived_at
    INTO entry
    FROM public.worship_roster_entries roster
   WHERE roster.id = NEW.roster_entry_id
     AND roster.department_id = NEW.department_id;
  IF NOT FOUND OR NOT entry.active OR entry.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Worship Firebase sync mapping needs an active roster entry in the same department';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_firebase_sync_mapping_guard
  ON worship_firebase_sync_member_mappings;
CREATE TRIGGER trg_worship_firebase_sync_mapping_guard
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_member_mappings
FOR EACH ROW EXECUTE FUNCTION public.worship_firebase_sync_mapping_guard();

-- ---------------------------------------------------------------------------
-- Account-transfer freeze coverage (migration 045's sweep ran once, at apply
-- time, so every table created after it attaches the guard itself)
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_firebase_sync_runs;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_runs
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_firebase_sync_snapshot_parts;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_snapshot_parts
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_firebase_sync_services;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_services
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_firebase_sync_assignments;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_assignments
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_firebase_sync_member_mappings;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_member_mappings
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_firebase_sync_unresolved_names;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_unresolved_names
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

DROP TRIGGER IF EXISTS trg_partner_transfer_source_freeze
  ON worship_firebase_sync_state;
CREATE TRIGGER trg_partner_transfer_source_freeze
BEFORE INSERT OR UPDATE OR DELETE ON worship_firebase_sync_state
FOR EACH ROW EXECUTE FUNCTION partner_internal.account_transfer_source_write_guard();

-- ---------------------------------------------------------------------------
-- Server-only access boundary
-- ---------------------------------------------------------------------------

ALTER TABLE worship_firebase_sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_firebase_sync_snapshot_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_firebase_sync_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_firebase_sync_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_firebase_sync_member_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_firebase_sync_unresolved_names ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_firebase_sync_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE worship_firebase_sync_runs,
  worship_firebase_sync_snapshot_parts, worship_firebase_sync_services,
  worship_firebase_sync_assignments, worship_firebase_sync_member_mappings,
  worship_firebase_sync_unresolved_names, worship_firebase_sync_state
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_firebase_sync_run_append_only_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_firebase_sync_stage_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_firebase_sync_mapping_guard() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE worship_firebase_sync_runs,
      worship_firebase_sync_snapshot_parts, worship_firebase_sync_services,
      worship_firebase_sync_assignments, worship_firebase_sync_member_mappings,
      worship_firebase_sync_unresolved_names, worship_firebase_sync_state
      FROM anon;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_run_append_only_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_stage_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_mapping_guard() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE worship_firebase_sync_runs,
      worship_firebase_sync_snapshot_parts, worship_firebase_sync_services,
      worship_firebase_sync_assignments, worship_firebase_sync_member_mappings,
      worship_firebase_sync_unresolved_names, worship_firebase_sync_state
      FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_run_append_only_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_stage_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_mapping_guard() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON TABLE worship_firebase_sync_runs,
      worship_firebase_sync_snapshot_parts, worship_firebase_sync_services,
      worship_firebase_sync_assignments, worship_firebase_sync_member_mappings,
      worship_firebase_sync_unresolved_names, worship_firebase_sync_state
      FROM service_role;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_run_append_only_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_stage_guard() FROM service_role;
    REVOKE ALL ON FUNCTION public.worship_firebase_sync_mapping_guard() FROM service_role;
    -- Nothing is re-granted, for the reason migration 047 recorded: the three
    -- guard functions run only from their own triggers, PostgreSQL checks
    -- EXECUTE when a trigger is created rather than when it fires, and the
    -- application reaches these tables as the owning database role over the
    -- transaction pooler, never as service_role.
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1048, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
