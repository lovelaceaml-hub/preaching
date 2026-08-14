import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import {
  DATABASE_DEADLINE_CODE,
  DATABASE_QUERY_DEADLINE_MS,
  DATABASE_SLOW_QUERY_MS,
  DATABASE_TRANSACTION_DEADLINE_MS,
  createServerlessPostgresClient,
} from "@/lib/db/connection";

export interface SqlRunResult {
  changes: number;
}

/**
 * Options for a single transaction. `deadlineMs` replaces
 * `DATABASE_TRANSACTION_DEADLINE_MS` for that one call and is still charged
 * from the moment the caller asked, queue wait included. It exists for the rare
 * body whose honest floor is longer than the default — the critical-data backup
 * reads every table in one snapshot — and must always stay inside the calling
 * route's own platform budget, or the platform kills the request before the
 * deadline can fire and recycle the client.
 *
 * Only the outermost Postgres transaction honors it: `SqliteSql` has no
 * deadline machinery, and the unserialized handle a transaction body receives
 * has no deadline of its own for an override to change.
 */
export interface PartnerTransactionOptions {
  deadlineMs?: number;
}

export interface PartnerSql {
  readonly dialect: "sqlite" | "postgres";
  all<T extends Record<string, unknown>>(query: string, params?: unknown[]): Promise<T[]>;
  get<T extends Record<string, unknown>>(query: string, params?: unknown[]): Promise<T | undefined>;
  run(query: string, params?: unknown[]): Promise<SqlRunResult>;
  transaction<T>(
    work: (tx: PartnerSql) => Promise<T>,
    options?: PartnerTransactionOptions,
  ): Promise<T>;
}

const MIGRATION_VERSION = 13;
const REQUIRED_POSTGRES_SCHEMA_VERSION = 1025;

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS partner_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS partner_profiles (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    member_title TEXT CHECK (
      member_title IS NULL
      OR member_title IN ('pastor','elder','missionary','deacon','brother','sister')
    ),
    login_name_normalized TEXT,
    username TEXT,
    username_normalized TEXT,
    username_set_at TEXT,
    language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','es')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    deleted_at TEXT,
    deleted_by_user_id TEXT REFERENCES partner_profiles(id),
    deletion_reason TEXT,
    support_notification_email_ciphertext BLOB,
    support_notification_email_iv BLOB,
    support_notification_email_tag BLOB,
    support_notification_email_key_version INTEGER,
    support_notification_email_masked TEXT,
    support_notification_email_consented_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_username
    ON partner_profiles(username_normalized)
    WHERE username_normalized IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS partner_identities (
    recipient_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS partner_age_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    deleted_at TEXT,
    deleted_by_user_id TEXT REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_age_group_name_active
    ON partner_age_groups(name) WHERE archived_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_groups (
    id TEXT PRIMARY KEY,
    age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    deleted_at TEXT,
    deleted_by_user_id TEXT REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(id, age_group_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_group_name_active
    ON partner_groups(age_group_id, name) WHERE archived_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_units (
    id TEXT PRIMARY KEY,
    age_group_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    deleted_at TEXT,
    deleted_by_user_id TEXT REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (group_id, age_group_id) REFERENCES partner_groups(id, age_group_id),
    UNIQUE(id, group_id, age_group_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_unit_name_active
    ON partner_units(group_id, name) WHERE archived_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_memberships (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    role TEXT NOT NULL CHECK (role IN ('app_admin','group_leader','unit_leader','member')),
    age_group_id TEXT,
    group_id TEXT,
    unit_id TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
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
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_membership
    ON partner_memberships(user_id) WHERE active = 1`,
  `CREATE INDEX IF NOT EXISTS idx_partner_membership_scope
    ON partner_memberships(age_group_id, group_id, unit_id, active)`,
  `CREATE TABLE IF NOT EXISTS partner_leader_appointments (
    id TEXT PRIMARY KEY,
    membership_id TEXT NOT NULL REFERENCES partner_memberships(id),
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    role TEXT NOT NULL CHECK (role IN ('group_leader','unit_leader')),
    age_group_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    unit_id TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    ended_by TEXT REFERENCES partner_profiles(id),
    replaced_by_id TEXT REFERENCES partner_leader_appointments(id),
    CHECK (role <> 'unit_leader' OR unit_id IS NOT NULL)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_group_leader
    ON partner_leader_appointments(group_id) WHERE role = 'group_leader' AND ended_at IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_unit_leader
    ON partner_leader_appointments(unit_id) WHERE role = 'unit_leader' AND ended_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_invitations (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    intended_recipient_hash TEXT,
    recipient_label TEXT CHECK (
      recipient_label IS NULL
      OR length(trim(recipient_label)) BETWEEN 2 AND 80
    ),
    recipient_title TEXT CHECK (
      recipient_title IS NULL
      OR recipient_title IN ('pastor','elder','missionary','deacon','brother','sister')
    ),
    inviter_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    role TEXT NOT NULL CHECK (role IN ('group_leader','unit_leader','member')),
    age_group_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    unit_id TEXT,
    replacement_appointment_id TEXT REFERENCES partner_leader_appointments(id),
    grant_app_admin INTEGER NOT NULL DEFAULT 0 CHECK (grant_app_admin IN (0,1)),
    grant_group_leader INTEGER NOT NULL DEFAULT 0 CHECK (grant_group_leader IN (0,1)),
    grant_unit_leader INTEGER NOT NULL DEFAULT 0 CHECK (grant_unit_leader IN (0,1)),
    group_replacement_appointment_id TEXT REFERENCES partner_leader_appointments(id),
    unit_replacement_appointment_id TEXT REFERENCES partner_leader_appointments(id),
    contact_ciphertext BLOB,
    contact_iv BLOB,
    contact_tag BLOB,
    contact_key_version INTEGER,
    masked_email TEXT,
    masked_phone TEXT,
    delivery_status TEXT NOT NULL DEFAULT 'not_requested',
    delivery_error_code TEXT,
    delivery_attempted_at TEXT,
    delivered_at TEXT,
    contacts_purge_after TEXT,
    phone_reminder_consent_at TEXT,
    expires_at TEXT NOT NULL,
    accepted_at TEXT,
    accepted_by_user_id TEXT REFERENCES partner_profiles(id),
    revoked_at TEXT,
    revoked_by_user_id TEXT REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL,
    CHECK (role <> 'unit_leader' OR unit_id IS NOT NULL)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_invitation_scope
    ON partner_invitations(age_group_id, group_id, unit_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS partner_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    expires_at TEXT NOT NULL,
    renewed_at TEXT,
    revoked_at TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_session_user ON partner_sessions(user_id, expires_at)`,
  `CREATE TABLE IF NOT EXISTS partner_pin_credentials (
    user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id) ON DELETE CASCADE,
    pin_salt BLOB NOT NULL CHECK (length(pin_salt) = 16),
    pin_hash BLOB NOT NULL CHECK (length(pin_hash) = 64),
    algorithm TEXT NOT NULL DEFAULT 'scrypt-v1' CHECK (algorithm = 'scrypt-v1'),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_used_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS partner_password_credentials (
    user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id) ON DELETE CASCADE,
    password_salt BLOB NOT NULL CHECK (length(password_salt) = 16),
    password_hash BLOB NOT NULL CHECK (length(password_hash) = 64),
    algorithm TEXT NOT NULL DEFAULT 'scrypt-v1' CHECK (algorithm = 'scrypt-v1'),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_used_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS partner_availability (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
    date TEXT NOT NULL,
    slot TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('available','unavailable','unsure','unknown')),
    private_note TEXT,
    recorded_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    recorded_reason TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, date, slot)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_availability_scope
    ON partner_availability(age_group_id, date, slot)`,
  `CREATE TABLE IF NOT EXISTS partner_planning_weeks (
    id TEXT PRIMARY KEY,
    age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
    week_start TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'preparing' CHECK (state IN ('preparing','open','published','in_progress','closed')),
    revision INTEGER NOT NULL DEFAULT 1,
    published_revision INTEGER,
    published_at TEXT,
    published_by_user_id TEXT REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(age_group_id, week_start)
  )`,
  `CREATE TABLE IF NOT EXISTS partner_assignments (
    id TEXT PRIMARY KEY,
    planning_week_id TEXT NOT NULL REFERENCES partner_planning_weeks(id),
    age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    location_id INTEGER REFERENCES locations(id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','changed','cancelled')),
    origin TEXT NOT NULL DEFAULT 'leader' CHECK (origin IN ('leader','member')),
    leader_review_status TEXT NOT NULL DEFAULT 'confirmed'
      CHECK (leader_review_status IN ('pending','confirmed','changes_requested','cancelled')),
    leader_reviewed_at TEXT,
    leader_reviewed_by_user_id TEXT REFERENCES partner_profiles(id),
    exception_reason TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    published_at TEXT,
    cancelled_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (start_time < end_time)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_assignment_scope
    ON partner_assignments(age_group_id, date, start_time, end_time, status)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_assignment_member_review
    ON partner_assignments(age_group_id, leader_review_status, date, start_time)`,
  `CREATE TABLE IF NOT EXISTS partner_assignment_members (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES partner_assignments(id),
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    seat_number INTEGER NOT NULL,
    group_id_snapshot TEXT NOT NULL,
    unit_id_snapshot TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
    replaced_by_id TEXT REFERENCES partner_assignment_members(id),
    confirmation_status TEXT NOT NULL DEFAULT 'not_requested'
      CHECK (confirmation_status IN ('not_requested','awaiting','confirmed','plans_changed')),
    confirmation_note TEXT,
    confirmation_version INTEGER NOT NULL DEFAULT 0,
    responded_at TEXT,
    recorded_by_user_id TEXT REFERENCES partner_profiles(id),
    recorded_method TEXT,
    created_at TEXT NOT NULL,
    ended_at TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_assignment_seat
    ON partner_assignment_members(assignment_id, seat_number) WHERE active = 1`,
  `CREATE INDEX IF NOT EXISTS idx_partner_assignment_member_user
    ON partner_assignment_members(user_id, active, assignment_id)`,
  `CREATE TABLE IF NOT EXISTS partner_webauthn_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    credential_id BLOB NOT NULL UNIQUE,
    public_key BLOB NOT NULL,
    public_key_algorithm INTEGER NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
    transports TEXT NOT NULL DEFAULT '[]',
    discoverable INTEGER NOT NULL DEFAULT 1 CHECK (discoverable IN (0,1)),
    backup_eligible INTEGER NOT NULL DEFAULT 0 CHECK (backup_eligible IN (0,1)),
    backup_state INTEGER NOT NULL DEFAULT 0 CHECK (backup_state IN (0,1)),
    authenticator_attachment TEXT,
    credential_label TEXT,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_active_webauthn_credentials
    ON partner_webauthn_credentials(user_id, last_used_at) WHERE revoked_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_webauthn_challenges (
    id TEXT PRIMARY KEY,
    challenge_hash BLOB NOT NULL UNIQUE,
    ceremony TEXT NOT NULL CHECK (ceremony IN ('registration','authentication')),
    user_id TEXT REFERENCES partner_profiles(id),
    expected_origin TEXT NOT NULL,
    rp_id TEXT NOT NULL,
    registration_context TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_open_webauthn_challenges
    ON partner_webauthn_challenges(expires_at) WHERE consumed_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_restricted_enrollment_sessions (
    id TEXT PRIMARY KEY,
    token_hash BLOB NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    purpose TEXT NOT NULL CHECK (purpose IN ('invitation','recovery','bootstrap')),
    invitation_id TEXT REFERENCES partner_invitations(id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_open_enrollment_sessions
    ON partner_restricted_enrollment_sessions(user_id, expires_at) WHERE consumed_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_auth_rate_buckets (
    bucket_key BLOB PRIMARY KEY,
    operation TEXT NOT NULL,
    window_started_at TEXT NOT NULL,
    window_expires_at TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    blocked_until TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_expired_rate_buckets
    ON partner_auth_rate_buckets(window_expires_at)`,
  `CREATE TABLE IF NOT EXISTS partner_audit_events (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT REFERENCES partner_profiles(id),
    age_group_id TEXT,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    before_json TEXT,
    after_json TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_audit_scope
    ON partner_audit_events(age_group_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS partner_mutation_requests (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT REFERENCES partner_profiles(id) ON DELETE CASCADE,
    operation TEXT NOT NULL,
    idempotency_key_hash BLOB NOT NULL,
    state TEXT NOT NULL DEFAULT 'processing' CHECK (state IN ('processing','completed','failed')),
    response_json TEXT,
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    UNIQUE(actor_user_id, operation, idempotency_key_hash)
  )`,
  `CREATE TABLE IF NOT EXISTS partner_deletion_tombstones (
    id TEXT PRIMARY KEY,
    resource_type TEXT NOT NULL CHECK (resource_type IN ('member','age_group','group','unit')),
    resource_id TEXT NOT NULL,
    tombstone_label TEXT NOT NULL,
    deleted_by_user_id TEXT REFERENCES partner_profiles(id),
    impact_json TEXT NOT NULL DEFAULT '{}',
    deleted_at TEXT NOT NULL,
    UNIQUE(resource_type, resource_id)
  )`,
  `CREATE TABLE IF NOT EXISTS partner_support_requests (
    id TEXT PRIMARY KEY,
    requester_user_id TEXT REFERENCES partner_profiles(id) ON DELETE SET NULL,
    category TEXT NOT NULL CHECK (category IN ('suggestion','error','account_help','other')),
    message TEXT NOT NULL,
    reply_contact_ciphertext BLOB,
    reply_contact_iv BLOB,
    reply_contact_tag BLOB,
    reply_contact_key_version INTEGER,
    masked_reply_contact TEXT,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved','closed')),
    request_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    resolved_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_support_inbox
    ON partner_support_requests(status, created_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_support_request_key
    ON partner_support_requests(request_id)
    WHERE request_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS partner_ministry_contacts (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
    initial_assignment_id TEXT REFERENCES partner_assignments(id),
    initial_location_id INTEGER REFERENCES locations(id),
    visibility TEXT NOT NULL DEFAULT 'group' CHECK (visibility IN ('collaborators','group')),
    status TEXT NOT NULL DEFAULT 'follow_up' CHECK (status IN ('follow_up','studying','active','dnc','closed')),
    response_rating INTEGER CHECK (response_rating BETWEEN 1 AND 5),
    follow_up_due_at TEXT,
    last_activity_at TEXT NOT NULL,
    encrypted_payload BLOB NOT NULL,
    encryption_iv BLOB NOT NULL,
    encryption_auth_tag BLOB NOT NULL,
    encryption_key_version INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ministry_contacts_owner
    ON partner_ministry_contacts(owner_user_id, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ministry_contacts_scope
    ON partner_ministry_contacts(age_group_id, visibility, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ministry_contacts_follow_up
    ON partner_ministry_contacts(follow_up_due_at)`,
  `CREATE TABLE IF NOT EXISTS partner_ministry_contact_collaborators (
    contact_id TEXT NOT NULL REFERENCES partner_ministry_contacts(id),
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    source TEXT NOT NULL CHECK (source IN ('assignment','manual')),
    collaborator_role TEXT NOT NULL DEFAULT 'partner'
      CHECK (collaborator_role IN ('partner','bible_teacher')),
    added_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    added_at TEXT NOT NULL,
    removed_at TEXT,
    PRIMARY KEY (contact_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ministry_collaborator_user
    ON partner_ministry_contact_collaborators(user_id, contact_id)`,
  `CREATE TABLE IF NOT EXISTS partner_assignment_reports (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL UNIQUE REFERENCES partner_assignments(id),
    age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
    location_id INTEGER REFERENCES locations(id),
    created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed')),
    outcome TEXT CHECK (outcome IN ('no_new_contact','contact_activity','mixed')),
    contact_count INTEGER NOT NULL DEFAULT 0 CHECK (contact_count >= 0),
    activity_count INTEGER NOT NULL DEFAULT 0 CHECK (activity_count >= 0),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    completed_at TEXT,
    completed_by_user_id TEXT REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS partner_assignment_report_members (
    report_id TEXT NOT NULL REFERENCES partner_assignment_reports(id),
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    added_at TEXT NOT NULL,
    PRIMARY KEY (report_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_assignment_report_member
    ON partner_assignment_report_members(user_id, report_id)`,
  `CREATE TABLE IF NOT EXISTS partner_ministry_events (
    id TEXT PRIMARY KEY,
    contact_id TEXT NOT NULL REFERENCES partner_ministry_contacts(id),
    report_id TEXT REFERENCES partner_assignment_reports(id),
    actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    event_type TEXT NOT NULL CHECK (
      event_type IN (
        'contact_created','call','text','visit','study','study_scheduled',
        'church_visit','follow_up_scheduled','status_changed'
      )
    ),
    occurred_at TEXT NOT NULL,
    scheduled_for TEXT,
    response_rating INTEGER CHECK (response_rating BETWEEN 1 AND 5),
    encrypted_payload BLOB NOT NULL,
    encryption_iv BLOB NOT NULL,
    encryption_auth_tag BLOB NOT NULL,
    encryption_key_version INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ministry_events_contact
    ON partner_ministry_events(contact_id, occurred_at DESC, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_partner_ministry_events_schedule
    ON partner_ministry_events(scheduled_for)`,
  `CREATE TABLE IF NOT EXISTS partner_ministry_event_subjects (
    event_id TEXT NOT NULL REFERENCES partner_ministry_events(id),
    curriculum_key TEXT NOT NULL CHECK (curriculum_key IN ('ea','som','pa')),
    subject_number INTEGER NOT NULL CHECK (subject_number > 0),
    PRIMARY KEY (event_id, curriculum_key, subject_number)
  )`,
  `CREATE TRIGGER IF NOT EXISTS partner_ministry_events_no_update
    BEFORE UPDATE ON partner_ministry_events
    BEGIN
      SELECT RAISE(ABORT, 'partner ministry events are append-only');
    END`,
  `CREATE TRIGGER IF NOT EXISTS partner_ministry_events_no_delete
    BEFORE DELETE ON partner_ministry_events
    BEGIN
      SELECT RAISE(ABORT, 'partner ministry events are append-only');
    END`,
  `CREATE TRIGGER IF NOT EXISTS partner_ministry_event_subjects_no_update
    BEFORE UPDATE ON partner_ministry_event_subjects
    BEGIN
      SELECT RAISE(ABORT, 'partner ministry event subjects are append-only');
    END`,
  `CREATE TRIGGER IF NOT EXISTS partner_ministry_event_subjects_no_delete
    BEFORE DELETE ON partner_ministry_event_subjects
    BEGIN
      SELECT RAISE(ABORT, 'partner ministry event subjects are append-only');
    END`,
  `CREATE TABLE IF NOT EXISTS partner_assignment_report_contacts (
    report_id TEXT NOT NULL REFERENCES partner_assignment_reports(id),
    contact_id TEXT NOT NULL REFERENCES partner_ministry_contacts(id),
    link_type TEXT NOT NULL CHECK (link_type IN ('new','existing')),
    linked_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    linked_at TEXT NOT NULL,
    PRIMARY KEY (report_id, contact_id)
  )`,
  `CREATE TABLE IF NOT EXISTS partner_preaching_count_events (
    id TEXT PRIMARY KEY,
    report_id TEXT NOT NULL REFERENCES partner_assignment_reports(id),
    actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    audience_category TEXT NOT NULL CHECK (
      audience_category IN ('male_adult','female_adult','young_adult','student')
    ),
    audience_segment TEXT NOT NULL,
    delta INTEGER NOT NULL CHECK (delta IN (-1,1)),
    created_at TEXT NOT NULL,
    CHECK (
      (
        audience_category IN ('male_adult','female_adult')
        AND audience_segment IN ('20s','30s','40s','50s','60s','70s')
      )
      OR
      (
        audience_category = 'young_adult'
        AND audience_segment IN (
          'office_worker_m','office_worker_f',
          'university_student_m','university_student_f'
        )
      )
      OR
      (
        audience_category = 'student'
        AND audience_segment IN (
          'high_school_m','high_school_f','middle_school_m','middle_school_f'
        )
      )
    )
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_preaching_count_report
    ON partner_preaching_count_events(
      report_id, audience_category, audience_segment, created_at
    )`,
  `CREATE TRIGGER IF NOT EXISTS partner_preaching_counts_no_update
    BEFORE UPDATE ON partner_preaching_count_events
    BEGIN
      SELECT RAISE(ABORT, 'partner preaching count events are append-only');
    END`,
  `CREATE TRIGGER IF NOT EXISTS partner_preaching_counts_no_delete
    BEFORE DELETE ON partner_preaching_count_events
    BEGIN
      SELECT RAISE(ABORT, 'partner preaching count events are append-only');
    END`,
  `CREATE TABLE IF NOT EXISTS partner_notifications (
    id TEXT PRIMARY KEY,
    recipient_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    notification_type TEXT NOT NULL CHECK (
      notification_type IN (
        'member_assignment_created','member_assignment_changed',
        'member_assignment_cancelled','partner_invited',
        'partner_joined','leader_reviewed'
      )
    ),
    resource_type TEXT NOT NULL CHECK (
      resource_type IN ('assignment','partner_invite','join_application')
    ),
    resource_id TEXT NOT NULL,
    dedupe_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT,
    UNIQUE(recipient_user_id, dedupe_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_notifications_recipient
    ON partner_notifications(recipient_user_id, read_at, created_at)`,
  `CREATE TABLE IF NOT EXISTS partner_availability_preferences (
    user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id),
    requires_weekly_confirmation INTEGER NOT NULL DEFAULT 0
      CHECK (requires_weekly_confirmation IN (0,1)),
    updated_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS partner_member_preaching_profiles (
    user_id TEXT PRIMARY KEY REFERENCES partner_profiles(id),
    preferred_location_id INTEGER REFERENCES locations(id),
    encrypted_payload BLOB NOT NULL,
    encryption_iv BLOB NOT NULL,
    encryption_auth_tag BLOB NOT NULL,
    encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS partner_calendar_feeds (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_calendar_feed
    ON partner_calendar_feeds(user_id)
    WHERE revoked_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_group_join_links (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
    group_id TEXT NOT NULL REFERENCES partner_groups(id),
    unit_id TEXT REFERENCES partner_units(id),
    created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    revoked_by_user_id TEXT REFERENCES partner_profiles(id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_group_join_scope
    ON partner_group_join_links(group_id, COALESCE(unit_id, ''))
    WHERE revoked_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS partner_group_join_applications (
    id TEXT PRIMARY KEY,
    join_link_id TEXT NOT NULL REFERENCES partner_group_join_links(id),
    receipt_token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','reviewing','approved','declined')),
    encrypted_payload BLOB NOT NULL,
    encryption_iv BLOB NOT NULL,
    encryption_auth_tag BLOB NOT NULL,
    encryption_key_version INTEGER NOT NULL CHECK (encryption_key_version > 0),
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by_user_id TEXT REFERENCES partner_profiles(id),
    review_reason TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_group_join_application_queue
    ON partner_group_join_applications(join_link_id, status, created_at)`,
];

function sqlitePath(): string {
  return process.env.SQLITE_PATH ?? path.join(process.cwd(), "data", "preaching.db");
}

class SqliteSql implements PartnerSql {
  readonly dialect = "sqlite" as const;

  constructor(private readonly db: Database.Database, migrate = true) {
    if (migrate) this.applyMigrations();
  }

  private applyMigrations() {
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA_STATEMENTS[0]);
    const row = this.db.prepare("SELECT MAX(version) AS version FROM partner_schema_migrations").get() as
      | { version: number | null }
      | undefined;
    if ((row?.version ?? 0) >= MIGRATION_VERSION) return;
    const migrate = this.db.transaction(() => {
      const tableExists = (name: string) => Boolean(
        this.db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(name),
      );
      // Existing local previews can predate columns used by later indexes.
      // Add those columns before replaying the idempotent schema statements.
      if (tableExists("partner_profiles")) {
        const columns = this.db
          .prepare("PRAGMA table_info(partner_profiles)")
          .all() as Array<{ name: string }>;
        if (!columns.some((column) => column.name === "username_normalized")) {
          this.db.exec("ALTER TABLE partner_profiles ADD COLUMN username_normalized TEXT");
        }
      }
      if (tableExists("partner_assignments")) {
        const columns = this.db
          .prepare("PRAGMA table_info(partner_assignments)")
          .all() as Array<{ name: string }>;
        if (!columns.some((column) => column.name === "origin")) {
          this.db.exec(
            "ALTER TABLE partner_assignments ADD COLUMN origin TEXT NOT NULL DEFAULT 'leader' CHECK (origin IN ('leader','member'))",
          );
        }
        if (!columns.some((column) => column.name === "leader_review_status")) {
          this.db.exec(
            "ALTER TABLE partner_assignments ADD COLUMN leader_review_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (leader_review_status IN ('pending','confirmed','changes_requested','cancelled'))",
          );
        }
      }
      for (const statement of SCHEMA_STATEMENTS.slice(1)) this.db.exec(statement);
      const invitationColumns = this.db
        .prepare("PRAGMA table_info(partner_invitations)")
        .all() as Array<{ name: string }>;
      if (!invitationColumns.some((column) => column.name === "recipient_label")) {
        this.db.exec(
          "ALTER TABLE partner_invitations ADD COLUMN recipient_label TEXT CHECK (recipient_label IS NULL OR length(trim(recipient_label)) BETWEEN 2 AND 80)",
        );
      }
      if (!invitationColumns.some((column) => column.name === "recipient_title")) {
        this.db.exec(
          "ALTER TABLE partner_invitations ADD COLUMN recipient_title TEXT CHECK (recipient_title IS NULL OR recipient_title IN ('pastor','elder','missionary','deacon','brother','sister'))",
        );
      }
      const invitationAdditions = [
        ["grant_app_admin", "INTEGER NOT NULL DEFAULT 0 CHECK (grant_app_admin IN (0,1))"],
        ["grant_group_leader", "INTEGER NOT NULL DEFAULT 0 CHECK (grant_group_leader IN (0,1))"],
        ["grant_unit_leader", "INTEGER NOT NULL DEFAULT 0 CHECK (grant_unit_leader IN (0,1))"],
        ["group_replacement_appointment_id", "TEXT REFERENCES partner_leader_appointments(id)"],
        ["unit_replacement_appointment_id", "TEXT REFERENCES partner_leader_appointments(id)"],
        ["contact_ciphertext", "BLOB"],
        ["contact_iv", "BLOB"],
        ["contact_tag", "BLOB"],
        ["contact_key_version", "INTEGER"],
        ["masked_email", "TEXT"],
        ["masked_phone", "TEXT"],
        ["delivery_status", "TEXT NOT NULL DEFAULT 'not_requested'"],
        ["delivery_error_code", "TEXT"],
        ["delivery_attempted_at", "TEXT"],
        ["delivered_at", "TEXT"],
        ["contacts_purge_after", "TEXT"],
        ["phone_reminder_consent_at", "TEXT"],
      ] as const;
      for (const [column, definition] of invitationAdditions) {
        if (!invitationColumns.some((existing) => existing.name === column)) {
          this.db.exec(`ALTER TABLE partner_invitations ADD COLUMN ${column} ${definition}`);
        }
      }
      const profileColumns = this.db
        .prepare("PRAGMA table_info(partner_profiles)")
        .all() as Array<{ name: string }>;
      if (!profileColumns.some((column) => column.name === "member_title")) {
        this.db.exec(
          "ALTER TABLE partner_profiles ADD COLUMN member_title TEXT CHECK (member_title IS NULL OR member_title IN ('pastor','elder','missionary','deacon','brother','sister'))",
        );
      }
      if (!profileColumns.some((column) => column.name === "login_name_normalized")) {
        this.db.exec("ALTER TABLE partner_profiles ADD COLUMN login_name_normalized TEXT");
      }
      const profileAdditions = [
        ["username", "TEXT"],
        ["username_normalized", "TEXT"],
        ["username_set_at", "TEXT"],
        ["deleted_at", "TEXT"],
        ["deleted_by_user_id", "TEXT REFERENCES partner_profiles(id)"],
        ["deletion_reason", "TEXT"],
        ["support_notification_email_ciphertext", "BLOB"],
        ["support_notification_email_iv", "BLOB"],
        ["support_notification_email_tag", "BLOB"],
        ["support_notification_email_key_version", "INTEGER"],
        ["support_notification_email_masked", "TEXT"],
        ["support_notification_email_consented_at", "TEXT"],
      ] as const;
      for (const [column, definition] of profileAdditions) {
        if (!profileColumns.some((existing) => existing.name === column)) {
          this.db.exec(`ALTER TABLE partner_profiles ADD COLUMN ${column} ${definition}`);
        }
      }
      const assignmentColumns = this.db
        .prepare("PRAGMA table_info(partner_assignments)")
        .all() as Array<{ name: string }>;
      const assignmentAdditions = [
        ["origin", "TEXT NOT NULL DEFAULT 'leader' CHECK (origin IN ('leader','member'))"],
        [
          "leader_review_status",
          "TEXT NOT NULL DEFAULT 'confirmed' CHECK (leader_review_status IN ('pending','confirmed','changes_requested','cancelled'))",
        ],
        ["leader_reviewed_at", "TEXT"],
        ["leader_reviewed_by_user_id", "TEXT REFERENCES partner_profiles(id)"],
      ] as const;
      for (const [column, definition] of assignmentAdditions) {
        if (!assignmentColumns.some((existing) => existing.name === column)) {
          this.db.exec(`ALTER TABLE partner_assignments ADD COLUMN ${column} ${definition}`);
        }
      }
      const collaboratorColumns = this.db
        .prepare("PRAGMA table_info(partner_ministry_contact_collaborators)")
        .all() as Array<{ name: string }>;
      if (!collaboratorColumns.some((column) => column.name === "collaborator_role")) {
        this.db.exec(
          "ALTER TABLE partner_ministry_contact_collaborators ADD COLUMN collaborator_role TEXT NOT NULL DEFAULT 'partner' CHECK (collaborator_role IN ('partner','bible_teacher'))",
        );
      }
      this.db.exec(
        "UPDATE partner_profiles SET login_name_normalized = lower(trim(display_name)) WHERE login_name_normalized IS NULL",
      );
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS idx_partner_active_login_name ON partner_profiles(login_name_normalized) WHERE active = 1",
      );
      this.db.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_username ON partner_profiles(username_normalized) WHERE username_normalized IS NOT NULL",
      );
      for (const table of ["partner_age_groups", "partner_groups", "partner_units"]) {
        const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
        if (!columns.some((column) => column.name === "deleted_at")) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN deleted_at TEXT`);
        }
        if (!columns.some((column) => column.name === "deleted_by_user_id")) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN deleted_by_user_id TEXT REFERENCES partner_profiles(id)`);
        }
      }
      const sessionColumns = this.db
        .prepare("PRAGMA table_info(partner_sessions)")
        .all() as Array<{ name: string }>;
      if (!sessionColumns.some((column) => column.name === "renewed_at")) {
        this.db.exec("ALTER TABLE partner_sessions ADD COLUMN renewed_at TEXT");
      }
      this.db
        .prepare("INSERT INTO partner_schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(MIGRATION_VERSION, new Date().toISOString());
    });
    migrate();
  }

  async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(query).all(...params) as T[];
  }

  async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return this.db.prepare(query).get(...params) as T | undefined;
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    const result = this.db.prepare(query).run(...params);
    return { changes: result.changes };
  }

  /**
   * `PartnerTransactionOptions` is accepted by the interface and ignored here:
   * SQLite is a local file with no deadline machinery for an override to
   * adjust, so the parameter is left off rather than taken and discarded.
   */
  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = await work(new SqliteSql(this.db, false));
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function pgQuery(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

type PgClient = ReturnType<typeof postgres>;

function deadlineExceeded(label: string, deadlineMs: number): Error {
  return Object.assign(
    new Error(`Database operation exceeded its ${deadlineMs}ms deadline: ${label}`),
    { code: DATABASE_DEADLINE_CODE },
  );
}

/** Log-safe shorthand for a statement: no parameter values ever leave here. */
function statementLabel(query: string): string {
  const collapsed = query.replace(/\s+/g, " ").trim();
  return collapsed.length > 80 ? `${collapsed.slice(0, 80)}…` : collapsed;
}

/**
 * The pooled client is a process-wide singleton with a single connection, and
 * nothing outside this class can stop a query that never answers — see the
 * comment on `createServerlessPostgresClient` for why. So every operation goes
 * through `schedule()`: one at a time, under a hard deadline, and a client that
 * blows the deadline is torn down rather than left to swallow the next request.
 */
class PostgresSql implements PartnerSql {
  readonly dialect = "postgres" as const;
  private ready: Promise<void> | null = null;
  /** Tail of the serialization queue. Never rejects; only sequences. */
  private queue: Promise<void> = Promise.resolve();
  private recycled = false;

  constructor(
    private readonly sql: PgClient,
    private readonly migrate = true,
    /**
     * False for the handle handed to a `transaction()` body. That body already
     * runs inside the outer operation's lock and deadline, and the handle is a
     * separate instance with its own queue, so re-locking would not deadlock —
     * it would give each inner statement a second, shorter deadline of its own.
     * A trip on one of those would call `recycle()` on the transaction handle
     * mid-transaction: `end()` on something that is not the pooled client, and
     * a torn-down connection under an in-flight `BEGIN`. So inner statements
     * bypass the guard entirely and answer to the transaction's deadline alone.
     */
    private readonly serialized = true,
  ) {}

  private async ensureReady() {
    if (!this.migrate) return;
    if (!this.ready) {
      this.ready = (async () => {
        const rows = await this.sql.unsafe<{ applied: boolean }[]>(
          `SELECT EXISTS (
             SELECT 1
             FROM partner_schema_migrations
             WHERE version = $1
           ) AS applied`,
          [REQUIRED_POSTGRES_SCHEMA_VERSION],
        );
        if (!rows[0]?.applied) {
          throw new Error(
            `Partner Scheduling database is not current through schema version ${REQUIRED_POSTGRES_SCHEMA_VERSION}.`,
          );
        }
      })();
    }
    try {
      await this.ready;
    } catch (error) {
      // Never memoize a failed probe: a single bad moment would otherwise
      // poison this warm instance until the platform recycled it.
      this.ready = null;
      throw error;
    }
  }

  private schedule<T>(label: string, deadlineMs: number, work: () => Promise<T>): Promise<T> {
    if (!this.serialized) return work();
    const queuedAt = Date.now();
    const result = this.queue.then(() => this.runBounded(label, deadlineMs, queuedAt, work));
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async runBounded<T>(
    label: string,
    deadlineMs: number,
    queuedAt: number,
    work: () => Promise<T>,
  ): Promise<T> {
    const startedAt = Date.now();
    const waitedMs = startedAt - queuedAt;
    // The deadline is charged from the moment the caller asked, not from the
    // moment the lock came free, so time spent queued behind other operations
    // counts against it.
    const remainingMs = deadlineMs - waitedMs;
    if (remainingMs <= 0) {
      console.warn("database_deadline_exceeded", {
        statement: label,
        deadlineMs,
        waitedMs,
        durationMs: 0,
        phase: "queued",
      });
      // No recycling here. Nothing was sent, and the connection is only as
      // suspect as whatever held the lock — which tears the client down itself
      // if it was the one that wedged.
      throw deadlineExceeded(label, deadlineMs);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    try {
      return await new Promise<T>((resolve, reject) => {
        timer = setTimeout(() => {
          expired = true;
          console.warn("database_deadline_exceeded", {
            statement: label,
            deadlineMs,
            waitedMs,
            durationMs: Date.now() - startedAt,
            phase: "in_flight",
          });
          this.recycle();
          reject(deadlineExceeded(label, deadlineMs));
        }, remainingMs);
        work().then(resolve, reject);
      });
    } finally {
      clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      if (!expired && durationMs >= DATABASE_SLOW_QUERY_MS) {
        console.info("database_query_slow", {
          statement: label,
          waitedMs,
          durationMs,
        });
      }
    }
  }

  /**
   * A connection that missed its deadline may never answer again, so drop it.
   * `end({ timeout: 0 })` is the only call that force-settles the promises
   * already stuck on it; releasing the singleton makes the next request build a
   * fresh client with fresh backoff state.
   */
  private recycle() {
    if (this.recycled) return;
    this.recycled = true;
    console.warn("database_client_recreated", { reason: "deadline_exceeded" });
    void this.sql.end({ timeout: 0 }).catch(() => {});
    releasePartnerDb(this);
  }

  async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    return this.schedule(statementLabel(query), DATABASE_QUERY_DEADLINE_MS, async () => {
      await this.ensureReady();
      return (await this.sql.unsafe(pgQuery(query), params as never[])) as unknown as T[];
    });
  }

  async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    const rows = await this.all<T>(query, params);
    return rows[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    return this.schedule(statementLabel(query), DATABASE_QUERY_DEADLINE_MS, async () => {
      await this.ensureReady();
      const result = await this.sql.unsafe(pgQuery(query), params as never[]);
      return { changes: result.count };
    });
  }

  async transaction<T>(
    work: (tx: PartnerSql) => Promise<T>,
    options?: PartnerTransactionOptions,
  ): Promise<T> {
    // The lock is held for the whole body, and the handle passed to it is
    // unserialized so its own queries run straight through. A caller may raise
    // the deadline for its own body; everything else about the budget —
    // charged from enqueue, recycle on an in-flight trip — is unchanged.
    const deadlineMs = options?.deadlineMs ?? DATABASE_TRANSACTION_DEADLINE_MS;
    return this.schedule("transaction", deadlineMs, async () => {
      await this.ensureReady();
      return this.sql.begin(async (tx) =>
        work(new PostgresSql(tx as unknown as PgClient, false, false)),
      ) as unknown as Promise<T>;
    });
  }
}

let singleton: PartnerSql | null = null;

/**
 * Drop a client that is no longer trustworthy. Only the instance still held as
 * the singleton may clear it, so a late trip from an already-replaced client
 * cannot throw away the healthy one that took its place.
 */
function releasePartnerDb(instance: PartnerSql): void {
  if (singleton === instance) singleton = null;
}

export function getPartnerDb(): PartnerSql {
  if (singleton) return singleton;
  if (process.env.DATABASE_URL) {
    singleton = new PostgresSql(createServerlessPostgresClient(process.env.DATABASE_URL));
  } else {
    const filename = sqlitePath();
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    const sqlite = new Database(filename);
    sqlite.pragma("journal_mode = WAL");
    singleton = new SqliteSql(sqlite);
  }
  return singleton;
}

export function setPartnerDbForTests(db: PartnerSql | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Partner database injection is test-only.");
  }
  singleton = db;
}
