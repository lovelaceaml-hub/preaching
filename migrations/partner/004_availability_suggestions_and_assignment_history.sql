-- Partner Scheduling migration 004
-- Adds optimistic availability revisions, reviewable suggestions, deliberate
-- cross-group bridges, and immutable assignment versions/seats.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_availability_week_revisions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  week_start DATE NOT NULL,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, week_start),
  CHECK (EXTRACT(ISODOW FROM week_start) = 1)
);

CREATE INDEX IF NOT EXISTS idx_partner_availability_revision_scope
  ON partner_availability_week_revisions(age_group_id, week_start);

CREATE TABLE IF NOT EXISTS partner_availability_history (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES partner_availability_week_revisions(id),
  revision_version BIGINT NOT NULL CHECK (revision_version > 0),
  target_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  date DATE NOT NULL,
  slot TIME NOT NULL,
  previous_status TEXT CHECK (
    previous_status IS NULL OR previous_status IN ('available', 'unavailable', 'unsure', 'unknown')
  ),
  new_status TEXT NOT NULL CHECK (
    new_status IN ('available', 'unavailable', 'unsure', 'unknown')
  ),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  delegated BOOLEAN NOT NULL,
  recorded_method TEXT NOT NULL CHECK (
    recorded_method IN ('self_service', 'verbal', 'phone', 'in_person', 'admin_correction')
  ),
  recorded_reason TEXT,
  scoped_appointment_id TEXT REFERENCES partner_scoped_role_appointments(id),
  global_appointment_id TEXT REFERENCES partner_global_role_appointments(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (revision_id, revision_version, date, slot),
  CHECK (
    (delegated AND num_nonnulls(scoped_appointment_id, global_appointment_id) = 1)
    OR (NOT delegated AND scoped_appointment_id IS NULL AND global_appointment_id IS NULL)
  ),
  CHECK (
    (delegated AND recorded_reason IS NOT NULL AND char_length(recorded_reason) BETWEEN 2 AND 500)
    OR (NOT delegated AND recorded_reason IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_availability_history_target
  ON partner_availability_history(target_user_id, date, slot, created_at DESC);

ALTER TABLE partner_availability
  ADD COLUMN IF NOT EXISTS week_revision_id TEXT
    REFERENCES partner_availability_week_revisions(id),
  ADD COLUMN IF NOT EXISTS revision_version BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS recorded_method_v2 TEXT;

CREATE OR REPLACE FUNCTION partner_validate_availability_history_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  revision partner_availability_week_revisions%ROWTYPE;
  target partner_roster_placements%ROWTYPE;
  scoped partner_scoped_role_appointments%ROWTYPE;
  global_role partner_global_role_appointments%ROWTYPE;
BEGIN
  SELECT * INTO revision FROM partner_availability_week_revisions WHERE id = NEW.revision_id;
  SELECT * INTO target FROM partner_roster_placements
    WHERE user_id = NEW.target_user_id AND ended_at IS NULL;

  IF revision.id IS NULL OR target.id IS NULL
    OR revision.user_id <> NEW.target_user_id
    OR revision.age_group_id <> NEW.age_group_id
    OR revision.version <> NEW.revision_version
    OR revision.updated_by_user_id <> NEW.actor_user_id
    OR target.age_group_id <> NEW.age_group_id
    OR date_trunc('week', NEW.date)::DATE <> revision.week_start THEN
    RAISE EXCEPTION 'Availability history must match its owner, scope, week, and current revision';
  END IF;

  IF NOT NEW.delegated THEN
    IF NEW.actor_user_id <> NEW.target_user_id THEN
      RAISE EXCEPTION 'Self-service availability actor must be the target user';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.scoped_appointment_id IS NOT NULL THEN
    SELECT * INTO scoped FROM partner_scoped_role_appointments
      WHERE id = NEW.scoped_appointment_id;
    IF scoped.id IS NULL OR scoped.user_id <> NEW.actor_user_id
      OR scoped.ended_at IS NOT NULL OR scoped.age_group_id <> NEW.age_group_id
      OR scoped.role NOT IN ('group_leader', 'unit_leader') THEN
      RAISE EXCEPTION 'Delegated availability is outside the scoped leader age group';
    END IF;
  ELSE
    IF NOT partner_global_appointment_has_authority(
      NEW.global_appointment_id,
      NEW.actor_user_id,
      ARRAY['app_admin', 'overseer', 'assistant_overseer']
    ) THEN
      RAISE EXCEPTION 'Delegated availability requires active global authority';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_availability_history_scope
  ON partner_availability_history;
CREATE TRIGGER trg_partner_validate_availability_history_scope
BEFORE INSERT OR UPDATE ON partner_availability_history
FOR EACH ROW EXECUTE FUNCTION partner_validate_availability_history_scope();

CREATE OR REPLACE FUNCTION partner_validate_current_availability_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  revision partner_availability_week_revisions%ROWTYPE;
BEGIN
  IF NEW.week_revision_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO revision FROM partner_availability_week_revisions WHERE id = NEW.week_revision_id;
  IF revision.id IS NULL OR revision.user_id <> NEW.user_id
    OR revision.age_group_id <> NEW.age_group_id
    OR revision.version <> NEW.revision_version
    OR date_trunc('week', NEW.date::DATE)::DATE <> revision.week_start THEN
    RAISE EXCEPTION 'Availability row does not match its owner, scope, week, and revision';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_current_availability_revision
  ON partner_availability;
CREATE TRIGGER trg_partner_validate_current_availability_revision
BEFORE INSERT OR UPDATE OF user_id, age_group_id, date, week_revision_id, revision_version
ON partner_availability
FOR EACH ROW EXECUTE FUNCTION partner_validate_current_availability_revision();

CREATE TABLE IF NOT EXISTS partner_suggestion_runs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  scoped_appointment_id TEXT REFERENCES partner_scoped_role_appointments(id),
  global_appointment_id TEXT REFERENCES partner_global_role_appointments(id),
  planning_week_id TEXT NOT NULL REFERENCES partner_planning_weeks(id),
  run_kind TEXT NOT NULL CHECK (run_kind IN ('interactive', 'weekly')),
  first_user_id TEXT REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  date DATE,
  start_time TIME,
  end_time TIME,
  include_other_groups BOOLEAN NOT NULL DEFAULT FALSE,
  objective_key TEXT NOT NULL,
  objective JSONB NOT NULL,
  algorithm_id TEXT NOT NULL,
  algorithm_version TEXT NOT NULL,
  rules_version INTEGER NOT NULL CHECK (rules_version > 0),
  run_version BIGINT NOT NULL DEFAULT 1 CHECK (run_version > 0),
  expected_planning_week_revision BIGINT NOT NULL CHECK (expected_planning_week_revision > 0),
  input_snapshot JSONB NOT NULL,
  input_snapshot_hash BYTEA NOT NULL CHECK (octet_length(input_snapshot_hash) = 32),
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'running', 'completed', 'failed', 'stale')),
  failure_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK (
    (run_kind = 'interactive' AND first_user_id IS NOT NULL AND date IS NOT NULL
      AND start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time)
    OR (run_kind = 'weekly' AND first_user_id IS NULL)
  ),
  CHECK (expires_at > created_at),
  CHECK (num_nonnulls(scoped_appointment_id, global_appointment_id) = 1)
);

CREATE INDEX IF NOT EXISTS idx_partner_suggestion_run_scope
  ON partner_suggestion_runs(age_group_id, date, expires_at);

CREATE OR REPLACE FUNCTION partner_validate_suggestion_run()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  planning_week partner_planning_weeks%ROWTYPE;
  scoped partner_scoped_role_appointments%ROWTYPE;
  global_role partner_global_role_appointments%ROWTYPE;
  first_placement partner_roster_placements%ROWTYPE;
BEGIN
  SELECT * INTO planning_week FROM partner_planning_weeks WHERE id = NEW.planning_week_id;
  IF planning_week.id IS NULL OR planning_week.age_group_id <> NEW.age_group_id
    OR planning_week.revision <> NEW.expected_planning_week_revision THEN
    RAISE EXCEPTION 'Suggestion run planning-week scope or expected revision is stale';
  END IF;

  IF NEW.scoped_appointment_id IS NOT NULL THEN
    SELECT * INTO scoped FROM partner_scoped_role_appointments WHERE id = NEW.scoped_appointment_id;
    IF scoped.id IS NULL OR scoped.user_id <> NEW.actor_user_id OR scoped.ended_at IS NOT NULL
      OR scoped.age_group_id <> NEW.age_group_id
      OR scoped.role NOT IN ('group_leader', 'unit_leader') THEN
      RAISE EXCEPTION 'Suggestion run requires active scoped scheduling authority';
    END IF;
  ELSE
    IF NOT partner_global_appointment_has_authority(
      NEW.global_appointment_id,
      NEW.actor_user_id,
      ARRAY['overseer', 'assistant_overseer']
    ) THEN
      RAISE EXCEPTION 'Suggestion run requires active global scheduling authority';
    END IF;
  END IF;

  IF NEW.first_user_id IS NOT NULL THEN
    SELECT * INTO first_placement FROM partner_roster_placements
      WHERE user_id = NEW.first_user_id AND ended_at IS NULL;
    IF first_placement.id IS NULL OR first_placement.age_group_id <> NEW.age_group_id THEN
      RAISE EXCEPTION 'Suggestion run first member is outside the age group';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_suggestion_run ON partner_suggestion_runs;
CREATE TRIGGER trg_partner_validate_suggestion_run
BEFORE INSERT ON partner_suggestion_runs
FOR EACH ROW EXECUTE FUNCTION partner_validate_suggestion_run();

CREATE OR REPLACE FUNCTION partner_preserve_suggestion_run_input()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.actor_user_id IS DISTINCT FROM NEW.actor_user_id
    OR OLD.scoped_appointment_id IS DISTINCT FROM NEW.scoped_appointment_id
    OR OLD.global_appointment_id IS DISTINCT FROM NEW.global_appointment_id
    OR OLD.planning_week_id IS DISTINCT FROM NEW.planning_week_id
    OR OLD.run_kind IS DISTINCT FROM NEW.run_kind
    OR OLD.first_user_id IS DISTINCT FROM NEW.first_user_id
    OR OLD.age_group_id IS DISTINCT FROM NEW.age_group_id
    OR OLD.date IS DISTINCT FROM NEW.date
    OR OLD.start_time IS DISTINCT FROM NEW.start_time
    OR OLD.end_time IS DISTINCT FROM NEW.end_time
    OR OLD.include_other_groups IS DISTINCT FROM NEW.include_other_groups
    OR OLD.objective_key IS DISTINCT FROM NEW.objective_key
    OR OLD.objective IS DISTINCT FROM NEW.objective
    OR OLD.algorithm_id IS DISTINCT FROM NEW.algorithm_id
    OR OLD.algorithm_version IS DISTINCT FROM NEW.algorithm_version
    OR OLD.rules_version IS DISTINCT FROM NEW.rules_version
    OR OLD.expected_planning_week_revision IS DISTINCT FROM NEW.expected_planning_week_revision
    OR OLD.input_snapshot IS DISTINCT FROM NEW.input_snapshot
    OR OLD.input_snapshot_hash IS DISTINCT FROM NEW.input_snapshot_hash
    OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
    RAISE EXCEPTION 'Suggestion run input and authority snapshot are immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_preserve_suggestion_run_input ON partner_suggestion_runs;
CREATE TRIGGER trg_partner_preserve_suggestion_run_input
BEFORE UPDATE ON partner_suggestion_runs
FOR EACH ROW EXECUTE FUNCTION partner_preserve_suggestion_run_input();

CREATE TABLE IF NOT EXISTS partner_suggestion_items (
  id TEXT PRIMARY KEY,
  suggestion_run_id TEXT NOT NULL REFERENCES partner_suggestion_runs(id),
  suggestion_kind TEXT NOT NULL CHECK (suggestion_kind IN ('pair', 'trio', 'bridge')),
  member_ids TEXT[] NOT NULL,
  rank INTEGER NOT NULL CHECK (rank > 0),
  objective_score NUMERIC NOT NULL,
  score_components JSONB NOT NULL,
  explanation_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'approved', 'rejected', 'locked', 'applied', 'invalidated')),
  expected_run_version BIGINT NOT NULL CHECK (expected_run_version > 0),
  expected_planning_week_revision BIGINT NOT NULL CHECK (expected_planning_week_revision > 0),
  expected_assignment_versions JSONB NOT NULL DEFAULT '{}'::JSONB,
  lock_version BIGINT NOT NULL DEFAULT 1 CHECK (lock_version > 0),
  decision_by_user_id TEXT REFERENCES partner_profiles(id),
  decision_at TIMESTAMPTZ,
  decision_reason TEXT,
  locked_by_user_id TEXT REFERENCES partner_profiles(id),
  locked_at TIMESTAMPTZ,
  applied_assignment_id TEXT REFERENCES partner_assignments(id),
  applied_at TIMESTAMPTZ,
  stale_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (suggestion_run_id, rank),
  CHECK (
    (suggestion_kind = 'pair' AND cardinality(member_ids) = 2)
    OR (suggestion_kind = 'trio' AND cardinality(member_ids) = 3)
    OR (suggestion_kind = 'bridge' AND cardinality(member_ids) >= 2)
  ),
  CHECK (
    (status = 'applied' AND applied_assignment_id IS NOT NULL AND applied_at IS NOT NULL)
    OR status <> 'applied'
  ),
  CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS idx_partner_suggestion_items_rank
  ON partner_suggestion_items(suggestion_run_id, status, rank);

CREATE OR REPLACE FUNCTION partner_preserve_suggestion_item_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.suggestion_run_id IS DISTINCT FROM NEW.suggestion_run_id
    OR OLD.suggestion_kind IS DISTINCT FROM NEW.suggestion_kind
    OR OLD.member_ids IS DISTINCT FROM NEW.member_ids
    OR OLD.rank IS DISTINCT FROM NEW.rank
    OR OLD.objective_score IS DISTINCT FROM NEW.objective_score
    OR OLD.score_components IS DISTINCT FROM NEW.score_components
    OR OLD.explanation_codes IS DISTINCT FROM NEW.explanation_codes
    OR OLD.expected_run_version IS DISTINCT FROM NEW.expected_run_version
    OR OLD.expected_planning_week_revision IS DISTINCT FROM NEW.expected_planning_week_revision
    OR OLD.expected_assignment_versions IS DISTINCT FROM NEW.expected_assignment_versions
    OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
    RAISE EXCEPTION 'Suggestion item evidence is immutable';
  END IF;
  IF (
    OLD.status IS DISTINCT FROM NEW.status
    OR OLD.decision_by_user_id IS DISTINCT FROM NEW.decision_by_user_id
    OR OLD.decision_at IS DISTINCT FROM NEW.decision_at
    OR OLD.decision_reason IS DISTINCT FROM NEW.decision_reason
    OR OLD.locked_by_user_id IS DISTINCT FROM NEW.locked_by_user_id
    OR OLD.locked_at IS DISTINCT FROM NEW.locked_at
    OR OLD.applied_assignment_id IS DISTINCT FROM NEW.applied_assignment_id
    OR OLD.applied_at IS DISTINCT FROM NEW.applied_at
    OR OLD.stale_reason IS DISTINCT FROM NEW.stale_reason
  ) AND current_setting('partner.suggestion_action_item_id', TRUE) IS DISTINCT FROM NEW.id THEN
    RAISE EXCEPTION 'Suggestion state changes require an append-only action row';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_preserve_suggestion_item_audit ON partner_suggestion_items;
CREATE TRIGGER trg_partner_preserve_suggestion_item_audit
BEFORE UPDATE ON partner_suggestion_items
FOR EACH ROW EXECUTE FUNCTION partner_preserve_suggestion_item_audit();

CREATE TABLE IF NOT EXISTS partner_suggestion_item_members (
  id TEXT PRIMARY KEY,
  suggestion_item_id TEXT NOT NULL REFERENCES partner_suggestion_items(id),
  seat_number INTEGER NOT NULL CHECK (seat_number > 0),
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  roster_placement_id TEXT NOT NULL REFERENCES partner_roster_placements(id),
  group_id_snapshot TEXT NOT NULL REFERENCES partner_groups(id),
  unit_id_snapshot TEXT REFERENCES partner_units(id),
  tier TEXT NOT NULL CHECK (tier IN ('same_unit', 'same_group', 'other_group')),
  availability_revision_version BIGINT NOT NULL CHECK (availability_revision_version > 0),
  conflict_snapshot JSONB NOT NULL DEFAULT '[]'::JSONB,
  UNIQUE (suggestion_item_id, seat_number),
  UNIQUE (suggestion_item_id, user_id)
);

CREATE TABLE IF NOT EXISTS partner_suggestion_bridge_groups (
  id TEXT PRIMARY KEY,
  suggestion_item_id TEXT NOT NULL UNIQUE REFERENCES partner_suggestion_items(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  source_group_id TEXT NOT NULL,
  candidate_group_id TEXT NOT NULL,
  acknowledged_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (source_group_id, age_group_id)
    REFERENCES partner_groups(id, age_group_id),
  FOREIGN KEY (candidate_group_id, age_group_id)
    REFERENCES partner_groups(id, age_group_id),
  CHECK (source_group_id <> candidate_group_id)
);

COMMENT ON TABLE partner_suggestion_bridge_groups IS
  'Records the explicit Include other groups acknowledgement for a bridge suggestion.';

CREATE OR REPLACE FUNCTION partner_validate_suggestion_bridge()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  item partner_suggestion_items%ROWTYPE;
  run partner_suggestion_runs%ROWTYPE;
BEGIN
  SELECT * INTO item FROM partner_suggestion_items WHERE id = NEW.suggestion_item_id;
  SELECT * INTO run FROM partner_suggestion_runs WHERE id = item.suggestion_run_id;
  IF item.id IS NULL OR item.suggestion_kind <> 'bridge'
    OR run.id IS NULL OR NOT run.include_other_groups
    OR run.age_group_id <> NEW.age_group_id THEN
    RAISE EXCEPTION 'Bridge grouping requires an acknowledged cross-group bridge suggestion';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_suggestion_bridge
  ON partner_suggestion_bridge_groups;
CREATE TRIGGER trg_partner_validate_suggestion_bridge
BEFORE INSERT OR UPDATE ON partner_suggestion_bridge_groups
FOR EACH ROW EXECUTE FUNCTION partner_validate_suggestion_bridge();

CREATE TABLE IF NOT EXISTS partner_suggestion_item_actions (
  id TEXT PRIMARY KEY,
  suggestion_item_id TEXT NOT NULL REFERENCES partner_suggestion_items(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  scoped_appointment_id TEXT REFERENCES partner_scoped_role_appointments(id),
  global_appointment_id TEXT REFERENCES partner_global_role_appointments(id),
  action TEXT NOT NULL CHECK (action IN ('approve', 'reject', 'lock', 'unlock', 'apply', 'invalidate')),
  expected_run_version BIGINT NOT NULL CHECK (expected_run_version > 0),
  expected_item_lock_version BIGINT NOT NULL CHECK (expected_item_lock_version > 0),
  expected_planning_week_revision BIGINT NOT NULL CHECK (expected_planning_week_revision > 0),
  expected_assignment_versions JSONB NOT NULL DEFAULT '{}'::JSONB,
  resulting_status TEXT NOT NULL
    CHECK (resulting_status IN ('approved', 'rejected', 'locked', 'proposed', 'applied', 'invalidated')),
  applied_assignment_id TEXT REFERENCES partner_assignments(id),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (num_nonnulls(scoped_appointment_id, global_appointment_id) = 1),
  CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS idx_partner_suggestion_item_actions
  ON partner_suggestion_item_actions(suggestion_item_id, created_at);

CREATE OR REPLACE FUNCTION partner_validate_suggestion_action_versions()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  item partner_suggestion_items%ROWTYPE;
  run partner_suggestion_runs%ROWTYPE;
  planning_week partner_planning_weeks%ROWTYPE;
  scoped partner_scoped_role_appointments%ROWTYPE;
  global_role partner_global_role_appointments%ROWTYPE;
  expected RECORD;
  current_assignment_version BIGINT;
BEGIN
  SELECT * INTO item FROM partner_suggestion_items WHERE id = NEW.suggestion_item_id FOR UPDATE;
  SELECT * INTO run FROM partner_suggestion_runs WHERE id = item.suggestion_run_id;
  SELECT * INTO planning_week FROM partner_planning_weeks WHERE id = run.planning_week_id;

  IF item.id IS NULL OR run.id IS NULL OR planning_week.id IS NULL
    OR NEW.expected_run_version <> run.run_version
    OR NEW.expected_item_lock_version <> item.lock_version
    OR NEW.expected_planning_week_revision <> planning_week.revision THEN
    RAISE EXCEPTION 'Suggestion action is stale';
  END IF;

  IF NEW.scoped_appointment_id IS NOT NULL THEN
    SELECT * INTO scoped FROM partner_scoped_role_appointments WHERE id = NEW.scoped_appointment_id;
    IF scoped.id IS NULL OR scoped.user_id <> NEW.actor_user_id OR scoped.ended_at IS NOT NULL
      OR scoped.age_group_id <> run.age_group_id
      OR scoped.role NOT IN ('group_leader', 'unit_leader') THEN
      RAISE EXCEPTION 'Suggestion action requires active scoped scheduling authority';
    END IF;
  ELSE
    IF NOT partner_global_appointment_has_authority(
      NEW.global_appointment_id,
      NEW.actor_user_id,
      ARRAY['overseer', 'assistant_overseer']
    ) THEN
      RAISE EXCEPTION 'Suggestion action requires active global scheduling authority';
    END IF;
  END IF;

  FOR expected IN SELECT key, value FROM jsonb_each_text(NEW.expected_assignment_versions)
  LOOP
    SELECT version INTO current_assignment_version FROM partner_assignments WHERE id = expected.key;
    IF current_assignment_version IS NULL OR current_assignment_version <> expected.value::BIGINT THEN
      RAISE EXCEPTION 'Suggestion action assignment version is stale';
    END IF;
  END LOOP;

  IF (NEW.action = 'approve' AND item.status <> 'proposed')
    OR (NEW.action = 'reject' AND item.status NOT IN ('proposed', 'approved'))
    OR (NEW.action = 'lock' AND item.status <> 'approved')
    OR (NEW.action = 'unlock' AND item.status <> 'locked')
    OR (NEW.action = 'apply' AND (item.status NOT IN ('approved', 'locked') OR NEW.applied_assignment_id IS NULL))
    OR (NEW.action = 'invalidate' AND item.status = 'applied') THEN
    RAISE EXCEPTION 'Suggestion action is invalid for the current state';
  END IF;
  IF (NEW.action = 'approve' AND NEW.resulting_status <> 'approved')
    OR (NEW.action = 'reject' AND NEW.resulting_status <> 'rejected')
    OR (NEW.action = 'lock' AND NEW.resulting_status <> 'locked')
    OR (NEW.action = 'unlock' AND NEW.resulting_status <> 'approved')
    OR (NEW.action = 'apply' AND NEW.resulting_status <> 'applied')
    OR (NEW.action = 'invalidate' AND NEW.resulting_status <> 'invalidated') THEN
    RAISE EXCEPTION 'Suggestion action result does not match the action';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_suggestion_action_versions
  ON partner_suggestion_item_actions;
CREATE TRIGGER trg_partner_validate_suggestion_action_versions
BEFORE INSERT ON partner_suggestion_item_actions
FOR EACH ROW EXECUTE FUNCTION partner_validate_suggestion_action_versions();

CREATE OR REPLACE FUNCTION partner_apply_suggestion_action_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('partner.suggestion_action_item_id', NEW.suggestion_item_id, TRUE);
  UPDATE partner_suggestion_items
  SET status = NEW.resulting_status,
      lock_version = lock_version + 1,
      decision_by_user_id = CASE WHEN NEW.action IN ('approve', 'reject') THEN NEW.actor_user_id ELSE decision_by_user_id END,
      decision_at = CASE WHEN NEW.action IN ('approve', 'reject') THEN NEW.created_at ELSE decision_at END,
      decision_reason = CASE WHEN NEW.action IN ('approve', 'reject') THEN NEW.reason ELSE decision_reason END,
      locked_by_user_id = CASE WHEN NEW.action = 'lock' THEN NEW.actor_user_id WHEN NEW.action = 'unlock' THEN NULL ELSE locked_by_user_id END,
      locked_at = CASE WHEN NEW.action = 'lock' THEN NEW.created_at WHEN NEW.action = 'unlock' THEN NULL ELSE locked_at END,
      applied_assignment_id = CASE WHEN NEW.action = 'apply' THEN NEW.applied_assignment_id ELSE applied_assignment_id END,
      applied_at = CASE WHEN NEW.action = 'apply' THEN NEW.created_at ELSE applied_at END,
      stale_reason = CASE WHEN NEW.action = 'invalidate' THEN NEW.reason ELSE stale_reason END
  WHERE id = NEW.suggestion_item_id;
  PERFORM set_config('partner.suggestion_action_item_id', '', TRUE);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_apply_suggestion_action_state
  ON partner_suggestion_item_actions;
CREATE TRIGGER trg_partner_apply_suggestion_action_state
AFTER INSERT ON partner_suggestion_item_actions
FOR EACH ROW EXECUTE FUNCTION partner_apply_suggestion_action_state();

CREATE OR REPLACE FUNCTION partner_block_suggestion_action_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Suggestion action history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_block_suggestion_action_mutation
  ON partner_suggestion_item_actions;
CREATE TRIGGER trg_partner_block_suggestion_action_mutation
BEFORE UPDATE OR DELETE ON partner_suggestion_item_actions
FOR EACH ROW EXECUTE FUNCTION partner_block_suggestion_action_mutation();

CREATE TABLE IF NOT EXISTS partner_assignment_versions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES partner_assignments(id),
  assignment_version BIGINT NOT NULL CHECK (assignment_version > 0),
  event_type TEXT NOT NULL CHECK (
    event_type IN ('created', 'changed', 'unpaired', 'published', 'cancelled', 'confirmation_changed')
  ),
  authority_kind TEXT NOT NULL CHECK (authority_kind IN ('self', 'scoped', 'global')),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  scoped_appointment_id TEXT REFERENCES partner_scoped_role_appointments(id),
  global_appointment_id TEXT REFERENCES partner_global_role_appointments(id),
  supervising_overseer_appointment_id TEXT REFERENCES partner_global_role_appointments(id),
  planning_week_revision BIGINT,
  bridge_group_id TEXT REFERENCES partner_suggestion_bridge_groups(id),
  before_state JSONB,
  after_state JSONB NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (authority_kind = 'self' AND scoped_appointment_id IS NULL AND global_appointment_id IS NULL)
    OR (authority_kind = 'scoped' AND scoped_appointment_id IS NOT NULL AND global_appointment_id IS NULL)
    OR (authority_kind = 'global' AND scoped_appointment_id IS NULL AND global_appointment_id IS NOT NULL)
  ),
  CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS idx_partner_assignment_versions_timeline
  ON partner_assignment_versions(assignment_id, created_at, assignment_version);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_assignment_version
  ON partner_assignment_versions(assignment_id, assignment_version);

CREATE TABLE IF NOT EXISTS partner_assignment_seat_versions (
  id TEXT PRIMARY KEY,
  assignment_version_id TEXT NOT NULL REFERENCES partner_assignment_versions(id),
  seat_number INTEGER NOT NULL CHECK (seat_number > 0),
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  group_id_snapshot TEXT NOT NULL REFERENCES partner_groups(id),
  unit_id_snapshot TEXT REFERENCES partner_units(id),
  confirmation_status TEXT NOT NULL CHECK (
    confirmation_status IN ('not_requested', 'awaiting', 'confirmed', 'plans_changed')
  ),
  active BOOLEAN NOT NULL,
  replaced_seat_version_id TEXT REFERENCES partner_assignment_seat_versions(id),
  UNIQUE (assignment_version_id, seat_number)
);

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1004, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
