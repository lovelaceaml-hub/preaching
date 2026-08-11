-- LV Zion migration 033 — revised Worship Duty design/function contracts
--
-- Additive only. Existing acknowledgement, request, scheduling, and song rows
-- remain valid. New version-aware responses and workflow columns coexist with
-- their legacy fields until the application transition is complete.

BEGIN;

-- Seen and Can serve are independent and tied to the assignment version.
ALTER TABLE worship_assignments
  ADD COLUMN IF NOT EXISTS assignment_version INTEGER NOT NULL DEFAULT 1
    CHECK (assignment_version > 0),
  ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS seen_by_user_id TEXT REFERENCES partner_profiles(id),
  ADD COLUMN IF NOT EXISTS seen_version INTEGER CHECK (seen_version > 0),
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS confirmed_by_user_id TEXT REFERENCES partner_profiles(id),
  ADD COLUMN IF NOT EXISTS confirmed_version INTEGER CHECK (confirmed_version > 0);

ALTER TABLE worship_assignments
  DROP CONSTRAINT IF EXISTS worship_assignment_seen_version_check,
  ADD CONSTRAINT worship_assignment_seen_version_check CHECK (
    (seen_at IS NULL AND seen_by_user_id IS NULL AND seen_version IS NULL)
    OR
    (seen_at IS NOT NULL AND seen_by_user_id IS NOT NULL
      AND seen_version = assignment_version)
  ),
  DROP CONSTRAINT IF EXISTS worship_assignment_confirmed_version_check,
  ADD CONSTRAINT worship_assignment_confirmed_version_check CHECK (
    (confirmed_at IS NULL AND confirmed_by_user_id IS NULL
      AND confirmed_version IS NULL)
    OR
    (confirmed_at IS NOT NULL AND confirmed_by_user_id IS NOT NULL
      AND confirmed_version = assignment_version)
  );

CREATE INDEX IF NOT EXISTS idx_worship_assignment_seen_by
  ON worship_assignments(seen_by_user_id)
  WHERE seen_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_assignment_confirmed_by
  ON worship_assignments(confirmed_by_user_id)
  WHERE confirmed_by_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION worship_reset_assignment_response()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.service_id IS DISTINCT FROM OLD.service_id
    OR NEW.duty_role_id IS DISTINCT FROM OLD.duty_role_id
    OR NEW.roster_entry_id IS DISTINCT FROM OLD.roster_entry_id
    OR NEW.position IS DISTINCT FROM OLD.position THEN
    NEW.assignment_version := OLD.assignment_version + 1;
    NEW.seen_at := NULL;
    NEW.seen_by_user_id := NULL;
    NEW.seen_version := NULL;
    NEW.confirmed_at := NULL;
    NEW.confirmed_by_user_id := NULL;
    NEW.confirmed_version := NULL;
    -- Keep the old response field truthful during the compatibility window.
    NEW.acknowledged_at := NULL;
    NEW.acknowledged_by_user_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_reset_assignment_response
  ON worship_assignments;
CREATE TRIGGER trg_worship_reset_assignment_response
BEFORE UPDATE OF service_id, duty_role_id, roster_entry_id, position
ON worship_assignments
FOR EACH ROW EXECUTE FUNCTION worship_reset_assignment_response();

CREATE OR REPLACE FUNCTION worship_reset_responses_for_service_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.service_date IS DISTINCT FROM OLD.service_date
    OR NEW.local_start_time IS DISTINCT FROM OLD.local_start_time
    OR NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes
    OR NEW.timezone IS DISTINCT FROM OLD.timezone
    OR NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE worship_assignments
       SET assignment_version = assignment_version + 1,
           seen_at = NULL, seen_by_user_id = NULL, seen_version = NULL,
           confirmed_at = NULL, confirmed_by_user_id = NULL,
           confirmed_version = NULL,
           acknowledged_at = NULL, acknowledged_by_user_id = NULL,
           updated_at = CURRENT_TIMESTAMP
     WHERE service_id = NEW.id
       AND state NOT IN ('replaced', 'cancelled');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_reset_responses_for_service_change
  ON worship_services;
CREATE TRIGGER trg_worship_reset_responses_for_service_change
AFTER UPDATE OF service_date, local_start_time, duration_minutes, timezone, name
ON worship_services
FOR EACH ROW EXECUTE FUNCTION worship_reset_responses_for_service_change();

-- Structured request workflow. The legacy `state` and encrypted payload remain
-- during transition; private note content is never stored in plaintext.
ALTER TABLE worship_change_requests
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other'
    CHECK (category IN ('unavailable', 'schedule_conflict', 'emergency', 'other')),
  ADD COLUMN IF NOT EXISTS workflow_state TEXT NOT NULL DEFAULT 'pending'
    CHECK (workflow_state IN (
      'pending', 'claimed', 'replacement_prepared', 'resolved',
      'declined', 'cancelled'
    )),
  ADD COLUMN IF NOT EXISTS private_note_payload BYTEA,
  ADD COLUMN IF NOT EXISTS private_note_iv BYTEA
    CHECK (private_note_iv IS NULL OR octet_length(private_note_iv) = 12),
  ADD COLUMN IF NOT EXISTS private_note_auth_tag BYTEA
    CHECK (private_note_auth_tag IS NULL OR octet_length(private_note_auth_tag) = 16),
  ADD COLUMN IF NOT EXISTS private_note_key_version INTEGER
    CHECK (private_note_key_version IS NULL OR private_note_key_version > 0),
  ADD COLUMN IF NOT EXISTS claimed_by_user_id TEXT REFERENCES partner_profiles(id),
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claim_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS replacement_prepared_by_user_id TEXT REFERENCES partner_profiles(id),
  ADD COLUMN IF NOT EXISTS replacement_prepared_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolved_publish_batch_id TEXT REFERENCES worship_publish_batches(id),
  ADD COLUMN IF NOT EXISTS member_visible_reason TEXT CHECK (
    member_visible_reason IS NULL
    OR member_visible_reason IN (
      'replacement_being_arranged', 'replacement_published',
      'please_contact_coordinator', 'request_not_approved', 'request_cancelled'
    )
  ),
  ADD COLUMN IF NOT EXISTS member_visible_note TEXT CHECK (
    member_visible_note IS NULL
    OR char_length(trim(member_visible_note)) BETWEEN 1 AND 500
  );

-- Preserve the meaning of legacy requests. An old approval prepared a
-- replacement but did not prove the replacement was republished and verified,
-- so it deliberately stops at `replacement_prepared` rather than `resolved`.
UPDATE worship_change_requests
   SET workflow_state = CASE state
         WHEN 'approved' THEN 'replacement_prepared'
         WHEN 'declined' THEN 'declined'
         WHEN 'cancelled' THEN 'cancelled'
         ELSE 'pending'
       END,
       replacement_prepared_by_user_id = CASE
         WHEN state = 'approved' THEN reviewed_by_user_id ELSE NULL END,
       replacement_prepared_at = CASE
         WHEN state = 'approved' THEN reviewed_at ELSE NULL END
 WHERE workflow_state = 'pending'
   AND state <> 'pending';

ALTER TABLE worship_change_requests
  DROP CONSTRAINT IF EXISTS worship_change_private_note_check,
  ADD CONSTRAINT worship_change_private_note_check CHECK (
    (private_note_payload IS NULL AND private_note_iv IS NULL
      AND private_note_auth_tag IS NULL AND private_note_key_version IS NULL)
    OR
    (private_note_payload IS NOT NULL AND private_note_iv IS NOT NULL
      AND private_note_auth_tag IS NOT NULL AND private_note_key_version IS NOT NULL)
  ),
  DROP CONSTRAINT IF EXISTS worship_change_claim_check,
  ADD CONSTRAINT worship_change_claim_check CHECK (
    (claimed_by_user_id IS NULL AND claimed_at IS NULL AND claim_expires_at IS NULL)
    OR
    (claimed_by_user_id IS NOT NULL AND claimed_at IS NOT NULL
      AND claim_expires_at = claimed_at + INTERVAL '24 hours')
  ),
  DROP CONSTRAINT IF EXISTS worship_change_prepared_check,
  ADD CONSTRAINT worship_change_prepared_check CHECK (
    (replacement_prepared_by_user_id IS NULL AND replacement_prepared_at IS NULL)
    OR
    (replacement_prepared_by_user_id IS NOT NULL
      AND replacement_prepared_at IS NOT NULL
      AND replacement_assignment_id IS NOT NULL)
  ),
  DROP CONSTRAINT IF EXISTS worship_change_workflow_fields_check,
  ADD CONSTRAINT worship_change_workflow_fields_check CHECK (
    (workflow_state <> 'claimed' OR claimed_by_user_id IS NOT NULL)
    AND
    (workflow_state NOT IN ('replacement_prepared', 'resolved')
      OR replacement_prepared_at IS NOT NULL)
    AND
    (workflow_state <> 'resolved' OR resolved_publish_batch_id IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS idx_worship_change_workflow
  ON worship_change_requests(workflow_state, requested_at);
CREATE INDEX IF NOT EXISTS idx_worship_change_claimed_by
  ON worship_change_requests(claimed_by_user_id)
  WHERE claimed_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_change_claim_expiry
  ON worship_change_requests(claim_expires_at)
  WHERE workflow_state = 'claimed';
CREATE INDEX IF NOT EXISTS idx_worship_change_prepared_by
  ON worship_change_requests(replacement_prepared_by_user_id)
  WHERE replacement_prepared_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_change_resolved_batch
  ON worship_change_requests(resolved_publish_batch_id)
  WHERE resolved_publish_batch_id IS NOT NULL;

CREATE OR REPLACE FUNCTION worship_validate_request_resolution_v2()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  original worship_assignments%ROWTYPE;
  replacement worship_assignments%ROWTYPE;
  publish_batch worship_publish_batches%ROWTYPE;
BEGIN
  IF NEW.workflow_state <> 'resolved' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO original FROM worship_assignments WHERE id = NEW.assignment_id;
  SELECT * INTO replacement
    FROM worship_assignments WHERE id = NEW.replacement_assignment_id;
  SELECT * INTO publish_batch
    FROM worship_publish_batches WHERE id = NEW.resolved_publish_batch_id;
  IF NOT FOUND
    OR replacement.id = original.id
    OR replacement.service_id <> original.service_id
    OR replacement.duty_role_id <> original.duty_role_id
    OR replacement.position <> original.position
    OR replacement.state <> 'published'
    OR replacement.publish_batch_id IS DISTINCT FROM publish_batch.id
    OR publish_batch.state <> 'verified'
    OR NEW.replacement_prepared_at IS NULL THEN
    RAISE EXCEPTION 'Resolved worship request requires a prepared, verified, republished replacement';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_validate_request_resolution_v2
  ON worship_change_requests;
CREATE TRIGGER trg_worship_validate_request_resolution_v2
BEFORE INSERT OR UPDATE OF workflow_state, replacement_assignment_id,
  resolved_publish_batch_id
ON worship_change_requests
FOR EACH ROW EXECUTE FUNCTION worship_validate_request_resolution_v2();

-- Role guidance is coordinator-editable, but structure and Sheet identity remain
-- administrator-owned. A role has at most one active associated resource.
ALTER TABLE worship_duty_roles
  ADD COLUMN IF NOT EXISTS guidance TEXT CHECK (
    guidance IS NULL OR char_length(trim(guidance)) BETWEEN 1 AND 500
  ),
  ADD COLUMN IF NOT EXISTS resource_link_id TEXT REFERENCES worship_resource_links(id),
  ADD COLUMN IF NOT EXISTS guidance_updated_by_user_id TEXT REFERENCES partner_profiles(id),
  ADD COLUMN IF NOT EXISTS guidance_updated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_worship_role_resource_link
  ON worship_duty_roles(resource_link_id)
  WHERE resource_link_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_role_guidance_updated_by
  ON worship_duty_roles(guidance_updated_by_user_id)
  WHERE guidance_updated_by_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION worship_validate_role_resource()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.resource_link_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM worship_resource_links resource
     WHERE resource.id = NEW.resource_link_id
       AND resource.department_id = NEW.department_id
       AND resource.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Worship role resource must be active in the same department';
  END IF;
  IF (NEW.guidance IS NULL) IS DISTINCT FROM (NEW.guidance_updated_at IS NULL) THEN
    RAISE EXCEPTION 'Worship role guidance and update time must be saved together';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_worship_validate_role_resource
  ON worship_duty_roles;
CREATE TRIGGER trg_worship_validate_role_resource
BEFORE INSERT OR UPDATE OF department_id, resource_link_id, guidance,
  guidance_updated_at
ON worship_duty_roles
FOR EACH ROW EXECUTE FUNCTION worship_validate_role_resource();

-- Recurrence remains bounded: a weekly rule is invalid without an end date.
ALTER TABLE worship_unavailability
  ADD COLUMN IF NOT EXISTS all_day BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS recurrence TEXT NOT NULL DEFAULT 'none'
    CHECK (recurrence IN ('none', 'weekly')),
  ADD COLUMN IF NOT EXISTS recurrence_ends_on DATE;

ALTER TABLE worship_unavailability
  DROP CONSTRAINT IF EXISTS worship_unavailability_recurrence_check,
  ADD CONSTRAINT worship_unavailability_recurrence_check CHECK (
    (recurrence = 'none' AND recurrence_ends_on IS NULL)
    OR
    (recurrence = 'weekly' AND recurrence_ends_on IS NOT NULL
      AND recurrence_ends_on >= starts_at::DATE)
  );
CREATE INDEX IF NOT EXISTS idx_worship_unavailability_recurrence_end
  ON worship_unavailability(recurrence_ends_on)
  WHERE recurrence = 'weekly' AND revoked_at IS NULL;

-- Organization, department, and member preference scopes. Permanent safeguards
-- deliberately have no toggle columns.
CREATE TABLE IF NOT EXISTS worship_organization_settings (
  id TEXT PRIMARY KEY CHECK (id = 'organization'),
  alerts_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  calendar_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  full_team_expansion_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  songs_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  member_history_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  availability_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  aggregate_usage_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_worship_org_settings_updated_by
  ON worship_organization_settings(updated_by_user_id);

CREATE TABLE IF NOT EXISTS worship_department_feature_settings (
  department_id TEXT PRIMARY KEY REFERENCES worship_departments(id),
  change_requests_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_assign_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  member_responses_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  role_guidance_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  request_claiming_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_worship_dept_features_updated_by
  ON worship_department_feature_settings(updated_by_user_id);

CREATE TABLE IF NOT EXISTS worship_member_preferences (
  user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id),
  alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  assignment_alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  timed_reminders_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  change_request_updates_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_offsets_minutes INTEGER[] NOT NULL DEFAULT ARRAY[1440, 120],
  calendar_alarm_offsets_minutes INTEGER[] NOT NULL DEFAULT ARRAY[1440, 120],
  offline_own_duties_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    cardinality(reminder_offsets_minutes) BETWEEN 0 AND 6
    AND 0 < ALL(reminder_offsets_minutes)
    AND 10080 >= ALL(reminder_offsets_minutes)
  ),
  CHECK (
    cardinality(calendar_alarm_offsets_minutes) BETWEEN 0 AND 6
    AND 0 < ALL(calendar_alarm_offsets_minutes)
    AND 10080 >= ALL(calendar_alarm_offsets_minutes)
  )
);

-- Hashed subscription secrets only. Replacement/revocation rows are history;
-- the partial unique index permits exactly one live feed per member.
CREATE TABLE IF NOT EXISTS worship_calendar_feeds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  replaced_by_feed_id TEXT REFERENCES worship_calendar_feeds(id),
  last_downloaded_at TIMESTAMPTZ,
  CHECK (replaced_by_feed_id IS NULL OR revoked_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_calendar_feed
  ON worship_calendar_feeds(user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_calendar_feed_user_history
  ON worship_calendar_feeds(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_calendar_feed_replaced_by
  ON worship_calendar_feeds(replaced_by_feed_id)
  WHERE replaced_by_feed_id IS NOT NULL;

CREATE OR REPLACE FUNCTION worship_validate_calendar_feed_replacement()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.replaced_by_feed_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
      FROM worship_calendar_feeds replacement
     WHERE replacement.id = NEW.replaced_by_feed_id
       AND replacement.user_id = NEW.user_id
       AND replacement.revoked_at IS NULL
       AND replacement.created_at >= NEW.created_at
  ) THEN
    RAISE EXCEPTION 'Calendar feed replacement must be a newer active feed owned by the same member';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_worship_validate_calendar_feed_replacement
  ON worship_calendar_feeds;
CREATE CONSTRAINT TRIGGER trg_worship_validate_calendar_feed_replacement
AFTER INSERT OR UPDATE OF user_id, replaced_by_feed_id
ON worship_calendar_feeds
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION worship_validate_calendar_feed_replacement();

CREATE TABLE IF NOT EXISTS worship_song_viewer_departments (
  department_id TEXT PRIMARY KEY REFERENCES worship_departments(id),
  granted_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id)
);
CREATE INDEX IF NOT EXISTS idx_worship_song_viewer_granted_by
  ON worship_song_viewer_departments(granted_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_song_viewer_revoked_by
  ON worship_song_viewer_departments(revoked_by_user_id)
  WHERE revoked_by_user_id IS NOT NULL;

-- Daily anonymous totals only; no member key or member drill-down exists.
CREATE TABLE IF NOT EXISTS worship_usage_daily (
  usage_date DATE PRIMARY KEY,
  opens INTEGER NOT NULL DEFAULT 0 CHECK (opens >= 0),
  unique_signed_in_users INTEGER NOT NULL DEFAULT 0 CHECK (unique_signed_in_users >= 0),
  confirmations INTEGER NOT NULL DEFAULT 0 CHECK (confirmations >= 0),
  calendar_setups INTEGER NOT NULL DEFAULT 0 CHECK (calendar_setups >= 0),
  change_requests INTEGER NOT NULL DEFAULT 0 CHECK (change_requests >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE OR REPLACE FUNCTION worship_prune_usage_daily_retention()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  pruned INTEGER;
BEGIN
  DELETE FROM worship_usage_daily
   WHERE usage_date < CURRENT_DATE - INTERVAL '1 year';
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;

CREATE OR REPLACE FUNCTION worship_prune_usage_daily_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM worship_prune_usage_daily_retention();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_worship_prune_usage_daily ON worship_usage_daily;
CREATE TRIGGER trg_worship_prune_usage_daily
AFTER INSERT OR UPDATE ON worship_usage_daily
FOR EACH STATEMENT EXECUTE FUNCTION worship_prune_usage_daily_trigger();

-- Deliberate access to encrypted scheduling details is append-only. `detail_id`
-- is an opaque record id; decrypted text never enters this table or audit JSON.
CREATE TABLE IF NOT EXISTS worship_sensitive_detail_access (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  detail_type TEXT NOT NULL CHECK (
    detail_type IN ('accommodation', 'unavailability', 'change_request')
  ),
  detail_id TEXT NOT NULL,
  accessed_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  purpose TEXT NOT NULL CHECK (char_length(trim(purpose)) BETWEEN 2 AND 200),
  accessed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_worship_sensitive_access_department
  ON worship_sensitive_detail_access(department_id, accessed_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_sensitive_access_actor
  ON worship_sensitive_detail_access(accessed_by_user_id, accessed_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_sensitive_access_detail
  ON worship_sensitive_detail_access(detail_type, detail_id, accessed_at DESC);

CREATE OR REPLACE FUNCTION worship_reject_sensitive_access_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Worship sensitive-detail access history is append-only';
END;
$$;
DROP TRIGGER IF EXISTS worship_sensitive_access_append_only
  ON worship_sensitive_detail_access;
CREATE TRIGGER worship_sensitive_access_append_only
BEFORE UPDATE OR DELETE ON worship_sensitive_detail_access
FOR EACH ROW EXECUTE FUNCTION worship_reject_sensitive_access_mutation();

REVOKE ALL ON FUNCTION worship_reset_assignment_response() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_reset_responses_for_service_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_validate_request_resolution_v2() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_validate_role_resource() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_validate_calendar_feed_replacement() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_prune_usage_daily_retention() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_prune_usage_daily_trigger() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_reject_sensitive_access_mutation() FROM PUBLIC;

-- Every new table is server-only, matching the existing Worship boundary.
ALTER TABLE worship_organization_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_department_feature_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_member_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_calendar_feeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_viewer_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_usage_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_sensitive_detail_access ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE worship_organization_settings FROM PUBLIC;
REVOKE ALL ON TABLE worship_department_feature_settings FROM PUBLIC;
REVOKE ALL ON TABLE worship_member_preferences FROM PUBLIC;
REVOKE ALL ON TABLE worship_calendar_feeds FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_viewer_departments FROM PUBLIC;
REVOKE ALL ON TABLE worship_usage_daily FROM PUBLIC;
REVOKE ALL ON TABLE worship_sensitive_detail_access FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE worship_organization_settings FROM anon;
    REVOKE ALL ON TABLE worship_department_feature_settings FROM anon;
    REVOKE ALL ON TABLE worship_member_preferences FROM anon;
    REVOKE ALL ON TABLE worship_calendar_feeds FROM anon;
    REVOKE ALL ON TABLE worship_song_viewer_departments FROM anon;
    REVOKE ALL ON TABLE worship_usage_daily FROM anon;
    REVOKE ALL ON TABLE worship_sensitive_detail_access FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE worship_organization_settings FROM authenticated;
    REVOKE ALL ON TABLE worship_department_feature_settings FROM authenticated;
    REVOKE ALL ON TABLE worship_member_preferences FROM authenticated;
    REVOKE ALL ON TABLE worship_calendar_feeds FROM authenticated;
    REVOKE ALL ON TABLE worship_song_viewer_departments FROM authenticated;
    REVOKE ALL ON TABLE worship_usage_daily FROM authenticated;
    REVOKE ALL ON TABLE worship_sensitive_detail_access FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1033, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
