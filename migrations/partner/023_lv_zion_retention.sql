-- LV Zion shared-app migration 023
-- Adds generic push-delivery bookkeeping and explicit, server-only retention
-- contracts. This migration defines maintenance functions but does not schedule
-- or execute them; production rollout must configure and verify the worker first.

BEGIN;

ALTER TABLE worship_publish_batches
  ALTER COLUMN requested_by_user_id DROP NOT NULL;

ALTER TABLE worship_notifications
  ADD COLUMN IF NOT EXISTS push_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS push_sent_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS worship_push_deliveries (
  notification_id TEXT NOT NULL
    REFERENCES worship_notifications(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL
    REFERENCES worship_push_subscriptions(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  not_before TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  last_error_code TEXT CHECK (
    last_error_code IS NULL OR char_length(last_error_code) <= 80
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id, subscription_id)
);

CREATE INDEX IF NOT EXISTS idx_worship_push_delivery_queue
  ON worship_push_deliveries(state, not_before, attempt_count)
  WHERE state IN ('queued', 'failed', 'sending');
CREATE INDEX IF NOT EXISTS idx_worship_push_delivery_subscription
  ON worship_push_deliveries(subscription_id, state);

-- Song selections may outlive the six-month identifiable schedule window, but
-- this table deliberately has no Presider, roster, assignment, or account ID.
CREATE TABLE IF NOT EXISTS worship_song_usage_history (
  service_date DATE NOT NULL,
  song_key TEXT NOT NULL,
  song_title TEXT NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  generated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (service_date, song_key)
);

CREATE INDEX IF NOT EXISTS idx_worship_song_usage_key
  ON worship_song_usage_history(song_key, service_date DESC);

ALTER TABLE partner_ministry_contacts
  ADD COLUMN IF NOT EXISTS retention_warning_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retention_delete_after TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retention_deferred_until TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_partner_ministry_contact_archive_due
  ON partner_ministry_contacts(last_activity_at)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_partner_ministry_contact_delete_due
  ON partner_ministry_contacts(retention_delete_after)
  WHERE retention_delete_after IS NOT NULL;

-- SQL cannot decrypt contact payloads or safely compute a keyed phone hash.
-- A trusted application worker claims these rows, decrypts only the selected
-- contact, computes HMAC-SHA-256 with the retention key, and marks the row
-- prepared. SQL finalization refuses to erase a DNC phone until that step.
CREATE TABLE IF NOT EXISTS partner_contact_retention_jobs (
  contact_id TEXT PRIMARY KEY
    REFERENCES partner_ministry_contacts(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN (
      'queued', 'processing', 'prepared', 'failed', 'cancelled'
    )),
  not_before TIMESTAMPTZ NOT NULL,
  erase_after TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  claimed_at TIMESTAMPTZ,
  contains_phone BOOLEAN,
  keyed_phone_hash BYTEA CHECK (
    keyed_phone_hash IS NULL OR octet_length(keyed_phone_hash) = 32
  ),
  dnc_snapshot BOOLEAN,
  last_error_code TEXT CHECK (
    last_error_code IS NULL OR char_length(last_error_code) <= 80
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (erase_after >= not_before),
  CHECK (
    state <> 'prepared'
    OR (contains_phone IS NOT NULL AND dnc_snapshot IS NOT NULL)
  ),
  CHECK (
    state <> 'prepared'
    OR NOT (dnc_snapshot AND contains_phone)
    OR keyed_phone_hash IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_contact_retention_queue
  ON partner_contact_retention_jobs(state, not_before, attempt_count)
  WHERE state IN ('queued', 'processing', 'failed');
CREATE INDEX IF NOT EXISTS idx_partner_contact_retention_erase
  ON partner_contact_retention_jobs(erase_after)
  WHERE state = 'prepared';

-- The only durable DNC artifact after contact erasure is a keyed phone hash and
-- its block marker. The hash is not a raw or reversible phone number.
CREATE TABLE IF NOT EXISTS partner_ministry_dnc_blocks (
  keyed_phone_hash BYTEA PRIMARY KEY
    CHECK (octet_length(keyed_phone_hash) = 32),
  block_marker BOOLEAN NOT NULL DEFAULT TRUE CHECK (block_marker),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  source_erased_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Database size is measured locally by PostgreSQL. Function and bandwidth
-- totals are nullable inputs for a credentialed Vercel-side collector; this
-- function never claims it can fetch those provider metrics by itself.
CREATE TABLE IF NOT EXISTS lv_zion_usage_snapshots (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  measured_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  database_bytes BIGINT NOT NULL CHECK (database_bytes >= 0),
  configured_database_budget_bytes BIGINT
    CHECK (configured_database_budget_bytes IS NULL
      OR configured_database_budget_bytes > 0),
  configured_function_budget BIGINT CHECK (
    configured_function_budget IS NULL OR configured_function_budget > 0
  ),
  configured_bandwidth_budget_bytes BIGINT CHECK (
    configured_bandwidth_budget_bytes IS NULL
    OR configured_bandwidth_budget_bytes > 0
  ),
  function_invocations BIGINT CHECK (
    function_invocations IS NULL OR function_invocations >= 0
  ),
  bandwidth_bytes BIGINT CHECK (
    bandwidth_bytes IS NULL OR bandwidth_bytes >= 0
  ),
  threshold_percent SMALLINT CHECK (
    threshold_percent IS NULL OR threshold_percent IN (50, 70, 85)
  ),
  function_threshold_percent SMALLINT CHECK (
    function_threshold_percent IS NULL
    OR function_threshold_percent IN (50, 70, 85)
  ),
  bandwidth_threshold_percent SMALLINT CHECK (
    bandwidth_threshold_percent IS NULL
    OR bandwidth_threshold_percent IN (50, 70, 85)
  ),
  investigate_at_300mb BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_lv_zion_usage_measured
  ON lv_zion_usage_snapshots(measured_at DESC);
CREATE INDEX IF NOT EXISTS idx_lv_zion_usage_threshold
  ON lv_zion_usage_snapshots(
    threshold_percent, function_threshold_percent,
    bandwidth_threshold_percent, measured_at DESC
  )
  WHERE threshold_percent IS NOT NULL
     OR function_threshold_percent IS NOT NULL
     OR bandwidth_threshold_percent IS NOT NULL
     OR investigate_at_300mb;

ALTER TABLE partner_notifications
  DROP CONSTRAINT IF EXISTS partner_notifications_notification_type_check;
ALTER TABLE partner_notifications
  ADD CONSTRAINT partner_notifications_notification_type_check
  CHECK (
    notification_type IN (
      'member_assignment_created',
      'member_assignment_changed',
      'member_assignment_cancelled',
      'partner_invited',
      'partner_joined',
      'leader_reviewed',
      'contact_retention_warning',
      'storage_threshold'
    )
  );

ALTER TABLE partner_notifications
  DROP CONSTRAINT IF EXISTS partner_notifications_resource_type_check;
ALTER TABLE partner_notifications
  ADD CONSTRAINT partner_notifications_resource_type_check
  CHECK (
    resource_type IN (
      'assignment', 'partner_invite', 'join_application', 'ministry_contact',
      'system_usage'
    )
  );

CREATE OR REPLACE FUNCTION worship_reject_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Retention may redact, but never rewrite, the immutable meaning of an old
  -- schedule audit record. All identifying/detail fields must become NULL.
  IF TG_OP = 'UPDATE'
    AND OLD.created_at < CURRENT_TIMESTAMP - INTERVAL '6 months'
    AND NEW.id = OLD.id
    AND NEW.action = OLD.action
    AND NEW.resource_type = OLD.resource_type
    AND NEW.created_at = OLD.created_at
    AND NEW.department_id IS NOT DISTINCT FROM OLD.department_id
    AND NEW.actor_user_id IS NULL
    AND NEW.resource_id IS NULL
    AND NEW.before_json IS NULL
    AND NEW.after_json IS NULL
    AND NEW.reason IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Worship audit history is append-only';
END;
$$;

CREATE OR REPLACE FUNCTION partner_reject_ministry_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- The only allowed deletion is the final, due phase of the contact-retention
  -- contract. Ordinary application writes remain append-only.
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'partner_ministry_events'
    AND EXISTS (
      SELECT 1
        FROM partner_contact_retention_jobs job
        JOIN partner_ministry_contacts contact ON contact.id = job.contact_id
       WHERE job.contact_id = OLD.contact_id
         AND job.state = 'prepared'
         AND job.erase_after <= CURRENT_TIMESTAMP
         AND contact.retention_delete_after <= CURRENT_TIMESTAMP
    ) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'partner_ministry_event_subjects'
    AND EXISTS (
      SELECT 1
        FROM partner_ministry_events event
        JOIN partner_contact_retention_jobs job
          ON job.contact_id = event.contact_id
        JOIN partner_ministry_contacts contact
          ON contact.id = job.contact_id
       WHERE event.id = OLD.event_id
         AND job.state = 'prepared'
         AND job.erase_after <= CURRENT_TIMESTAMP
         AND contact.retention_delete_after <= CURRENT_TIMESTAMP
    ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Ministry event history is append-only';
END;
$$;

CREATE OR REPLACE FUNCTION worship_purge_expired_history(
  retention_cutoff DATE DEFAULT (CURRENT_DATE - INTERVAL '6 months')::DATE
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_service_ids TEXT[];
  target_assignment_ids TEXT[];
  target_publish_batch_ids TEXT[];
  target_song_plan_ids TEXT[];
  target_change_request_ids TEXT[];
  purged_count INTEGER := 0;
BEGIN
  IF retention_cutoff > CURRENT_DATE - INTERVAL '6 months' THEN
    RAISE EXCEPTION 'Worship retention cutoff cannot be newer than six months';
  END IF;

  -- Audit action/category/timestamp remain useful for anonymous reporting.
  -- Actor, resource links, reasons, and JSON snapshots are removed from every
  -- old Worship audit row so roster or service identity cannot survive in an
  -- encrypted backup through a differently named resource type.
  UPDATE worship_audit_events
     SET actor_user_id = NULL,
         resource_id = NULL,
         before_json = NULL,
         after_json = NULL,
         reason = NULL
   WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '6 months'
     AND (
       actor_user_id IS NOT NULL
       OR resource_id IS NOT NULL
       OR before_json IS NOT NULL
       OR after_json IS NOT NULL
       OR reason IS NOT NULL
     );

  UPDATE worship_publish_batches
     SET requested_by_user_id = NULL,
         verified_by_user_id = NULL,
         write_manifest = jsonb_build_object(
           'retained', 'anonymous',
           'state', state,
           'requestedDate', requested_at::DATE
         ),
         error_detail = NULL
   WHERE requested_at < CURRENT_TIMESTAMP - INTERVAL '6 months'
     AND (
       requested_by_user_id IS NOT NULL
       OR verified_by_user_id IS NOT NULL
       OR write_manifest <> '{}'::JSONB
       OR error_detail IS NOT NULL
     );

  SELECT array_agg(service.id ORDER BY service.service_date, service.id)
    INTO target_service_ids
    FROM worship_services service
   WHERE service.service_date < retention_cutoff;

  IF target_service_ids IS NULL THEN
    RETURN 0;
  END IF;

  SELECT array_agg(assignment.id)
    INTO target_assignment_ids
    FROM worship_assignments assignment
   WHERE assignment.service_id = ANY(target_service_ids);

  SELECT array_agg(batch.id)
    INTO target_publish_batch_ids
    FROM worship_publish_batches batch
   WHERE batch.service_id = ANY(target_service_ids);

  SELECT array_agg(plan.id)
    INTO target_song_plan_ids
    FROM worship_song_plans plan
   WHERE plan.service_id = ANY(target_service_ids);

  SELECT array_agg(request.id)
    INTO target_change_request_ids
    FROM worship_change_requests request
   WHERE request.assignment_id = ANY(COALESCE(target_assignment_ids, ARRAY[]::TEXT[]))
      OR request.replacement_assignment_id =
         ANY(COALESCE(target_assignment_ids, ARRAY[]::TEXT[]));

  INSERT INTO worship_assignment_aggregates (
    department_id, duty_role_id, period_start, period_end,
    assignment_count, distinct_anonymous_members, generated_at
  )
  SELECT
    role.department_id,
    assignment.duty_role_id,
    service.service_date,
    service.service_date,
    COUNT(*)::INTEGER,
    COUNT(DISTINCT assignment.roster_entry_id)::INTEGER,
    CURRENT_TIMESTAMP
  FROM worship_assignments assignment
  JOIN worship_services service ON service.id = assignment.service_id
  JOIN worship_duty_roles role ON role.id = assignment.duty_role_id
  WHERE assignment.service_id = ANY(target_service_ids)
    AND assignment.state IN ('published', 'change_requested')
  GROUP BY role.department_id, assignment.duty_role_id, service.service_date
  ON CONFLICT (department_id, duty_role_id, period_start)
  DO UPDATE SET
    period_end = EXCLUDED.period_end,
    assignment_count = EXCLUDED.assignment_count,
    distinct_anonymous_members = EXCLUDED.distinct_anonymous_members,
    generated_at = CURRENT_TIMESTAMP;

  INSERT INTO worship_song_usage_history (
    service_date, song_key, song_title, use_count, generated_at
  )
  SELECT
    service.service_date,
    item.song_key,
    MAX(item.song_title),
    COUNT(*)::INTEGER,
    CURRENT_TIMESTAMP
  FROM worship_song_plan_items item
  JOIN worship_song_plans plan ON plan.id = item.song_plan_id
  JOIN worship_services service ON service.id = plan.service_id
  WHERE service.id = ANY(target_service_ids)
  GROUP BY service.service_date, item.song_key
  ON CONFLICT (service_date, song_key)
  DO UPDATE SET
    song_title = EXCLUDED.song_title,
    use_count = EXCLUDED.use_count,
    generated_at = CURRENT_TIMESTAMP;

  DELETE FROM worship_notifications
   WHERE service_id = ANY(target_service_ids)
      OR assignment_id = ANY(COALESCE(target_assignment_ids, ARRAY[]::TEXT[]));

  DELETE FROM worship_change_requests
   WHERE assignment_id = ANY(COALESCE(target_assignment_ids, ARRAY[]::TEXT[]))
      OR replacement_assignment_id =
         ANY(COALESCE(target_assignment_ids, ARRAY[]::TEXT[]));

  DELETE FROM worship_song_plans
   WHERE service_id = ANY(target_service_ids);

  UPDATE worship_song_plans
     SET presider_assignment_id = NULL,
         updated_at = CURRENT_TIMESTAMP,
         version = version + 1
   WHERE presider_assignment_id =
     ANY(COALESCE(target_assignment_ids, ARRAY[]::TEXT[]));

  UPDATE worship_assignments
     SET replaced_by_assignment_id = NULL,
         updated_at = CURRENT_TIMESTAMP
   WHERE service_id <> ALL(target_service_ids)
     AND replaced_by_assignment_id =
       ANY(COALESCE(target_assignment_ids, ARRAY[]::TEXT[]));

  DELETE FROM worship_assignments
   WHERE service_id = ANY(target_service_ids);

  DELETE FROM worship_unavailability_override_confirmations
   WHERE service_id = ANY(target_service_ids);

  DELETE FROM worship_publish_batches batch
   WHERE batch.requested_at < retention_cutoff::TIMESTAMPTZ
     AND NOT EXISTS (
       SELECT 1 FROM worship_assignments assignment
        WHERE assignment.publish_batch_id = batch.id
     );

  DELETE FROM worship_services
   WHERE id = ANY(target_service_ids);
  GET DIAGNOSTICS purged_count = ROW_COUNT;

  RETURN purged_count;
END;
$$;

CREATE OR REPLACE FUNCTION partner_prepare_contact_retention_notices()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  warned_count INTEGER := 0;
BEGIN
  UPDATE partner_contact_retention_jobs job
     SET state = 'cancelled',
         claimed_at = NULL,
         keyed_phone_hash = NULL,
         updated_at = CURRENT_TIMESTAMP
    FROM partner_ministry_contacts contact
   WHERE contact.id = job.contact_id
     AND contact.retention_warning_at IS NOT NULL
     AND contact.last_activity_at >= contact.retention_warning_at
     AND job.state <> 'cancelled';

  UPDATE partner_ministry_contacts
     SET retention_warning_at = NULL,
         retention_delete_after = NULL,
         retention_deferred_until = NULL,
         archived_at = NULL,
         updated_at = CURRENT_TIMESTAMP
   WHERE retention_warning_at IS NOT NULL
     AND last_activity_at >= retention_warning_at;

  UPDATE partner_ministry_contacts
     SET archived_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
   WHERE archived_at IS NULL
     AND last_activity_at < CURRENT_TIMESTAMP - INTERVAL '12 months';

  WITH warned AS (
    UPDATE partner_ministry_contacts
       SET retention_warning_at = CURRENT_TIMESTAMP,
           retention_delete_after = CURRENT_TIMESTAMP + INTERVAL '30 days',
           updated_at = CURRENT_TIMESTAMP
     WHERE last_activity_at < CURRENT_TIMESTAMP - INTERVAL '24 months'
       AND retention_warning_at IS NULL
       AND (
         retention_deferred_until IS NULL
         OR retention_deferred_until <= CURRENT_TIMESTAMP
       )
    RETURNING id, owner_user_id, retention_delete_after
  ),
  notices AS (
    INSERT INTO partner_notifications (
      id, recipient_user_id, notification_type, resource_type,
      resource_id, dedupe_key, created_at
    )
    SELECT
      'ntf_retention_' || md5(id || retention_delete_after::TEXT),
      owner_user_id,
      'contact_retention_warning',
      'ministry_contact',
      id,
      'contact-retention:' || id || ':' || retention_delete_after::DATE::TEXT,
      CURRENT_TIMESTAMP
    FROM warned
    ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING
    RETURNING resource_id
  )
  INSERT INTO partner_contact_retention_jobs (
    contact_id, state, not_before, erase_after, created_at, updated_at
  )
  SELECT
    warned.id,
    'queued',
    CURRENT_TIMESTAMP,
    warned.retention_delete_after,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  FROM warned
  ON CONFLICT (contact_id)
  DO UPDATE SET
    state = 'queued',
    not_before = EXCLUDED.not_before,
    erase_after = EXCLUDED.erase_after,
    attempt_count = 0,
    claimed_at = NULL,
    contains_phone = NULL,
    keyed_phone_hash = NULL,
    dnc_snapshot = NULL,
    last_error_code = NULL,
    updated_at = CURRENT_TIMESTAMP;

  GET DIAGNOSTICS warned_count = ROW_COUNT;
  RETURN warned_count;
END;
$$;

CREATE OR REPLACE FUNCTION lv_zion_record_usage_snapshot(
  database_budget_bytes BIGINT,
  observed_function_invocations BIGINT,
  function_budget BIGINT,
  observed_bandwidth_bytes BIGINT,
  bandwidth_budget_bytes BIGINT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  observed_database_bytes BIGINT;
  crossed_threshold SMALLINT;
  function_crossed_threshold SMALLINT;
  bandwidth_crossed_threshold SMALLINT;
  investigate_now BOOLEAN;
  snapshot_id BIGINT;
BEGIN
  IF database_budget_bytes IS NULL OR database_budget_bytes <= 0 THEN
    RAISE EXCEPTION 'A positive configured database budget is required';
  END IF;
  IF observed_function_invocations < 0 OR observed_bandwidth_bytes < 0 THEN
    RAISE EXCEPTION 'Usage values cannot be negative';
  END IF;
  IF function_budget <= 0 OR bandwidth_budget_bytes <= 0 THEN
    RAISE EXCEPTION 'Configured provider budgets must be positive';
  END IF;

  observed_database_bytes := pg_database_size(current_database());
  crossed_threshold := CASE
    WHEN observed_database_bytes * 100 >= database_budget_bytes * 85 THEN 85
    WHEN observed_database_bytes * 100 >= database_budget_bytes * 70 THEN 70
    WHEN observed_database_bytes * 100 >= database_budget_bytes * 50 THEN 50
    ELSE NULL
  END;
  investigate_now := observed_database_bytes >= 300 * 1024 * 1024;
  function_crossed_threshold := CASE
    WHEN observed_function_invocations IS NULL OR function_budget IS NULL THEN NULL
    WHEN observed_function_invocations * 100 >= function_budget * 85 THEN 85
    WHEN observed_function_invocations * 100 >= function_budget * 70 THEN 70
    WHEN observed_function_invocations * 100 >= function_budget * 50 THEN 50
    ELSE NULL
  END;
  bandwidth_crossed_threshold := CASE
    WHEN observed_bandwidth_bytes IS NULL OR bandwidth_budget_bytes IS NULL THEN NULL
    WHEN observed_bandwidth_bytes * 100 >= bandwidth_budget_bytes * 85 THEN 85
    WHEN observed_bandwidth_bytes * 100 >= bandwidth_budget_bytes * 70 THEN 70
    WHEN observed_bandwidth_bytes * 100 >= bandwidth_budget_bytes * 50 THEN 50
    ELSE NULL
  END;

  INSERT INTO lv_zion_usage_snapshots (
    measured_at, database_bytes, configured_database_budget_bytes,
    function_invocations, configured_function_budget,
    bandwidth_bytes, configured_bandwidth_budget_bytes,
    threshold_percent, function_threshold_percent,
    bandwidth_threshold_percent, investigate_at_300mb
  )
  VALUES (
    CURRENT_TIMESTAMP, observed_database_bytes, database_budget_bytes,
    observed_function_invocations, function_budget,
    observed_bandwidth_bytes, bandwidth_budget_bytes,
    crossed_threshold, function_crossed_threshold,
    bandwidth_crossed_threshold, investigate_now
  )
  RETURNING id INTO snapshot_id;

  IF crossed_threshold IS NOT NULL
    OR function_crossed_threshold IS NOT NULL
    OR bandwidth_crossed_threshold IS NOT NULL
    OR investigate_now THEN
    INSERT INTO partner_notifications (
      id, recipient_user_id, notification_type, resource_type,
      resource_id, dedupe_key, created_at
    )
    SELECT
      'ntf_usage_' || md5(profile.id || ':' || alert.alert_key),
      profile.id,
      'storage_threshold',
      'system_usage',
      snapshot_id::TEXT,
      'usage-threshold:' || alert.alert_key,
      CURRENT_TIMESTAMP
    FROM partner_profiles profile
    CROSS JOIN LATERAL (
      SELECT 'database-' || crossed_threshold::TEXT AS alert_key
       WHERE crossed_threshold IS NOT NULL
      UNION ALL
      SELECT 'functions-' || function_crossed_threshold::TEXT
       WHERE function_crossed_threshold IS NOT NULL
      UNION ALL
      SELECT 'bandwidth-' || bandwidth_crossed_threshold::TEXT
       WHERE bandwidth_crossed_threshold IS NOT NULL
      UNION ALL
      SELECT 'database-investigate-300mb'
       WHERE investigate_now
    ) alert
    WHERE profile.active = 1
      AND (
        EXISTS (
          SELECT 1
            FROM partner_global_role_appointments appointment
           WHERE appointment.user_id = profile.id
             AND appointment.role = 'app_admin'
             AND appointment.ended_at IS NULL
        )
        OR EXISTS (
          SELECT 1
            FROM partner_memberships membership
           WHERE membership.user_id = profile.id
             AND membership.role = 'app_admin'
             AND membership.active = 1
        )
      )
    ON CONFLICT (recipient_user_id, dedupe_key) DO NOTHING;
  END IF;

  RETURN snapshot_id;
END;
$$;

CREATE OR REPLACE FUNCTION partner_claim_contact_retention_jobs(
  maximum_jobs INTEGER DEFAULT 25
)
RETURNS TABLE (
  contact_id TEXT,
  contact_status TEXT,
  encrypted_payload BYTEA,
  encryption_iv BYTEA,
  encryption_auth_tag BYTEA,
  encryption_key_version INTEGER
)
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH candidates AS (
    SELECT job.contact_id
      FROM partner_contact_retention_jobs job
     WHERE (
       job.state IN ('queued', 'failed')
       AND job.not_before <= CURRENT_TIMESTAMP
       AND job.attempt_count < 5
     ) OR (
       job.state = 'processing'
       AND job.claimed_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes'
       AND job.attempt_count < 5
     )
     ORDER BY job.not_before, job.contact_id
     LIMIT LEAST(GREATEST(maximum_jobs, 1), 100)
     FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE partner_contact_retention_jobs job
       SET state = 'processing',
           attempt_count = attempt_count + 1,
           claimed_at = CURRENT_TIMESTAMP,
           last_error_code = NULL,
           updated_at = CURRENT_TIMESTAMP
      FROM candidates
     WHERE job.contact_id = candidates.contact_id
    RETURNING job.contact_id
  )
  SELECT
    contact.id,
    contact.status,
    contact.encrypted_payload,
    contact.encryption_iv,
    contact.encryption_auth_tag,
    contact.encryption_key_version
  FROM claimed
  JOIN partner_ministry_contacts contact ON contact.id = claimed.contact_id;
$$;

CREATE OR REPLACE FUNCTION partner_mark_contact_retention_prepared(
  target_contact_id TEXT,
  payload_contains_phone BOOLEAN,
  phone_hmac_sha256 BYTEA
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  current_status TEXT;
BEGIN
  SELECT contact.status
    INTO current_status
    FROM partner_ministry_contacts contact
   WHERE contact.id = target_contact_id;

  IF current_status IS NULL THEN
    RAISE EXCEPTION 'Contact retention target was not found';
  END IF;
  IF payload_contains_phone
    AND current_status = 'dnc'
    AND (
      phone_hmac_sha256 IS NULL
      OR octet_length(phone_hmac_sha256) <> 32
    ) THEN
    RAISE EXCEPTION 'A DNC phone requires a 32-byte keyed hash before erasure';
  END IF;

  UPDATE partner_contact_retention_jobs
     SET state = 'prepared',
         contains_phone = payload_contains_phone,
         keyed_phone_hash = CASE
           WHEN current_status = 'dnc' AND payload_contains_phone
             THEN phone_hmac_sha256
           ELSE NULL
         END,
         dnc_snapshot = current_status = 'dnc',
         claimed_at = NULL,
         last_error_code = NULL,
         updated_at = CURRENT_TIMESTAMP
   WHERE contact_id = target_contact_id
     AND state = 'processing';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact retention job is not claimed';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION partner_fail_contact_retention_job(
  target_contact_id TEXT,
  safe_error_code TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE partner_contact_retention_jobs
     SET state = 'failed',
         not_before = CURRENT_TIMESTAMP
           + (INTERVAL '5 minutes' * LEAST(GREATEST(attempt_count, 1), 5)),
         claimed_at = NULL,
         last_error_code = left(
           regexp_replace(COALESCE(safe_error_code, 'worker_failed'), '[^a-zA-Z0-9_-]', '', 'g'),
           80
         ),
         updated_at = CURRENT_TIMESTAMP
   WHERE contact_id = target_contact_id
     AND state = 'processing';
END;
$$;

CREATE OR REPLACE FUNCTION partner_defer_contact_retention(
  target_contact_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE partner_ministry_contacts
     SET retention_warning_at = NULL,
         retention_delete_after = NULL,
         retention_deferred_until = CURRENT_TIMESTAMP + INTERVAL '12 months',
         updated_at = CURRENT_TIMESTAMP
   WHERE id = target_contact_id;

  UPDATE partner_contact_retention_jobs
     SET state = 'cancelled',
         claimed_at = NULL,
         keyed_phone_hash = NULL,
         updated_at = CURRENT_TIMESTAMP
   WHERE contact_id = target_contact_id;

  UPDATE partner_notifications
     SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
   WHERE notification_type = 'contact_retention_warning'
     AND resource_type = 'ministry_contact'
     AND resource_id = target_contact_id;
END;
$$;

CREATE OR REPLACE FUNCTION partner_finalize_contact_retention(
  maximum_contacts INTEGER DEFAULT 50
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_contact_ids TEXT[];
  target_event_ids TEXT[];
  erased_count INTEGER := 0;
BEGIN
  SELECT array_agg(candidate.contact_id)
    INTO target_contact_ids
    FROM (
      SELECT job.contact_id
        FROM partner_contact_retention_jobs job
        JOIN partner_ministry_contacts contact ON contact.id = job.contact_id
       WHERE job.state = 'prepared'
         AND job.erase_after <= CURRENT_TIMESTAMP
         AND contact.retention_delete_after <= CURRENT_TIMESTAMP
         AND contact.last_activity_at < contact.retention_warning_at
         AND (contact.status = 'dnc') = job.dnc_snapshot
       ORDER BY job.erase_after, job.contact_id
       LIMIT LEAST(GREATEST(maximum_contacts, 1), 200)
       FOR UPDATE OF job SKIP LOCKED
    ) candidate;

  IF target_contact_ids IS NULL THEN
    RETURN 0;
  END IF;

  INSERT INTO partner_ministry_dnc_blocks (
    keyed_phone_hash, block_marker, created_at, source_erased_at
  )
  SELECT
    job.keyed_phone_hash,
    TRUE,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  FROM partner_contact_retention_jobs job
  WHERE job.contact_id = ANY(target_contact_ids)
    AND job.dnc_snapshot
    AND job.keyed_phone_hash IS NOT NULL
  ON CONFLICT (keyed_phone_hash)
  DO UPDATE SET block_marker = TRUE;

  SELECT array_agg(event.id)
    INTO target_event_ids
    FROM partner_ministry_events event
   WHERE event.contact_id = ANY(target_contact_ids);

  DELETE FROM partner_ministry_event_subjects
   WHERE event_id = ANY(COALESCE(target_event_ids, ARRAY[]::TEXT[]));

  DELETE FROM partner_assignment_report_contacts
   WHERE contact_id = ANY(target_contact_ids);

  DELETE FROM partner_ministry_contact_collaborators
   WHERE contact_id = ANY(target_contact_ids);

  DELETE FROM partner_ministry_events
   WHERE contact_id = ANY(target_contact_ids);

  DELETE FROM partner_notifications
   WHERE resource_type = 'ministry_contact'
     AND resource_id = ANY(target_contact_ids);

  DELETE FROM partner_ministry_contacts
   WHERE id = ANY(target_contact_ids);
  GET DIAGNOSTICS erased_count = ROW_COUNT;

  RETURN erased_count;
END;
$$;

CREATE OR REPLACE FUNCTION lv_zion_cleanup_expired_records()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  removed_mutations INTEGER := 0;
  removed_sessions INTEGER := 0;
  removed_partner_invitations INTEGER := 0;
  removed_worship_invitations INTEGER := 0;
  removed_reminder_jobs INTEGER := 0;
  removed_push_rows INTEGER := 0;
BEGIN
  DELETE FROM partner_mutation_requests
   WHERE expires_at <= CURRENT_TIMESTAMP;
  GET DIAGNOSTICS removed_mutations = ROW_COUNT;

  DELETE FROM partner_webauthn_challenges
   WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day';
  DELETE FROM partner_restricted_enrollment_sessions
   WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day';
  DELETE FROM partner_auth_bootstrap_state
   WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day';
  DELETE FROM partner_auth_rate_buckets
   WHERE window_expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day'
     AND COALESCE(blocked_until, window_expires_at)
       < CURRENT_TIMESTAMP - INTERVAL '1 day';
  DELETE FROM partner_auth_attempts
   WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '90 days';

  UPDATE partner_recovery_tokens recovery
     SET consumed_session_id = NULL
   WHERE consumed_session_id IN (
     SELECT session.id
       FROM partner_sessions session
      WHERE COALESCE(
        session.absolute_expires_at,
        session.idle_expires_at,
        session.expires_at::TIMESTAMPTZ
      ) < CURRENT_TIMESTAMP - INTERVAL '30 days'
         OR session.revoked_at::TIMESTAMPTZ
            < CURRENT_TIMESTAMP - INTERVAL '30 days'
   );
  UPDATE partner_webauthn_challenges challenge
     SET session_id = NULL
   WHERE session_id IN (
     SELECT session.id
       FROM partner_sessions session
      WHERE COALESCE(
        session.absolute_expires_at,
        session.idle_expires_at,
        session.expires_at::TIMESTAMPTZ
      ) < CURRENT_TIMESTAMP - INTERVAL '30 days'
         OR session.revoked_at::TIMESTAMPTZ
            < CURRENT_TIMESTAMP - INTERVAL '30 days'
   );
  UPDATE partner_sessions current_session
     SET replaced_by_session_id = NULL
   WHERE replaced_by_session_id IN (
     SELECT stale.id
       FROM partner_sessions stale
      WHERE COALESCE(
        stale.absolute_expires_at,
        stale.idle_expires_at,
        stale.expires_at::TIMESTAMPTZ
      ) < CURRENT_TIMESTAMP - INTERVAL '30 days'
         OR stale.revoked_at::TIMESTAMPTZ
            < CURRENT_TIMESTAMP - INTERVAL '30 days'
   );
  DELETE FROM partner_sessions
   WHERE COALESCE(
     absolute_expires_at,
     idle_expires_at,
     expires_at::TIMESTAMPTZ
   ) < CURRENT_TIMESTAMP - INTERVAL '30 days'
      OR revoked_at::TIMESTAMPTZ
         < CURRENT_TIMESTAMP - INTERVAL '30 days';
  GET DIAGNOSTICS removed_sessions = ROW_COUNT;

  DELETE FROM partner_share_events share
   WHERE share.invitation_id IN (
     SELECT invitation.id
       FROM partner_invitations invitation
      WHERE invitation.expires_at::TIMESTAMPTZ
              < CURRENT_TIMESTAMP - INTERVAL '30 days'
        AND (
          invitation.accepted_at IS NOT NULL
          OR invitation.revoked_at IS NOT NULL
          OR invitation.expires_at::TIMESTAMPTZ < CURRENT_TIMESTAMP
        )
   );
  DELETE FROM partner_restricted_enrollment_sessions enrollment
   WHERE enrollment.invitation_id IN (
     SELECT invitation.id
       FROM partner_invitations invitation
      WHERE invitation.expires_at::TIMESTAMPTZ
              < CURRENT_TIMESTAMP - INTERVAL '30 days'
   );
  DELETE FROM partner_invitation_contacts contact
   WHERE contact.invitation_id IN (
     SELECT invitation.id
       FROM partner_invitations invitation
      WHERE invitation.expires_at::TIMESTAMPTZ
              < CURRENT_TIMESTAMP - INTERVAL '30 days'
   );
  DELETE FROM partner_invitations
   WHERE expires_at::TIMESTAMPTZ < CURRENT_TIMESTAMP - INTERVAL '30 days';
  GET DIAGNOSTICS removed_partner_invitations = ROW_COUNT;

  DELETE FROM worship_invitations
   WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '30 days';
  GET DIAGNOSTICS removed_worship_invitations = ROW_COUNT;

  DELETE FROM partner_reminder_deliveries delivery
   WHERE delivery.reminder_job_id IN (
     SELECT job.id
       FROM partner_reminder_jobs job
      WHERE job.status IN ('sent', 'cancelled', 'failed')
        AND job.updated_at < CURRENT_TIMESTAMP - INTERVAL '30 days'
   );
  DELETE FROM partner_reminder_jobs
   WHERE status IN ('sent', 'cancelled', 'failed')
     AND updated_at < CURRENT_TIMESTAMP - INTERVAL '30 days';
  GET DIAGNOSTICS removed_reminder_jobs = ROW_COUNT;

  DELETE FROM worship_push_deliveries
   WHERE state IN ('sent', 'skipped')
     AND updated_at < CURRENT_TIMESTAMP - INTERVAL '30 days';
  DELETE FROM worship_push_subscriptions
   WHERE revoked_at < CURRENT_TIMESTAMP - INTERVAL '30 days';
  GET DIAGNOSTICS removed_push_rows = ROW_COUNT;
  DELETE FROM worship_notifications
   WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '6 months'
     AND push_state IN ('not_requested', 'sent', 'failed');

  DELETE FROM worship_publish_batches batch
   WHERE batch.state IN ('failed', 'superseded')
     AND batch.requested_at < CURRENT_TIMESTAMP - INTERVAL '30 days'
     AND NOT EXISTS (
       SELECT 1 FROM worship_assignments assignment
        WHERE assignment.publish_batch_id = batch.id
     );
  DELETE FROM partner_notifications
   WHERE read_at < CURRENT_TIMESTAMP - INTERVAL '6 months';
  DELETE FROM lv_zion_usage_snapshots
   WHERE measured_at < CURRENT_TIMESTAMP - INTERVAL '13 months';

  RETURN jsonb_build_object(
    'mutations', removed_mutations,
    'sessions', removed_sessions,
    'partnerInvitations', removed_partner_invitations,
    'worshipInvitations', removed_worship_invitations,
    'reminderJobs', removed_reminder_jobs,
    'pushSubscriptions', removed_push_rows
  );
END;
$$;

ALTER TABLE worship_push_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_usage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_contact_retention_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_ministry_dnc_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE lv_zion_usage_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  worship_push_deliveries,
  worship_song_usage_history,
  partner_contact_retention_jobs,
  partner_ministry_dnc_blocks,
  lv_zion_usage_snapshots
FROM PUBLIC;

REVOKE ALL ON FUNCTION public.worship_reject_audit_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_reject_ministry_event_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_purge_expired_history(DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_prepare_contact_retention_notices() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lv_zion_record_usage_snapshot(BIGINT, BIGINT, BIGINT, BIGINT, BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_claim_contact_retention_jobs(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_mark_contact_retention_prepared(TEXT, BOOLEAN, BYTEA) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_fail_contact_retention_job(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_defer_contact_retention(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_finalize_contact_retention(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lv_zion_cleanup_expired_records() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE
      worship_push_deliveries,
      worship_song_usage_history,
      partner_contact_retention_jobs,
      partner_ministry_dnc_blocks,
      lv_zion_usage_snapshots
    FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE
      worship_push_deliveries,
      worship_song_usage_history,
      partner_contact_retention_jobs,
      partner_ministry_dnc_blocks,
      lv_zion_usage_snapshots
    FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1023, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
