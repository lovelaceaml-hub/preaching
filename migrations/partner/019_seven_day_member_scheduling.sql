-- Preaching Companion migration 019
-- Opens Partner availability to seven days, 6 AM–10 PM, and records
-- member-originated assignment review and in-app leader notifications.

BEGIN;

ALTER TABLE partner_availability_templates
  DROP CONSTRAINT IF EXISTS partner_availability_templates_weekday_check;
ALTER TABLE partner_availability_templates
  DROP CONSTRAINT IF EXISTS partner_availability_templates_slot_check;
ALTER TABLE partner_availability_templates
  DROP CONSTRAINT IF EXISTS partner_availability_templates_slot_check1;

ALTER TABLE partner_availability_templates
  ADD CONSTRAINT partner_availability_templates_weekday_v2_check
  CHECK (weekday BETWEEN 1 AND 7);
ALTER TABLE partner_availability_templates
  ADD CONSTRAINT partner_availability_templates_slot_v2_check
  CHECK (slot >= TIME '06:00' AND slot < TIME '22:00');
ALTER TABLE partner_availability_templates
  ADD CONSTRAINT partner_availability_templates_half_hour_v2_check
  CHECK (EXTRACT(MINUTE FROM slot) IN (0, 30) AND EXTRACT(SECOND FROM slot) = 0);

CREATE TABLE IF NOT EXISTS partner_availability_preferences (
  user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id),
  requires_weekly_confirmation BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE partner_assignments
  ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'leader'
    CHECK (origin IN ('leader', 'member'));
ALTER TABLE partner_assignments
  ADD COLUMN IF NOT EXISTS leader_review_status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (leader_review_status IN ('pending', 'confirmed', 'changes_requested', 'cancelled'));
ALTER TABLE partner_assignments
  ADD COLUMN IF NOT EXISTS leader_reviewed_at TIMESTAMPTZ;
ALTER TABLE partner_assignments
  ADD COLUMN IF NOT EXISTS leader_reviewed_by_user_id TEXT REFERENCES partner_profiles(id);

CREATE INDEX IF NOT EXISTS idx_partner_assignment_member_review
  ON partner_assignments(age_group_id, leader_review_status, date, start_time)
  WHERE origin = 'member' AND status <> 'cancelled';

CREATE TABLE IF NOT EXISTS partner_notifications (
  id TEXT PRIMARY KEY,
  recipient_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  notification_type TEXT NOT NULL CHECK (
    notification_type IN (
      'member_assignment_created',
      'member_assignment_changed',
      'member_assignment_cancelled',
      'partner_invited',
      'partner_joined',
      'leader_reviewed'
    )
  ),
  resource_type TEXT NOT NULL CHECK (
    resource_type IN ('assignment', 'partner_invite', 'join_application')
  ),
  resource_id TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TIMESTAMPTZ,
  UNIQUE(recipient_user_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_partner_notifications_recipient
  ON partner_notifications(recipient_user_id, read_at, created_at DESC);

ALTER TABLE partner_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_availability_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_notifications FROM PUBLIC;
REVOKE ALL ON TABLE partner_availability_preferences FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE partner_notifications FROM anon;
    REVOKE ALL ON TABLE partner_availability_preferences FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE partner_notifications FROM authenticated;
    REVOKE ALL ON TABLE partner_availability_preferences FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1019, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
