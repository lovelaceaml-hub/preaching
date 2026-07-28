-- Partner Scheduling migration 011
-- Re-applies server-only access after all launch tables exist and closes
-- confirmation and assignment-time concurrency gaps.

BEGIN;

ALTER TABLE partner_reminder_jobs
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0
    CHECK (attempt_count >= 0),
  ADD COLUMN IF NOT EXISTS last_error_code TEXT;

CREATE INDEX IF NOT EXISTS idx_partner_reminder_jobs_retry
  ON partner_reminder_jobs(status, scheduled_for, attempt_count)
  WHERE status IN ('queued', 'failed');

WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY assignment_member_id, stage
           ORDER BY version DESC, created_at DESC, id DESC
         ) AS position
  FROM partner_assignment_member_confirmations
  WHERE superseded_at IS NULL
)
UPDATE partner_assignment_member_confirmations confirmation
SET superseded_at = CURRENT_TIMESTAMP
FROM ranked
WHERE confirmation.id = ranked.id AND ranked.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_current_assignment_member_confirmation
  ON partner_assignment_member_confirmations(assignment_member_id, stage)
  WHERE superseded_at IS NULL;

CREATE OR REPLACE FUNCTION partner_prevent_assignment_schedule_overlap()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  member RECORD;
BEGIN
  IF NEW.status = 'cancelled' THEN
    RETURN NEW;
  END IF;

  -- Coordinate schedule edits with seat inserts in migration 006 and with
  -- application assignment writers. Sorting prevents multi-member deadlocks.
  FOR member IN
    SELECT DISTINCT changed_member.user_id
    FROM partner_assignment_members changed_member
    WHERE changed_member.assignment_id = NEW.id
      AND changed_member.active = 1
    ORDER BY changed_member.user_id
  LOOP
    PERFORM pg_advisory_xact_lock(
      hashtext('partner-user-authority:' || member.user_id)
    );
  END LOOP;
  PERFORM pg_advisory_xact_lock(
    hashtext('partner-assignment:' || NEW.id)
  );

  IF EXISTS (
    SELECT 1
    FROM partner_assignment_members changed_member
    JOIN partner_assignment_members existing_member
      ON existing_member.user_id = changed_member.user_id
     AND existing_member.active = 1
     AND existing_member.assignment_id <> NEW.id
    JOIN partner_assignments existing_assignment
      ON existing_assignment.id = existing_member.assignment_id
    WHERE changed_member.assignment_id = NEW.id
      AND changed_member.active = 1
      AND existing_assignment.status <> 'cancelled'
      AND existing_assignment.date = NEW.date
      AND existing_assignment.start_time < NEW.end_time
      AND existing_assignment.end_time > NEW.start_time
  ) THEN
    RAISE EXCEPTION 'Assignment schedule change would overlap an active member assignment';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_prevent_assignment_schedule_overlap
  ON partner_assignments;
CREATE TRIGGER trg_partner_prevent_assignment_schedule_overlap
BEFORE UPDATE OF date, start_time, end_time, status
ON partner_assignments
FOR EACH ROW EXECUTE FUNCTION partner_prevent_assignment_schedule_overlap();

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename LIKE 'partner\_%' ESCAPE '\'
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

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1011, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
