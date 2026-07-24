-- Partner Scheduling migration 005
-- Adds weekly templates, location workflow history, staged confirmations,
-- encrypted contact preferences, reminders, and capacity-warning overrides.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_availability_template_revisions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  version BIGINT NOT NULL CHECK (version > 0),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  recorded_method TEXT NOT NULL CHECK (
    recorded_method IN ('self_service', 'verbal', 'phone', 'in_person', 'admin_correction')
  ),
  recorded_reason TEXT,
  before_state JSONB NOT NULL DEFAULT '{}'::JSONB,
  after_state JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (recorded_reason IS NULL OR char_length(recorded_reason) BETWEEN 1 AND 500),
  UNIQUE (user_id, version)
);

CREATE INDEX IF NOT EXISTS idx_partner_availability_template_revisions_scope
  ON partner_availability_template_revisions(age_group_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS partner_availability_templates (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  revision_id TEXT NOT NULL REFERENCES partner_availability_template_revisions(id),
  revision_version BIGINT NOT NULL CHECK (revision_version > 0),
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 4),
  slot TIME NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('available', 'unavailable', 'unsure')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, weekday, slot),
  CHECK (slot >= TIME '16:00' AND slot < TIME '20:00'),
  CHECK (EXTRACT(MINUTE FROM slot) IN (0, 30) AND EXTRACT(SECOND FROM slot) = 0)
);

CREATE INDEX IF NOT EXISTS idx_partner_availability_templates_scope
  ON partner_availability_templates(age_group_id, user_id, weekday, slot);

CREATE TABLE IF NOT EXISTS partner_availability_template_confirmations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  week_start DATE NOT NULL,
  template_revision_id TEXT NOT NULL REFERENCES partner_availability_template_revisions(id),
  template_revision_version BIGINT NOT NULL CHECK (template_revision_version > 0),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  recorded_method TEXT NOT NULL CHECK (
    recorded_method IN ('self_service', 'verbal', 'phone', 'in_person', 'admin_correction')
  ),
  before_state JSONB NOT NULL DEFAULT '{}'::JSONB,
  after_state JSONB NOT NULL,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, week_start),
  CHECK (EXTRACT(ISODOW FROM week_start) = 1)
);

CREATE INDEX IF NOT EXISTS idx_partner_availability_template_confirmations_scope
  ON partner_availability_template_confirmations(age_group_id, week_start);

CREATE TABLE IF NOT EXISTS partner_member_location_favorites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at TIMESTAMPTZ,
  removed_by_user_id TEXT REFERENCES partner_profiles(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_location_favorite
  ON partner_member_location_favorites(user_id, location_id)
  WHERE removed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_location_favorites_location
  ON partner_member_location_favorites(location_id) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_location_requests (
  id TEXT PRIMARY KEY,
  requested_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  requested_location_id INTEGER REFERENCES locations(id),
  requested_location_label TEXT,
  request_reason TEXT NOT NULL CHECK (char_length(request_reason) BETWEEN 2 AND 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  reviewed_by_user_id TEXT REFERENCES partner_profiles(id),
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT,
  approved_location_id INTEGER REFERENCES locations(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (requested_location_id IS NOT NULL OR requested_location_label IS NOT NULL),
  CHECK (review_reason IS NULL OR char_length(review_reason) BETWEEN 2 AND 500),
  CHECK (
    (status = 'pending' AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL)
    OR (status IN ('approved', 'declined') AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL)
    OR status = 'withdrawn'
  ),
  CHECK (status <> 'approved' OR approved_location_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_partner_location_requests_requester
  ON partner_location_requests(requested_by_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_location_requests_scope_status
  ON partner_location_requests(age_group_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_location_requests_requested_location
  ON partner_location_requests(requested_location_id) WHERE requested_location_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_partner_location_requests_approved_location
  ON partner_location_requests(approved_location_id) WHERE approved_location_id IS NOT NULL;

ALTER TABLE partner_assignments
  ADD COLUMN IF NOT EXISTS location_change_version BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS partner_assignment_location_changes (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES partner_assignments(id),
  change_version BIGINT NOT NULL CHECK (change_version > 0),
  previous_location_id INTEGER REFERENCES locations(id),
  next_location_id INTEGER REFERENCES locations(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 2 AND 500),
  confirmation_reset_version BIGINT NOT NULL CHECK (confirmation_reset_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (assignment_id, change_version),
  CHECK (previous_location_id IS DISTINCT FROM next_location_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_assignment_location_changes_assignment
  ON partner_assignment_location_changes(assignment_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_assignment_location_changes_previous_location
  ON partner_assignment_location_changes(previous_location_id) WHERE previous_location_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_partner_assignment_location_changes_next_location
  ON partner_assignment_location_changes(next_location_id) WHERE next_location_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS partner_assignment_member_confirmations (
  id TEXT PRIMARY KEY,
  assignment_member_id TEXT NOT NULL REFERENCES partner_assignment_members(id),
  stage TEXT NOT NULL CHECK (stage IN ('publication', 'day_of')),
  version BIGINT NOT NULL CHECK (version > 0),
  status TEXT NOT NULL CHECK (status IN ('not_requested', 'awaiting', 'confirmed', 'plans_changed')),
  note TEXT,
  responded_at TIMESTAMPTZ,
  recorded_by_user_id TEXT REFERENCES partner_profiles(id),
  recorded_method TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at TIMESTAMPTZ,
  UNIQUE (assignment_member_id, stage, version),
  CHECK (note IS NULL OR char_length(note) <= 500)
);

CREATE INDEX IF NOT EXISTS idx_partner_assignment_member_confirmations_current
  ON partner_assignment_member_confirmations(assignment_member_id, stage, version DESC)
  WHERE superseded_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_contact_preferences (
  id TEXT PRIMARY KEY,
  phone_identity_id TEXT NOT NULL REFERENCES partner_phone_identities(id),
  encrypted_preferences BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL,
  encryption_auth_tag BYTEA NOT NULL,
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  reminder_consent_granted_at TIMESTAMPTZ,
  reminder_consent_withdrawn_at TIMESTAMPTZ,
  consent_recorded_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (phone_identity_id),
  CHECK (octet_length(encryption_iv) = 12),
  CHECK (octet_length(encryption_auth_tag) = 16),
  CHECK (
    reminder_consent_withdrawn_at IS NULL
    OR reminder_consent_granted_at IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_contact_preferences_consent
  ON partner_contact_preferences(reminder_consent_granted_at)
  WHERE reminder_consent_withdrawn_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_reminder_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  job_type TEXT NOT NULL CHECK (
    job_type IN ('availability', 'publication', 'confirmation', 'assignment_change')
  ),
  assignment_member_id TEXT REFERENCES partner_assignment_members(id),
  confirmation_stage TEXT CHECK (confirmation_stage IN ('publication', 'day_of')),
  confirmation_version BIGINT CHECK (confirmation_version > 0),
  contact_preference_id TEXT REFERENCES partner_contact_preferences(id),
  scheduled_for TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'sent', 'cancelled', 'failed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (job_type = 'availability'
      AND assignment_member_id IS NULL
      AND confirmation_stage IS NULL
      AND confirmation_version IS NULL)
    OR
    (job_type IN ('publication', 'confirmation', 'assignment_change')
      AND assignment_member_id IS NOT NULL)
  ),
  CHECK (
    (job_type = 'confirmation'
      AND confirmation_stage IS NOT NULL
      AND confirmation_version IS NOT NULL)
    OR job_type <> 'confirmation'
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_reminder_jobs_queue
  ON partner_reminder_jobs(status, scheduled_for)
  WHERE status IN ('queued', 'processing');

CREATE INDEX IF NOT EXISTS idx_partner_reminder_jobs_assignment_member
  ON partner_reminder_jobs(assignment_member_id, confirmation_stage, confirmation_version)
  WHERE assignment_member_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_partner_reminder_jobs_user
  ON partner_reminder_jobs(user_id, status, scheduled_for);

CREATE INDEX IF NOT EXISTS idx_partner_reminder_jobs_contact_preference
  ON partner_reminder_jobs(contact_preference_id) WHERE contact_preference_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS partner_reminder_deliveries (
  id TEXT PRIMARY KEY,
  reminder_job_id TEXT NOT NULL REFERENCES partner_reminder_jobs(id),
  provider TEXT NOT NULL CHECK (provider IN ('twilio')),
  provider_message_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'queued', 'sent', 'delivered', 'undelivered', 'failed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (provider, provider_message_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_reminder_deliveries_job
  ON partner_reminder_deliveries(reminder_job_id, attempted_at DESC);

CREATE TABLE IF NOT EXISTS partner_twilio_webhook_events (
  id TEXT PRIMARY KEY,
  provider_event_id TEXT NOT NULL UNIQUE,
  provider_message_id TEXT,
  reminder_delivery_id TEXT REFERENCES partner_reminder_deliveries(id),
  event_type TEXT NOT NULL,
  payload_hash BYTEA NOT NULL,
  encrypted_payload BYTEA,
  encryption_iv BYTEA,
  encryption_auth_tag BYTEA,
  encryption_key_version INTEGER,
  received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TIMESTAMPTZ,
  processing_error TEXT,
  CHECK (octet_length(payload_hash) = 32),
  CHECK (
    encrypted_payload IS NULL
    OR (
      octet_length(encryption_iv) = 12
      AND octet_length(encryption_auth_tag) = 16
      AND encryption_key_version > 0
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_twilio_webhook_events_delivery
  ON partner_twilio_webhook_events(reminder_delivery_id, received_at DESC)
  WHERE reminder_delivery_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_partner_twilio_webhook_events_message
  ON partner_twilio_webhook_events(provider_message_id, received_at DESC)
  WHERE provider_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS partner_location_capacity_warning_overrides (
  id TEXT PRIMARY KEY,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  override_kind TEXT NOT NULL CHECK (override_kind IN ('suppress_warning', 'set_capacity')),
  capacity_limit INTEGER,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 2 AND 500),
  recorded_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id),
  revocation_reason TEXT,
  CHECK (end_time > start_time),
  CHECK (
    (override_kind = 'suppress_warning' AND capacity_limit IS NULL)
    OR (override_kind = 'set_capacity' AND capacity_limit IS NOT NULL AND capacity_limit > 0)
  ),
  CHECK (revocation_reason IS NULL OR char_length(revocation_reason) BETWEEN 2 AND 500)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_location_capacity_warning_override
  ON partner_location_capacity_warning_overrides(location_id, date, start_time, end_time)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_location_capacity_warning_overrides_location
  ON partner_location_capacity_warning_overrides(location_id, date, start_time)
  WHERE revoked_at IS NULL;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1005, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
