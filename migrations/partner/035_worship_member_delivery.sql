-- Worship Duty Section 4: member-controlled delivery categories and timed reminders.
-- Backward compatible: existing rows remain valid and no preference is enabled silently.

BEGIN;

ALTER TABLE worship_notifications
  DROP CONSTRAINT IF EXISTS worship_notifications_notification_type_check;
ALTER TABLE worship_notifications
  ADD CONSTRAINT worship_notifications_notification_type_check CHECK (
    notification_type IN (
      'assignment_published', 'assignment_changed', 'assignment_acknowledged',
      'change_requested', 'change_resolved', 'change_request_update',
      'department_change_request', 'duty_reminder', 'test_alert',
      'song_plan_finalized', 'song_plan_reopened',
      'roster_confirmation_required', 'invitation',
      'availability_exception_requested'
    )
  );

CREATE INDEX IF NOT EXISTS idx_worship_member_reminder_preferences
  ON worship_member_preferences(user_id)
  WHERE alerts_enabled = TRUE AND timed_reminders_enabled = TRUE;

ALTER TABLE worship_unavailability
  DROP CONSTRAINT IF EXISTS worship_unavailability_recurrence_check,
  ADD CONSTRAINT worship_unavailability_recurrence_check CHECK (
    (recurrence = 'none' AND recurrence_ends_on IS NULL)
    OR
    (recurrence = 'weekly' AND recurrence_ends_on IS NOT NULL
      AND recurrence_ends_on >=
        (starts_at AT TIME ZONE 'America/Los_Angeles')::DATE)
  );

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1035, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
