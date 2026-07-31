-- LV Zion shared-app migration 025
-- Binds unavailable-duty exceptions to coordinator requests and enforces
-- same-service double-duty protection across department roster records.

BEGIN;

CREATE TABLE IF NOT EXISTS worship_unavailability_override_requests (
  id TEXT PRIMARY KEY,
  roster_entry_id TEXT NOT NULL
    REFERENCES worship_roster_entries(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL
    REFERENCES worship_services(id) ON DELETE CASCADE,
  duty_role_id TEXT NOT NULL
    REFERENCES worship_duty_roles(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 20),
  requested_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'confirmed', 'cancelled', 'expired')),
  confirmation_id TEXT
    REFERENCES worship_unavailability_override_confirmations(id)
    ON DELETE CASCADE,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmed_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  CHECK (
    (state = 'confirmed' AND confirmation_id IS NOT NULL
      AND confirmed_at IS NOT NULL)
    OR state <> 'confirmed'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_pending_override_request
  ON worship_unavailability_override_requests
    (roster_entry_id, service_id, duty_role_id, position)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_worship_override_request_roster
  ON worship_unavailability_override_requests(roster_entry_id, state, requested_at);
CREATE INDEX IF NOT EXISTS idx_worship_override_request_service
  ON worship_unavailability_override_requests(service_id, state);
CREATE INDEX IF NOT EXISTS idx_worship_override_request_role
  ON worship_unavailability_override_requests(duty_role_id);
CREATE INDEX IF NOT EXISTS idx_worship_override_request_requested_by
  ON worship_unavailability_override_requests(requested_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_override_request_confirmation
  ON worship_unavailability_override_requests(confirmation_id)
  WHERE confirmation_id IS NOT NULL;

ALTER TABLE worship_unavailability_override_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE worship_unavailability_override_requests FROM PUBLIC;

ALTER TABLE worship_notifications
  DROP CONSTRAINT IF EXISTS worship_notifications_notification_type_check;
ALTER TABLE worship_notifications
  ADD CONSTRAINT worship_notifications_notification_type_check CHECK (
    notification_type IN (
      'assignment_published', 'assignment_changed', 'assignment_acknowledged',
      'change_requested', 'change_resolved', 'song_plan_finalized',
      'song_plan_reopened', 'roster_confirmation_required', 'invitation',
      'availability_exception_requested'
    )
  );

CREATE OR REPLACE FUNCTION worship_validate_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  candidate_role worship_duty_roles%ROWTYPE;
  candidate_roster worship_roster_entries%ROWTYPE;
  candidate_service worship_services%ROWTYPE;
  candidate_batch worship_publish_batches%ROWTYPE;
  override_confirmation worship_unavailability_override_confirmations%ROWTYPE;
BEGIN
  IF NEW.state IN ('replaced', 'cancelled') THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('worship-roster:' || NEW.roster_entry_id));
  PERFORM pg_advisory_xact_lock(hashtext('worship-service:' || NEW.service_id));

  SELECT * INTO candidate_role FROM worship_duty_roles WHERE id = NEW.duty_role_id;
  SELECT * INTO candidate_roster FROM worship_roster_entries WHERE id = NEW.roster_entry_id;
  SELECT * INTO candidate_service FROM worship_services WHERE id = NEW.service_id;

  IF candidate_roster.user_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      hashtext('worship-user:' || candidate_roster.user_id)
    );
  END IF;

  IF candidate_role.archived_at IS NOT NULL
    OR candidate_roster.archived_at IS NOT NULL
    OR NOT candidate_roster.active
    OR candidate_role.department_id <> candidate_roster.department_id THEN
    RAISE EXCEPTION 'Worship assignment must use an active roster member and role in the same department';
  END IF;
  IF candidate_service.state = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled worship services cannot receive assignments';
  END IF;

  IF NEW.publish_batch_id IS NOT NULL THEN
    SELECT * INTO candidate_batch
      FROM worship_publish_batches
     WHERE id = NEW.publish_batch_id;
    IF NOT FOUND
      OR candidate_batch.department_id <> candidate_role.department_id
      OR (
        candidate_batch.service_id IS NOT NULL
        AND candidate_batch.service_id <> NEW.service_id
      ) THEN
      RAISE EXCEPTION 'Worship publish batch must own the assignment department and service';
    END IF;
  END IF;
  IF NEW.state = 'published'
    AND (
      NEW.publish_batch_id IS NULL
      OR candidate_batch.state <> 'verified'
    ) THEN
    RAISE EXCEPTION 'Published worship assignments require a verified Sheet publish batch';
  END IF;
  IF NEW.position > candidate_role.positions_per_service THEN
    RAISE EXCEPTION 'Worship assignment position exceeds the role capacity';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM worship_unavailability blocked
     WHERE blocked.roster_entry_id = NEW.roster_entry_id
       AND blocked.revoked_at IS NULL
       AND blocked.starts_at <
         ((candidate_service.service_date::TEXT || ' ' ||
           candidate_service.local_start_time::TEXT)::TIMESTAMP
           AT TIME ZONE candidate_service.timezone)
         + candidate_service.duration_minutes * INTERVAL '1 minute'
       AND blocked.ends_at >
         ((candidate_service.service_date::TEXT || ' ' ||
           candidate_service.local_start_time::TEXT)::TIMESTAMP
           AT TIME ZONE candidate_service.timezone)
  ) AND NEW.availability_override_confirmation_id IS NULL THEN
    RAISE EXCEPTION 'Unavailable worship member requires recorded member confirmation';
  END IF;
  IF NEW.availability_override_confirmation_id IS NOT NULL THEN
    SELECT * INTO override_confirmation
      FROM worship_unavailability_override_confirmations
     WHERE id = NEW.availability_override_confirmation_id;
    IF NOT FOUND
      OR override_confirmation.revoked_at IS NOT NULL
      OR override_confirmation.roster_entry_id <> NEW.roster_entry_id
      OR override_confirmation.service_id <> NEW.service_id
      OR override_confirmation.duty_role_id <> NEW.duty_role_id
      OR override_confirmation.position <> NEW.position
      OR candidate_roster.user_id IS NULL
      OR override_confirmation.confirmed_by_user_id
        IS DISTINCT FROM candidate_roster.user_id THEN
      RAISE EXCEPTION 'Availability override confirmation does not match this exact assignment';
    END IF;
    NEW.availability_override_confirmed_at := override_confirmation.confirmed_at;
    NEW.availability_override_confirmed_by_user_id :=
      override_confirmation.confirmed_by_user_id;
  ELSE
    NEW.availability_override_confirmed_at := NULL;
    NEW.availability_override_confirmed_by_user_id := NULL;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM worship_assignments existing
      JOIN worship_roster_entries existing_roster
        ON existing_roster.id = existing.roster_entry_id
     WHERE existing.service_id = NEW.service_id
       AND existing.id <> NEW.id
       AND existing.state NOT IN ('replaced', 'cancelled')
       AND (
         existing.roster_entry_id = NEW.roster_entry_id
         OR (
           candidate_roster.user_id IS NOT NULL
           AND existing_roster.user_id = candidate_roster.user_id
         )
       )
       AND NOT (
         existing.state = 'change_requested'
         AND existing.duty_role_id = NEW.duty_role_id
         AND existing.position = NEW.position
       )
       AND NOT EXISTS (
         SELECT 1
           FROM worship_compatible_role_pairs compatible
          WHERE compatible.first_role_id =
                  LEAST(existing.duty_role_id, NEW.duty_role_id)
            AND compatible.second_role_id =
                  GREATEST(existing.duty_role_id, NEW.duty_role_id)
       )
       AND existing.double_duty_override_reason IS NULL
  ) AND NEW.double_duty_override_reason IS NULL THEN
    RAISE EXCEPTION 'Double duty is blocked unless the role pair is compatible or an override reason is recorded';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.worship_validate_assignment() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE worship_unavailability_override_requests FROM anon;
    REVOKE ALL ON FUNCTION public.worship_validate_assignment() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE worship_unavailability_override_requests FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_validate_assignment() FROM authenticated;
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1025, CURRENT_TIMESTAMP)
ON CONFLICT (version) DO NOTHING;

COMMIT;
