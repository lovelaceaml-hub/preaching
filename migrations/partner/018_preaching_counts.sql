-- Preaching Companion migration 018
-- Adds append-only preaching counts to shared assignment reports.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_preaching_count_events (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES partner_assignment_reports(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  audience_category TEXT NOT NULL CHECK (
    audience_category IN ('male_adult', 'female_adult', 'young_adult', 'student')
  ),
  audience_segment TEXT NOT NULL,
  delta INTEGER NOT NULL CHECK (delta IN (-1, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (
      audience_category IN ('male_adult', 'female_adult')
      AND audience_segment IN ('20s', '30s', '40s', '50s', '60s', '70s')
    )
    OR
    (
      audience_category = 'young_adult'
      AND audience_segment IN (
        'office_worker_m', 'office_worker_f',
        'university_student_m', 'university_student_f'
      )
    )
    OR
    (
      audience_category = 'student'
      AND audience_segment IN (
        'high_school_m', 'high_school_f',
        'middle_school_m', 'middle_school_f'
      )
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_preaching_count_report
  ON partner_preaching_count_events(
    report_id,
    audience_category,
    audience_segment,
    created_at
  );

CREATE OR REPLACE FUNCTION partner_reject_preaching_count_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Preaching count history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS partner_preaching_counts_append_only
  ON partner_preaching_count_events;
CREATE TRIGGER partner_preaching_counts_append_only
BEFORE UPDATE OR DELETE ON partner_preaching_count_events
FOR EACH ROW EXECUTE FUNCTION partner_reject_preaching_count_mutation();

ALTER TABLE partner_preaching_count_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE partner_preaching_count_events FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_preaching_count_events FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_preaching_count_events FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1018, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
