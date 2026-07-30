-- LV Zion Worship Duty migration 022
-- Adds the server-only Worship module while reusing partner_profiles as the
-- shared LV Zion identity. Sensitive accommodations remain encrypted by the
-- application and all browser database roles are denied direct table access.

BEGIN;

CREATE TABLE IF NOT EXISTS worship_departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  default_assignment_mode TEXT NOT NULL DEFAULT 'manual'
    CHECK (default_assignment_mode IN ('manual', 'auto')),
  auto_assign_strategy TEXT NOT NULL DEFAULT 'balanced'
    CHECK (auto_assign_strategy IN ('balanced', 'fixed', 'cast_lots')),
  roster_revision INTEGER NOT NULL DEFAULT 1 CHECK (roster_revision > 0),
  archived_at TIMESTAMPTZ,
  archived_by_user_id TEXT REFERENCES partner_profiles(id),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_department_name_active
  ON worship_departments(lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_department_slug_active
  ON worship_departments(slug) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_department_created_by
  ON worship_departments(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_department_archived_by
  ON worship_departments(archived_by_user_id)
  WHERE archived_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_duty_roles (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  stable_key TEXT NOT NULL CHECK (stable_key ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$'),
  sheet_column_key TEXT NOT NULL
    CHECK (sheet_column_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  sheet_header TEXT NOT NULL CHECK (char_length(trim(sheet_header)) BETWEEN 1 AND 80),
  positions_per_service INTEGER NOT NULL DEFAULT 1
    CHECK (positions_per_service BETWEEN 1 AND 20),
  is_presider BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  archived_by_user_id TEXT REFERENCES partner_profiles(id),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(id, department_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_role_stable_key
  ON worship_duty_roles(stable_key);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_role_sheet_column
  ON worship_duty_roles(sheet_column_key);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_role_name_active
  ON worship_duty_roles(department_id, lower(name)) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_role_department
  ON worship_duty_roles(department_id);
CREATE INDEX IF NOT EXISTS idx_worship_role_created_by
  ON worship_duty_roles(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_role_archived_by
  ON worship_duty_roles(archived_by_user_id)
  WHERE archived_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_compatible_role_pairs (
  first_role_id TEXT NOT NULL REFERENCES worship_duty_roles(id),
  second_role_id TEXT NOT NULL REFERENCES worship_duty_roles(id),
  configured_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (first_role_id, second_role_id),
  CHECK (first_role_id < second_role_id)
);

CREATE INDEX IF NOT EXISTS idx_worship_compatible_second_role
  ON worship_compatible_role_pairs(second_role_id);
CREATE INDEX IF NOT EXISTS idx_worship_compatible_configured_by
  ON worship_compatible_role_pairs(configured_by_user_id);

CREATE TABLE IF NOT EXISTS worship_roster_entries (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  user_id TEXT REFERENCES partner_profiles(id),
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 120),
  member_title TEXT CHECK (
    member_title IS NULL
    OR member_title IN ('pastor', 'elder', 'missionary', 'deacon', 'brother', 'sister')
  ),
  fixed_order INTEGER CHECK (fixed_order IS NULL OR fixed_order >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  archived_at TIMESTAMPTZ,
  archived_by_user_id TEXT REFERENCES partner_profiles(id),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((active AND archived_at IS NULL) OR (NOT active)),
  UNIQUE(id, department_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_roster_user_department
  ON worship_roster_entries(department_id, user_id)
  WHERE user_id IS NOT NULL AND active;
CREATE INDEX IF NOT EXISTS idx_worship_roster_department
  ON worship_roster_entries(department_id);
CREATE INDEX IF NOT EXISTS idx_worship_roster_user
  ON worship_roster_entries(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_roster_created_by
  ON worship_roster_entries(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_roster_archived_by
  ON worship_roster_entries(archived_by_user_id)
  WHERE archived_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_department_memberships (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  roster_entry_id TEXT REFERENCES worship_roster_entries(id),
  membership_role TEXT NOT NULL CHECK (membership_role IN ('coordinator', 'member')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  invited_by_user_id TEXT REFERENCES partner_profiles(id),
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  ending_reason TEXT CHECK (
    ending_reason IS NULL OR char_length(trim(ending_reason)) BETWEEN 1 AND 500
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_department_membership
  ON worship_department_memberships(department_id, user_id)
  WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_membership_department
  ON worship_department_memberships(department_id);
CREATE INDEX IF NOT EXISTS idx_worship_membership_user
  ON worship_department_memberships(user_id, ended_at, department_id);
CREATE INDEX IF NOT EXISTS idx_worship_membership_roster
  ON worship_department_memberships(roster_entry_id)
  WHERE roster_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_membership_inviter
  ON worship_department_memberships(invited_by_user_id)
  WHERE invited_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_membership_ended_by
  ON worship_department_memberships(ended_by_user_id)
  WHERE ended_by_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION worship_validate_department_membership()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  roster worship_roster_entries%ROWTYPE;
BEGIN
  IF NEW.ended_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.roster_entry_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO roster FROM worship_roster_entries WHERE id = NEW.roster_entry_id;
  IF NOT FOUND
    OR roster.department_id <> NEW.department_id
    OR roster.user_id IS DISTINCT FROM NEW.user_id
    OR NOT roster.active THEN
    RAISE EXCEPTION 'Worship membership must match an active department roster entry';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_validate_department_membership
  ON worship_department_memberships;
CREATE TRIGGER trg_worship_validate_department_membership
BEFORE INSERT OR UPDATE OF department_id, user_id, roster_entry_id, ended_at
ON worship_department_memberships
FOR EACH ROW EXECUTE FUNCTION worship_validate_department_membership();

CREATE TABLE IF NOT EXISTS worship_roster_confirmations (
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  coordinator_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  roster_revision INTEGER NOT NULL CHECK (roster_revision > 0),
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (department_id, coordinator_user_id)
);

CREATE INDEX IF NOT EXISTS idx_worship_roster_confirmation_coordinator
  ON worship_roster_confirmations(coordinator_user_id);

CREATE OR REPLACE FUNCTION worship_bump_roster_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  affected_department_id TEXT;
BEGIN
  affected_department_id := COALESCE(NEW.department_id, OLD.department_id);
  UPDATE worship_departments
     SET roster_revision = roster_revision + 1,
         updated_at = CURRENT_TIMESTAMP
   WHERE id = affected_department_id;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_bump_roster_revision ON worship_roster_entries;
CREATE TRIGGER trg_worship_bump_roster_revision
AFTER INSERT OR UPDATE OR DELETE ON worship_roster_entries
FOR EACH ROW EXECUTE FUNCTION worship_bump_roster_revision();

CREATE TABLE IF NOT EXISTS worship_accommodations (
  id TEXT PRIMARY KEY,
  subject_user_id TEXT REFERENCES partner_profiles(id),
  roster_entry_id TEXT REFERENCES worship_roster_entries(id),
  department_id TEXT REFERENCES worship_departments(id),
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL CHECK (octet_length(encryption_iv) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TIMESTAMPTZ,
  CHECK (subject_user_id IS NOT NULL OR roster_entry_id IS NOT NULL),
  CHECK (department_id IS NOT NULL OR subject_user_id IS NOT NULL),
  CHECK (department_id IS NOT NULL OR roster_entry_id IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_global_accommodation
  ON worship_accommodations(subject_user_id)
  WHERE department_id IS NULL AND archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_department_accommodation
  ON worship_accommodations(department_id, COALESCE(roster_entry_id, ''), COALESCE(subject_user_id, ''))
  WHERE department_id IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_accommodation_department
  ON worship_accommodations(department_id)
  WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_accommodation_roster
  ON worship_accommodations(roster_entry_id) WHERE roster_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_accommodation_subject
  ON worship_accommodations(subject_user_id) WHERE subject_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_accommodation_updated_by
  ON worship_accommodations(updated_by_user_id);

CREATE OR REPLACE FUNCTION worship_validate_accommodation_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  roster worship_roster_entries%ROWTYPE;
BEGIN
  IF NEW.roster_entry_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO roster FROM worship_roster_entries WHERE id = NEW.roster_entry_id;
  IF NOT FOUND
    OR NEW.department_id IS NULL
    OR roster.department_id <> NEW.department_id
    OR (
      NEW.subject_user_id IS NOT NULL
      AND roster.user_id IS DISTINCT FROM NEW.subject_user_id
    ) THEN
    RAISE EXCEPTION 'Worship accommodation must match its department roster member';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_validate_accommodation_scope
  ON worship_accommodations;
CREATE TRIGGER trg_worship_validate_accommodation_scope
BEFORE INSERT OR UPDATE OF subject_user_id, roster_entry_id, department_id
ON worship_accommodations
FOR EACH ROW EXECUTE FUNCTION worship_validate_accommodation_scope();

CREATE TABLE IF NOT EXISTS worship_unavailability (
  id TEXT PRIMARY KEY,
  roster_entry_id TEXT NOT NULL REFERENCES worship_roster_entries(id),
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL DEFAULT 'member' CHECK (source IN ('member', 'coordinator')),
  encrypted_payload BYTEA,
  encryption_iv BYTEA CHECK (
    encryption_iv IS NULL OR octet_length(encryption_iv) = 12
  ),
  encryption_auth_tag BYTEA CHECK (
    encryption_auth_tag IS NULL OR octet_length(encryption_auth_tag) = 16
  ),
  encryption_key_version INTEGER CHECK (
    encryption_key_version IS NULL OR encryption_key_version > 0
  ),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id),
  CHECK (ends_at > starts_at),
  CHECK (
    (encrypted_payload IS NULL AND encryption_iv IS NULL
      AND encryption_auth_tag IS NULL AND encryption_key_version IS NULL)
    OR
    (encrypted_payload IS NOT NULL AND encryption_iv IS NOT NULL
      AND encryption_auth_tag IS NOT NULL AND encryption_key_version IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_worship_unavailability_roster_time
  ON worship_unavailability(roster_entry_id, starts_at, ends_at)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_unavailability_department
  ON worship_unavailability(department_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_worship_unavailability_created_by
  ON worship_unavailability(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_unavailability_revoked_by
  ON worship_unavailability(revoked_by_user_id)
  WHERE revoked_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_department_rules (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  state TEXT NOT NULL DEFAULT 'proposed'
    CHECK (state IN ('proposed', 'approved', 'superseded')),
  structured_rules JSONB NOT NULL DEFAULT '{}'::JSONB,
  encrypted_source_text BYTEA,
  encryption_iv BYTEA CHECK (
    encryption_iv IS NULL OR octet_length(encryption_iv) = 12
  ),
  encryption_auth_tag BYTEA CHECK (
    encryption_auth_tag IS NULL OR octet_length(encryption_auth_tag) = 16
  ),
  encryption_key_version INTEGER CHECK (
    encryption_key_version IS NULL OR encryption_key_version > 0
  ),
  ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  approved_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at TIMESTAMPTZ,
  superseded_at TIMESTAMPTZ,
  CHECK (
    (encrypted_source_text IS NULL AND encryption_iv IS NULL
      AND encryption_auth_tag IS NULL AND encryption_key_version IS NULL)
    OR
    (encrypted_source_text IS NOT NULL AND encryption_iv IS NOT NULL
      AND encryption_auth_tag IS NOT NULL AND encryption_key_version IS NOT NULL)
  ),
  CHECK (
    (state = 'approved' AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)
    OR state <> 'approved'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_department_rules
  ON worship_department_rules(department_id)
  WHERE state = 'approved' AND superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_rules_department
  ON worship_department_rules(department_id);
CREATE INDEX IF NOT EXISTS idx_worship_rules_created_by
  ON worship_department_rules(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_rules_approved_by
  ON worship_department_rules(approved_by_user_id)
  WHERE approved_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_resource_links (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  resource_type TEXT NOT NULL CHECK (resource_type IN ('google_doc', 'google_sheet')),
  label TEXT NOT NULL CHECK (char_length(trim(label)) BETWEEN 2 AND 100),
  url TEXT NOT NULL CHECK (
    url ~ '^https://(docs|drive)\.google\.com/'
    AND char_length(url) <= 1000
  ),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TIMESTAMPTZ,
  archived_by_user_id TEXT REFERENCES partner_profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_worship_resource_department
  ON worship_resource_links(department_id, archived_at, created_at);
CREATE INDEX IF NOT EXISTS idx_worship_resource_created_by
  ON worship_resource_links(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_resource_archived_by
  ON worship_resource_links(archived_by_user_id)
  WHERE archived_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_invitations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  roster_entry_id TEXT REFERENCES worship_roster_entries(id),
  membership_role TEXT NOT NULL CHECK (membership_role IN ('coordinator', 'member')),
  inviter_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by_user_id TEXT REFERENCES partner_profiles(id),
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_worship_invitation_department
  ON worship_invitations(department_id, expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_invitation_department_all
  ON worship_invitations(department_id);
CREATE INDEX IF NOT EXISTS idx_worship_invitation_roster
  ON worship_invitations(roster_entry_id) WHERE roster_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_invitation_inviter
  ON worship_invitations(inviter_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_invitation_accepted_by
  ON worship_invitations(accepted_by_user_id)
  WHERE accepted_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_invitation_revoked_by
  ON worship_invitations(revoked_by_user_id)
  WHERE revoked_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_sheet_sources (
  id TEXT PRIMARY KEY,
  spreadsheet_id TEXT NOT NULL UNIQUE
    CHECK (spreadsheet_id ~ '^[a-zA-Z0-9_-]{20,200}$'),
  worksheet_title TEXT NOT NULL
    CHECK (char_length(trim(worksheet_title)) BETWEEN 1 AND 100),
  metadata_worksheet_title TEXT NOT NULL DEFAULT '_LVZION_META'
    CHECK (char_length(trim(metadata_worksheet_title)) BETWEEN 1 AND 100),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_observed_revision TEXT,
  last_synced_at TIMESTAMPTZ,
  configured_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_enabled_sheet_source
  ON worship_sheet_sources(enabled) WHERE enabled;
CREATE INDEX IF NOT EXISTS idx_worship_sheet_configured_by
  ON worship_sheet_sources(configured_by_user_id);

CREATE TABLE IF NOT EXISTS worship_seasonal_windows (
  id TEXT PRIMARY KEY,
  trumpets_date DATE NOT NULL,
  passover_date DATE NOT NULL,
  configured_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (passover_date > trumpets_date),
  UNIQUE(trumpets_date),
  UNIQUE(passover_date)
);

CREATE INDEX IF NOT EXISTS idx_worship_seasonal_window_dates
  ON worship_seasonal_windows(trumpets_date, passover_date);
CREATE INDEX IF NOT EXISTS idx_worship_seasonal_window_configured_by
  ON worship_seasonal_windows(configured_by_user_id);

CREATE TABLE IF NOT EXISTS worship_services (
  id TEXT PRIMARY KEY,
  service_date DATE NOT NULL,
  service_slot TEXT NOT NULL CHECK (
    service_slot IN (
      'tuesday', 'saturday_morning', 'saturday_afternoon',
      'saturday_evening', 'special'
    )
  ),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
  local_start_time TIME NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 120
    CHECK (duration_minutes BETWEEN 15 AND 480),
  timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  state TEXT NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft', 'published', 'changed', 'cancelled')),
  source TEXT NOT NULL CHECK (source IN ('sheet', 'generated')),
  sheet_row_key TEXT,
  sheet_revision TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  published_at TIMESTAMPTZ,
  published_by_user_id TEXT REFERENCES partner_profiles(id),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  identifiable_purge_after TIMESTAMPTZ,
  CHECK (
    state <> 'published'
    OR (published_at IS NOT NULL AND published_by_user_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_standard_service_slot
  ON worship_services(service_date, service_slot)
  WHERE service_slot <> 'special';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_service_sheet_row
  ON worship_services(sheet_row_key) WHERE sheet_row_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_service_schedule
  ON worship_services(service_date, local_start_time, state);
CREATE INDEX IF NOT EXISTS idx_worship_service_published_by
  ON worship_services(published_by_user_id)
  WHERE published_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_service_created_by
  ON worship_services(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_service_retention
  ON worship_services(identifiable_purge_after)
  WHERE identifiable_purge_after IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_unavailability_override_confirmations (
  id TEXT PRIMARY KEY,
  roster_entry_id TEXT NOT NULL REFERENCES worship_roster_entries(id),
  service_id TEXT NOT NULL REFERENCES worship_services(id),
  duty_role_id TEXT NOT NULL REFERENCES worship_duty_roles(id),
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 20),
  confirmed_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_unavailability_override
  ON worship_unavailability_override_confirmations
    (roster_entry_id, service_id, duty_role_id, position)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_worship_override_confirmation_member
  ON worship_unavailability_override_confirmations(confirmed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_override_confirmation_service
  ON worship_unavailability_override_confirmations(service_id);
CREATE INDEX IF NOT EXISTS idx_worship_override_confirmation_revoked_by
  ON worship_unavailability_override_confirmations(revoked_by_user_id)
  WHERE revoked_by_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_publish_batches (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  service_id TEXT REFERENCES worship_services(id),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'writing', 'verified', 'failed', 'superseded')),
  expected_sheet_revision TEXT NOT NULL,
  observed_sheet_revision TEXT,
  write_manifest JSONB NOT NULL DEFAULT '{}'::JSONB,
  requested_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  verified_by_user_id TEXT REFERENCES partner_profiles(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at TIMESTAMPTZ,
  error_code TEXT,
  error_detail TEXT CHECK (
    error_detail IS NULL OR char_length(error_detail) <= 1000
  )
);

CREATE INDEX IF NOT EXISTS idx_worship_publish_department
  ON worship_publish_batches(department_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_publish_service
  ON worship_publish_batches(service_id) WHERE service_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_publish_requested_by
  ON worship_publish_batches(requested_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_publish_verified_by
  ON worship_publish_batches(verified_by_user_id)
  WHERE verified_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_publish_pending
  ON worship_publish_batches(state, requested_at)
  WHERE state IN ('pending', 'writing');

CREATE TABLE IF NOT EXISTS worship_assignments (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES worship_services(id),
  duty_role_id TEXT NOT NULL REFERENCES worship_duty_roles(id),
  roster_entry_id TEXT NOT NULL REFERENCES worship_roster_entries(id),
  position INTEGER NOT NULL DEFAULT 1 CHECK (position BETWEEN 1 AND 20),
  state TEXT NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft', 'published', 'change_requested', 'replaced', 'cancelled')),
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'auto_balanced', 'auto_fixed', 'auto_cast_lots')),
  source_run_id TEXT,
  publish_batch_id TEXT REFERENCES worship_publish_batches(id),
  availability_override_confirmation_id TEXT
    REFERENCES worship_unavailability_override_confirmations(id),
  availability_override_confirmed_at TIMESTAMPTZ,
  availability_override_confirmed_by_user_id TEXT REFERENCES partner_profiles(id),
  double_duty_override_reason TEXT CHECK (
    double_duty_override_reason IS NULL
    OR char_length(trim(double_duty_override_reason)) BETWEEN 1 AND 500
  ),
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by_user_id TEXT REFERENCES partner_profiles(id),
  replaced_by_assignment_id TEXT REFERENCES worship_assignments(id),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (availability_override_confirmed_at IS NULL
      AND availability_override_confirmed_by_user_id IS NULL)
    OR
    (availability_override_confirmed_at IS NOT NULL
      AND availability_override_confirmed_by_user_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_active_assignment_position
  ON worship_assignments(service_id, duty_role_id, position)
  WHERE state NOT IN ('replaced', 'cancelled', 'change_requested');
CREATE INDEX IF NOT EXISTS idx_worship_assignment_service
  ON worship_assignments(service_id);
CREATE INDEX IF NOT EXISTS idx_worship_assignment_roster
  ON worship_assignments(roster_entry_id, state, service_id);
CREATE INDEX IF NOT EXISTS idx_worship_assignment_role
  ON worship_assignments(duty_role_id, service_id);
CREATE INDEX IF NOT EXISTS idx_worship_assignment_publish_batch
  ON worship_assignments(publish_batch_id)
  WHERE publish_batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_assignment_override_confirmer
  ON worship_assignments(availability_override_confirmed_by_user_id)
  WHERE availability_override_confirmed_by_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_assignment_override_confirmation
  ON worship_assignments(availability_override_confirmation_id)
  WHERE availability_override_confirmation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_assignment_acknowledged_by
  ON worship_assignments(acknowledged_by_user_id)
  WHERE acknowledged_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_assignment_replaced_by
  ON worship_assignments(replaced_by_assignment_id)
  WHERE replaced_by_assignment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_assignment_created_by
  ON worship_assignments(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_assignment_updated_by
  ON worship_assignments(updated_by_user_id);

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
     WHERE existing.service_id = NEW.service_id
       AND existing.roster_entry_id = NEW.roster_entry_id
       AND existing.id <> NEW.id
       AND existing.state NOT IN ('replaced', 'cancelled')
       AND NOT EXISTS (
         SELECT 1
           FROM worship_compatible_role_pairs compatible
          WHERE compatible.first_role_id = LEAST(existing.duty_role_id, NEW.duty_role_id)
            AND compatible.second_role_id = GREATEST(existing.duty_role_id, NEW.duty_role_id)
       )
  ) AND NEW.double_duty_override_reason IS NULL THEN
    RAISE EXCEPTION 'Double duty is blocked unless the role pair is compatible or an override reason is recorded';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_validate_assignment ON worship_assignments;
CREATE TRIGGER trg_worship_validate_assignment
BEFORE INSERT OR UPDATE OF
  service_id, duty_role_id, roster_entry_id, position, state,
  publish_batch_id, availability_override_confirmation_id,
  availability_override_confirmed_at,
  availability_override_confirmed_by_user_id, double_duty_override_reason
ON worship_assignments
FOR EACH ROW EXECUTE FUNCTION worship_validate_assignment();

CREATE TABLE IF NOT EXISTS worship_change_requests (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES worship_assignments(id),
  requested_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'approved', 'declined', 'cancelled')),
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL CHECK (octet_length(encryption_iv) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  replacement_assignment_id TEXT REFERENCES worship_assignments(id),
  reviewed_by_user_id TEXT REFERENCES partner_profiles(id),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TIMESTAMPTZ,
  CHECK (
    state <> 'approved'
    OR (replacement_assignment_id IS NOT NULL
      AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_worship_change_assignment
  ON worship_change_requests(assignment_id, state, requested_at);
CREATE INDEX IF NOT EXISTS idx_worship_change_requester
  ON worship_change_requests(requested_by_user_id);
CREATE INDEX IF NOT EXISTS idx_worship_change_replacement
  ON worship_change_requests(replacement_assignment_id)
  WHERE replacement_assignment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_change_reviewer
  ON worship_change_requests(reviewed_by_user_id)
  WHERE reviewed_by_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION worship_validate_change_request_resolution()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  original worship_assignments%ROWTYPE;
  replacement worship_assignments%ROWTYPE;
BEGIN
  IF NEW.state <> 'approved' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO original
    FROM worship_assignments WHERE id = NEW.assignment_id;
  SELECT * INTO replacement
    FROM worship_assignments WHERE id = NEW.replacement_assignment_id;
  IF NOT FOUND
    OR replacement.id = original.id
    OR replacement.service_id <> original.service_id
    OR replacement.duty_role_id <> original.duty_role_id
    OR replacement.position <> original.position
    OR replacement.state IN ('replaced', 'cancelled') THEN
    RAISE EXCEPTION 'Approved worship change requires a saved replacement for the same service duty';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_validate_change_resolution
  ON worship_change_requests;
CREATE TRIGGER trg_worship_validate_change_resolution
BEFORE INSERT OR UPDATE OF state, replacement_assignment_id
ON worship_change_requests
FOR EACH ROW EXECUTE FUNCTION worship_validate_change_request_resolution();

CREATE TABLE IF NOT EXISTS worship_song_plans (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL UNIQUE REFERENCES worship_services(id),
  presider_assignment_id TEXT REFERENCES worship_assignments(id),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'finalized')),
  suggestion_mode TEXT NOT NULL DEFAULT 'rules'
    CHECK (suggestion_mode IN ('manual', 'rules', 'ai')),
  visibility_mode TEXT NOT NULL DEFAULT 'worship_team'
    CHECK (visibility_mode IN ('worship_team', 'custom')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  finalized_by_user_id TEXT REFERENCES partner_profiles(id),
  finalized_at TIMESTAMPTZ,
  last_assisted_by_user_id TEXT REFERENCES partner_profiles(id),
  assistance_reason TEXT CHECK (
    assistance_reason IS NULL OR char_length(trim(assistance_reason)) BETWEEN 1 AND 500
  ),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    state <> 'finalized'
    OR (finalized_by_user_id IS NOT NULL AND finalized_at IS NOT NULL)
  ),
  CHECK (
    last_assisted_by_user_id IS NULL
    OR assistance_reason IS NOT NULL
  )
);

CREATE OR REPLACE FUNCTION worship_validate_song_plan_presider()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  candidate_assignment worship_assignments%ROWTYPE;
  candidate_role worship_duty_roles%ROWTYPE;
BEGIN
  IF NEW.presider_assignment_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO candidate_assignment
    FROM worship_assignments WHERE id = NEW.presider_assignment_id;
  SELECT * INTO candidate_role
    FROM worship_duty_roles WHERE id = candidate_assignment.duty_role_id;
  IF NOT FOUND
    OR candidate_assignment.service_id <> NEW.service_id
    OR candidate_assignment.state IN ('replaced', 'cancelled')
    OR NOT candidate_role.is_presider THEN
    RAISE EXCEPTION 'Worship song plan requires an active Presider assignment for the same service';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_validate_song_plan_presider
  ON worship_song_plans;
CREATE TRIGGER trg_worship_validate_song_plan_presider
BEFORE INSERT OR UPDATE OF service_id, presider_assignment_id
ON worship_song_plans
FOR EACH ROW EXECUTE FUNCTION worship_validate_song_plan_presider();

CREATE INDEX IF NOT EXISTS idx_worship_song_presider_assignment
  ON worship_song_plans(presider_assignment_id)
  WHERE presider_assignment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_song_finalized_by
  ON worship_song_plans(finalized_by_user_id)
  WHERE finalized_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_song_assisted_by
  ON worship_song_plans(last_assisted_by_user_id)
  WHERE last_assisted_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_song_created_by
  ON worship_song_plans(created_by_user_id);

CREATE TABLE IF NOT EXISTS worship_song_plan_items (
  id TEXT PRIMARY KEY,
  song_plan_id TEXT NOT NULL REFERENCES worship_song_plans(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 20),
  song_key TEXT NOT NULL CHECK (char_length(trim(song_key)) BETWEEN 1 AND 120),
  song_title TEXT NOT NULL CHECK (char_length(trim(song_title)) BETWEEN 1 AND 200),
  selection_source TEXT NOT NULL DEFAULT 'manual'
    CHECK (selection_source IN ('manual', 'rules', 'ai')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(song_plan_id, position)
);

CREATE TABLE IF NOT EXISTS worship_song_plan_visibility (
  id TEXT PRIMARY KEY,
  song_plan_id TEXT NOT NULL REFERENCES worship_song_plans(id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL
    CHECK (subject_type IN ('department', 'duty_role', 'user')),
  department_id TEXT REFERENCES worship_departments(id),
  duty_role_id TEXT REFERENCES worship_duty_roles(id),
  user_id TEXT REFERENCES partner_profiles(id),
  granted_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (subject_type = 'department' AND department_id IS NOT NULL
      AND duty_role_id IS NULL AND user_id IS NULL)
    OR
    (subject_type = 'duty_role' AND department_id IS NULL
      AND duty_role_id IS NOT NULL AND user_id IS NULL)
    OR
    (subject_type = 'user' AND department_id IS NULL
      AND duty_role_id IS NULL AND user_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_song_visibility_department
  ON worship_song_plan_visibility(song_plan_id, department_id)
  WHERE subject_type = 'department';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_song_visibility_role
  ON worship_song_plan_visibility(song_plan_id, duty_role_id)
  WHERE subject_type = 'duty_role';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_song_visibility_user
  ON worship_song_plan_visibility(song_plan_id, user_id)
  WHERE subject_type = 'user';
CREATE INDEX IF NOT EXISTS idx_worship_song_visibility_plan
  ON worship_song_plan_visibility(song_plan_id);
CREATE INDEX IF NOT EXISTS idx_worship_song_visibility_department
  ON worship_song_plan_visibility(department_id)
  WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_song_visibility_role
  ON worship_song_plan_visibility(duty_role_id)
  WHERE duty_role_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_song_visibility_user
  ON worship_song_plan_visibility(user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_song_visibility_granted_by
  ON worship_song_plan_visibility(granted_by_user_id);

CREATE TABLE IF NOT EXISTS worship_push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  endpoint_hash BYTEA NOT NULL UNIQUE,
  encrypted_subscription BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL CHECK (octet_length(encryption_iv) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_worship_push_user
  ON worship_push_subscriptions(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS worship_notifications (
  id TEXT PRIMARY KEY,
  recipient_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  notification_type TEXT NOT NULL CHECK (
    notification_type IN (
      'assignment_published', 'assignment_changed', 'assignment_acknowledged',
      'change_requested', 'change_resolved', 'song_plan_finalized',
      'roster_confirmation_required', 'invitation'
    )
  ),
  service_id TEXT REFERENCES worship_services(id),
  assignment_id TEXT REFERENCES worship_assignments(id),
  actor_user_id TEXT REFERENCES partner_profiles(id),
  dedupe_key TEXT NOT NULL,
  push_state TEXT NOT NULL DEFAULT 'not_requested'
    CHECK (push_state IN ('not_requested', 'queued', 'sending', 'sent', 'failed')),
  push_attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (push_attempt_count >= 0),
  push_not_before TIMESTAMPTZ,
  last_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TIMESTAMPTZ,
  UNIQUE(recipient_user_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_worship_notification_recipient
  ON worship_notifications(recipient_user_id, read_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_notification_service
  ON worship_notifications(service_id) WHERE service_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_notification_assignment
  ON worship_notifications(assignment_id) WHERE assignment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_notification_actor
  ON worship_notifications(actor_user_id) WHERE actor_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_notification_push_queue
  ON worship_notifications(push_state, push_not_before, push_attempt_count)
  WHERE push_state IN ('queued', 'failed');

CREATE TABLE IF NOT EXISTS worship_assignment_aggregates (
  department_id TEXT NOT NULL REFERENCES worship_departments(id),
  duty_role_id TEXT NOT NULL REFERENCES worship_duty_roles(id),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  assignment_count INTEGER NOT NULL DEFAULT 0 CHECK (assignment_count >= 0),
  distinct_anonymous_members INTEGER NOT NULL DEFAULT 0
    CHECK (distinct_anonymous_members >= 0),
  generated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (department_id, duty_role_id, period_start),
  CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_worship_aggregate_role
  ON worship_assignment_aggregates(duty_role_id, period_start);

CREATE TABLE IF NOT EXISTS worship_audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES partner_profiles(id),
  department_id TEXT REFERENCES worship_departments(id),
  action TEXT NOT NULL CHECK (char_length(trim(action)) BETWEEN 2 AND 100),
  resource_type TEXT NOT NULL
    CHECK (char_length(trim(resource_type)) BETWEEN 2 AND 100),
  resource_id TEXT,
  before_json JSONB,
  after_json JSONB,
  reason TEXT CHECK (reason IS NULL OR char_length(trim(reason)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_worship_audit_department
  ON worship_audit_events(department_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_audit_actor
  ON worship_audit_events(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_worship_audit_resource
  ON worship_audit_events(resource_type, resource_id, created_at DESC);

CREATE OR REPLACE FUNCTION worship_reject_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Worship audit history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_audit_append_only ON worship_audit_events;
CREATE TRIGGER trg_worship_audit_append_only
BEFORE UPDATE OR DELETE ON worship_audit_events
FOR EACH ROW EXECUTE FUNCTION worship_reject_audit_mutation();

CREATE OR REPLACE FUNCTION worship_preserve_role_sheet_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.stable_key IS DISTINCT FROM NEW.stable_key
    OR OLD.sheet_column_key IS DISTINCT FROM NEW.sheet_column_key THEN
    RAISE EXCEPTION 'Worship role Sheet identity is immutable; rename the display label instead';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_preserve_role_sheet_identity
  ON worship_duty_roles;
CREATE TRIGGER trg_worship_preserve_role_sheet_identity
BEFORE UPDATE OF stable_key, sheet_column_key ON worship_duty_roles
FOR EACH ROW EXECUTE FUNCTION worship_preserve_role_sheet_identity();

REVOKE ALL ON FUNCTION public.worship_validate_department_membership() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_bump_roster_revision() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_validate_accommodation_scope() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_validate_assignment() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_validate_change_request_resolution() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_validate_song_plan_presider() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_reject_audit_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_preserve_role_sheet_identity() FROM PUBLIC;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public' AND tablename LIKE 'worship\_%' ESCAPE '\'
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
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.worship_validate_department_membership() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_bump_roster_revision() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_validate_accommodation_scope() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_validate_assignment() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_validate_change_request_resolution() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_validate_song_plan_presider() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_reject_audit_mutation() FROM anon;
    REVOKE ALL ON FUNCTION public.worship_preserve_role_sheet_identity() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.worship_validate_department_membership() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_bump_roster_revision() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_validate_accommodation_scope() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_validate_assignment() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_validate_change_request_resolution() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_validate_song_plan_presider() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_reject_audit_mutation() FROM authenticated;
    REVOKE ALL ON FUNCTION public.worship_preserve_role_sheet_identity() FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1022, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
