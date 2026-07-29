-- Preaching Companion migration 016
-- Adds private ministry contacts, collaborators, append-only activity history,
-- curriculum progress, and assignment result reports.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_ministry_contacts (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  initial_assignment_id TEXT REFERENCES partner_assignments(id),
  initial_location_id BIGINT REFERENCES locations(id),
  visibility TEXT NOT NULL DEFAULT 'collaborators'
    CHECK (visibility IN ('collaborators', 'group')),
  status TEXT NOT NULL DEFAULT 'follow_up'
    CHECK (status IN ('follow_up', 'studying', 'active', 'dnc', 'closed')),
  response_rating INTEGER CHECK (response_rating BETWEEN 1 AND 5),
  follow_up_due_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ NOT NULL,
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL CHECK (octet_length(encryption_iv) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_partner_ministry_contacts_owner
  ON partner_ministry_contacts(owner_user_id, updated_at DESC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_partner_ministry_contacts_scope
  ON partner_ministry_contacts(age_group_id, visibility, updated_at DESC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_partner_ministry_contacts_follow_up
  ON partner_ministry_contacts(follow_up_due_at)
  WHERE archived_at IS NULL AND status <> 'dnc';

CREATE TABLE IF NOT EXISTS partner_ministry_contact_collaborators (
  contact_id TEXT NOT NULL REFERENCES partner_ministry_contacts(id),
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  source TEXT NOT NULL CHECK (source IN ('assignment', 'manual')),
  added_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  added_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at TIMESTAMPTZ,
  PRIMARY KEY (contact_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_ministry_collaborator_user
  ON partner_ministry_contact_collaborators(user_id, contact_id)
  WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_assignment_reports (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL UNIQUE REFERENCES partner_assignments(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  location_id BIGINT REFERENCES locations(id),
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed')),
  outcome TEXT CHECK (outcome IN ('no_new_contact', 'contact_activity', 'mixed')),
  contact_count INTEGER NOT NULL DEFAULT 0 CHECK (contact_count >= 0),
  activity_count INTEGER NOT NULL DEFAULT 0 CHECK (activity_count >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  completed_at TIMESTAMPTZ,
  completed_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS partner_assignment_report_members (
  report_id TEXT NOT NULL REFERENCES partner_assignment_reports(id),
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  added_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (report_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_assignment_report_member
  ON partner_assignment_report_members(user_id, report_id);

CREATE TABLE IF NOT EXISTS partner_ministry_events (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES partner_ministry_contacts(id),
  report_id TEXT REFERENCES partner_assignment_reports(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'contact_created', 'call', 'text', 'visit', 'study',
      'study_scheduled', 'church_visit', 'follow_up_scheduled', 'status_changed'
    )
  ),
  occurred_at TIMESTAMPTZ NOT NULL,
  scheduled_for TIMESTAMPTZ,
  response_rating INTEGER CHECK (response_rating BETWEEN 1 AND 5),
  encrypted_payload BYTEA NOT NULL,
  encryption_iv BYTEA NOT NULL CHECK (octet_length(encryption_iv) = 12),
  encryption_auth_tag BYTEA NOT NULL CHECK (octet_length(encryption_auth_tag) = 16),
  encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_partner_ministry_events_contact
  ON partner_ministry_events(contact_id, occurred_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_ministry_events_schedule
  ON partner_ministry_events(scheduled_for)
  WHERE scheduled_for IS NOT NULL;

CREATE TABLE IF NOT EXISTS partner_ministry_event_subjects (
  event_id TEXT NOT NULL REFERENCES partner_ministry_events(id),
  curriculum_key TEXT NOT NULL CHECK (curriculum_key IN ('ea', 'som', 'pa')),
  subject_number INTEGER NOT NULL CHECK (subject_number > 0),
  PRIMARY KEY (event_id, curriculum_key, subject_number)
);

CREATE TABLE IF NOT EXISTS partner_assignment_report_contacts (
  report_id TEXT NOT NULL REFERENCES partner_assignment_reports(id),
  contact_id TEXT NOT NULL REFERENCES partner_ministry_contacts(id),
  link_type TEXT NOT NULL CHECK (link_type IN ('new', 'existing')),
  linked_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  linked_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (report_id, contact_id)
);

CREATE OR REPLACE FUNCTION partner_reject_ministry_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Ministry event history is append-only';
END;
$$;

DROP TRIGGER IF EXISTS partner_ministry_events_append_only ON partner_ministry_events;
CREATE TRIGGER partner_ministry_events_append_only
BEFORE UPDATE OR DELETE ON partner_ministry_events
FOR EACH ROW EXECUTE FUNCTION partner_reject_ministry_event_mutation();

DROP TRIGGER IF EXISTS partner_ministry_event_subjects_append_only ON partner_ministry_event_subjects;
CREATE TRIGGER partner_ministry_event_subjects_append_only
BEFORE UPDATE OR DELETE ON partner_ministry_event_subjects
FOR EACH ROW EXECUTE FUNCTION partner_reject_ministry_event_mutation();

ALTER TABLE partner_ministry_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_ministry_contact_collaborators ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_assignment_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_assignment_report_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_ministry_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_ministry_event_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_assignment_report_contacts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  partner_ministry_contacts,
  partner_ministry_contact_collaborators,
  partner_assignment_reports,
  partner_assignment_report_members,
  partner_ministry_events,
  partner_ministry_event_subjects,
  partner_assignment_report_contacts
FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE
      partner_ministry_contacts,
      partner_ministry_contact_collaborators,
      partner_assignment_reports,
      partner_assignment_report_members,
      partner_ministry_events,
      partner_ministry_event_subjects,
      partner_assignment_report_contacts
    FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE
      partner_ministry_contacts,
      partner_ministry_contact_collaborators,
      partner_assignment_reports,
      partner_assignment_report_members,
      partner_ministry_events,
      partner_ministry_event_subjects,
      partner_assignment_report_contacts
    FROM authenticated;
  END IF;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1016, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
