-- Partner Scheduling base schema
-- PostgreSQL only. Establishes the runtime tables required by migrations 001-004.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partner_profiles (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'es')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partner_identities (
  recipient_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS partner_age_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_age_group_name_active
  ON partner_age_groups(name) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_groups (
  id TEXT PRIMARY KEY,
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(id, age_group_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_group_name_active
  ON partner_groups(age_group_id, name) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_units (
  id TEXT PRIMARY KEY,
  age_group_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (group_id, age_group_id) REFERENCES partner_groups(id, age_group_id),
  UNIQUE(id, group_id, age_group_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_unit_name_active
  ON partner_units(group_id, name) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  role TEXT NOT NULL CHECK (role IN ('app_admin', 'group_leader', 'unit_leader', 'member')),
  age_group_id TEXT,
  group_id TEXT,
  unit_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  created_by TEXT REFERENCES partner_profiles(id),
  FOREIGN KEY (group_id, age_group_id) REFERENCES partner_groups(id, age_group_id),
  FOREIGN KEY (unit_id, group_id, age_group_id) REFERENCES partner_units(id, group_id, age_group_id),
  CHECK (
    (role = 'app_admin' AND age_group_id IS NULL AND group_id IS NULL AND unit_id IS NULL)
    OR
    (role <> 'app_admin' AND age_group_id IS NOT NULL AND group_id IS NOT NULL)
  ),
  CHECK (role <> 'unit_leader' OR unit_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_membership
  ON partner_memberships(user_id) WHERE active = 1;

CREATE INDEX IF NOT EXISTS idx_partner_membership_scope
  ON partner_memberships(age_group_id, group_id, unit_id, active);

CREATE TABLE IF NOT EXISTS partner_leader_appointments (
  id TEXT PRIMARY KEY,
  membership_id TEXT NOT NULL REFERENCES partner_memberships(id),
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  role TEXT NOT NULL CHECK (role IN ('group_leader', 'unit_leader')),
  age_group_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  unit_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  ended_by TEXT REFERENCES partner_profiles(id),
  replaced_by_id TEXT REFERENCES partner_leader_appointments(id),
  CHECK (role <> 'unit_leader' OR unit_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_group_leader
  ON partner_leader_appointments(group_id) WHERE role = 'group_leader' AND ended_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_unit_leader
  ON partner_leader_appointments(unit_id) WHERE role = 'unit_leader' AND ended_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_invitations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  intended_recipient_hash TEXT,
  inviter_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  role TEXT NOT NULL CHECK (role IN ('group_leader', 'unit_leader', 'member')),
  age_group_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  unit_id TEXT,
  replacement_appointment_id TEXT REFERENCES partner_leader_appointments(id),
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  accepted_by_user_id TEXT REFERENCES partner_profiles(id),
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TEXT NOT NULL,
  CHECK (role <> 'unit_leader' OR unit_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_partner_invitation_scope
  ON partner_invitations(age_group_id, group_id, unit_id, created_at);

CREATE TABLE IF NOT EXISTS partner_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_partner_session_user
  ON partner_sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS partner_availability (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  date TEXT NOT NULL,
  slot TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('available', 'unavailable', 'unsure', 'unknown')),
  private_note TEXT,
  recorded_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  recorded_reason TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, date, slot)
);

CREATE INDEX IF NOT EXISTS idx_partner_availability_scope
  ON partner_availability(age_group_id, date, slot);

CREATE TABLE IF NOT EXISTS partner_planning_weeks (
  id TEXT PRIMARY KEY,
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  week_start TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'preparing' CHECK (state IN ('preparing', 'open', 'published', 'in_progress', 'closed')),
  revision INTEGER NOT NULL DEFAULT 1,
  published_revision INTEGER,
  published_at TEXT,
  published_by_user_id TEXT REFERENCES partner_profiles(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(age_group_id, week_start)
);

CREATE TABLE IF NOT EXISTS partner_assignments (
  id TEXT PRIMARY KEY,
  planning_week_id TEXT NOT NULL REFERENCES partner_planning_weeks(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  location_id INTEGER REFERENCES locations(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'changed', 'cancelled')),
  exception_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  published_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (start_time < end_time)
);

CREATE INDEX IF NOT EXISTS idx_partner_assignment_scope
  ON partner_assignments(age_group_id, date, start_time, end_time, status);

CREATE TABLE IF NOT EXISTS partner_assignment_members (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES partner_assignments(id),
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  seat_number INTEGER NOT NULL,
  group_id_snapshot TEXT NOT NULL,
  unit_id_snapshot TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  replaced_by_id TEXT REFERENCES partner_assignment_members(id),
  confirmation_status TEXT NOT NULL DEFAULT 'not_requested'
    CHECK (confirmation_status IN ('not_requested', 'awaiting', 'confirmed', 'plans_changed')),
  confirmation_note TEXT,
  confirmation_version INTEGER NOT NULL DEFAULT 0,
  responded_at TEXT,
  recorded_by_user_id TEXT REFERENCES partner_profiles(id),
  recorded_method TEXT,
  created_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_assignment_seat
  ON partner_assignment_members(assignment_id, seat_number) WHERE active = 1;

CREATE INDEX IF NOT EXISTS idx_partner_assignment_member_user
  ON partner_assignment_members(user_id, active, assignment_id);

CREATE TABLE IF NOT EXISTS partner_audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES partner_profiles(id),
  age_group_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_partner_audit_scope
  ON partner_audit_events(age_group_id, created_at);

COMMIT;
