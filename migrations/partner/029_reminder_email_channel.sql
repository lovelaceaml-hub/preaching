-- LV Zion migration 029 — reminders may also be delivered by email
--
-- Section 6 of the launch-completion plan turns duty/companion reminders on.
-- They were built SMS-only against Twilio, whose toll-free verification is a
-- release gate that has never been cleared. Members now have verified account
-- email addresses (migration 027), and Brevo already carries the sign-in mail,
-- so email becomes the primary channel and SMS stays as the path it always was
-- for members who verified a phone and consented to texts.
--
-- The change is deliberately small. There is NO channel column on
-- partner_reminder_jobs: a job says who to remind and why, and the channel is
-- resolved at send time from what the member actually has (see
-- resolveReminderChannel in src/lib/partner/texting.ts). That keeps one job per
-- person per event no matter how they are reached, so the existing idempotency
-- keys stay correct and a member who adds a phone tomorrow does not receive
-- yesterday's reminder twice.
--
-- Two things do change:
--
--   1. partner_reminder_deliveries.provider accepts 'brevo'. Every attempt is
--      still one delivery row with a unique idempotency key, which is what makes
--      an ambiguous send recoverable rather than repeatable.
--
--   2. partner_reminder_jobs.contact_preference_id may now be NULL for real.
--      It was already nullable, but every query INNER JOINed through it, so an
--      email-only member could neither be queued nor claimed. Nothing in the
--      schema enforced that join; the queries did, and they are what changed.
--
-- A Brevo send has no provider message id and no delivery webhook — the API
-- answers accepted-or-not and that is the whole story. The existing
-- UNIQUE (provider, provider_message_id) tolerates that: Postgres allows any
-- number of NULLs in a unique index, so email rows never collide.

BEGIN;

ALTER TABLE partner_reminder_deliveries
  DROP CONSTRAINT IF EXISTS partner_reminder_deliveries_provider_check;

ALTER TABLE partner_reminder_deliveries
  ADD CONSTRAINT partner_reminder_deliveries_provider_check
  CHECK (provider IN ('twilio', 'brevo'));

-- Email jobs are found by user, not by contact preference. The existing queue
-- index covers (status, scheduled_for); this one keeps the per-recipient lookup
-- cheap when the contact-preference join is gone.
CREATE INDEX IF NOT EXISTS idx_partner_reminder_jobs_email_queue
  ON partner_reminder_jobs(scheduled_for)
  WHERE contact_preference_id IS NULL AND status IN ('queued', 'processing');

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1029, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
