-- LV Zion migration 044: shared administrator account lifecycle foundation.
-- All lifecycle records are server-only, append-only where history is required,
-- and deliberately free of plaintext recipient, token, session, or snapshot data.

BEGIN;

ALTER TABLE partner_profiles
  ADD COLUMN IF NOT EXISTS lifecycle_state TEXT,
  ADD COLUMN IF NOT EXISTS lifecycle_version BIGINT,
  ADD COLUMN IF NOT EXISTS lifecycle_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS account_revision BIGINT,
  ADD COLUMN IF NOT EXISTS transfer_in_progress BOOLEAN,
  ADD COLUMN IF NOT EXISTS transfer_revision BIGINT;

UPDATE partner_profiles
   SET lifecycle_state = COALESCE(lifecycle_state, CASE WHEN active = 1 THEN 'operational' ELSE 'deactivated' END),
       lifecycle_version = COALESCE(lifecycle_version, 1),
       lifecycle_changed_at = COALESCE(lifecycle_changed_at, updated_at::TIMESTAMPTZ),
       account_revision = COALESCE(account_revision, 1),
       transfer_in_progress = COALESCE(transfer_in_progress, FALSE),
       transfer_revision = COALESCE(transfer_revision, 1);

ALTER TABLE partner_profiles
  ALTER COLUMN lifecycle_state SET DEFAULT 'operational',
  ALTER COLUMN lifecycle_state SET NOT NULL,
  ALTER COLUMN lifecycle_version SET DEFAULT 1,
  ALTER COLUMN lifecycle_version SET NOT NULL,
  ALTER COLUMN lifecycle_changed_at SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN lifecycle_changed_at SET NOT NULL,
  ALTER COLUMN account_revision SET DEFAULT 1,
  ALTER COLUMN account_revision SET NOT NULL,
  ALTER COLUMN transfer_in_progress SET DEFAULT FALSE,
  ALTER COLUMN transfer_in_progress SET NOT NULL,
  ALTER COLUMN transfer_revision SET DEFAULT 1,
  ALTER COLUMN transfer_revision SET NOT NULL;

ALTER TABLE partner_profiles
  DROP CONSTRAINT IF EXISTS partner_profiles_lifecycle_state_check,
  ADD CONSTRAINT partner_profiles_lifecycle_state_check
    CHECK (lifecycle_state IN ('operational', 'suspended', 'deletion_review', 'deactivated')),
  DROP CONSTRAINT IF EXISTS partner_profiles_lifecycle_version_check,
  ADD CONSTRAINT partner_profiles_lifecycle_version_check CHECK (lifecycle_version > 0),
  DROP CONSTRAINT IF EXISTS partner_profiles_account_revision_check,
  ADD CONSTRAINT partner_profiles_account_revision_check CHECK (account_revision > 0),
  DROP CONSTRAINT IF EXISTS partner_profiles_transfer_revision_check,
  ADD CONSTRAINT partner_profiles_transfer_revision_check CHECK (transfer_revision > 0);

ALTER TABLE partner_sessions
  ADD COLUMN IF NOT EXISTS profile_lifecycle_version BIGINT,
  ADD COLUMN IF NOT EXISTS revocation_reason_code TEXT;

UPDATE partner_sessions session
   SET profile_lifecycle_version = COALESCE(
     session.profile_lifecycle_version,
     (SELECT profile.lifecycle_version FROM partner_profiles profile WHERE profile.id = session.user_id),
     1
   );

ALTER TABLE partner_sessions
  ALTER COLUMN profile_lifecycle_version SET DEFAULT 1,
  ALTER COLUMN profile_lifecycle_version SET NOT NULL,
  DROP CONSTRAINT IF EXISTS partner_sessions_revocation_reason_check,
  ADD CONSTRAINT partner_sessions_revocation_reason_check CHECK (
    revocation_reason_code IS NULL OR revocation_reason_code IN (
      'lifecycle_transition', 'account_suspended', 'deletion_review',
      'account_deactivated', 'admin_revoked', 'credential_changed',
      'session_expired', 'security_response'
    )
  );

CREATE INDEX IF NOT EXISTS idx_partner_active_session_lifecycle
  ON partner_sessions(user_id, profile_lifecycle_version, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_account_lifecycle_reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  requested_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'approved', 'cancelled')),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 2 AND 500),
  expected_account_revision BIGINT NOT NULL CHECK (expected_account_revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TIMESTAMPTZ,
  decided_by_user_id TEXT REFERENCES partner_profiles(id),
  decision_reason TEXT
    CHECK (decision_reason IS NULL OR char_length(trim(decision_reason)) BETWEEN 2 AND 500),
  CHECK ((state = 'pending' AND decided_at IS NULL AND decided_by_user_id IS NULL)
    OR (state IN ('approved', 'cancelled') AND decided_at IS NOT NULL AND decided_by_user_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_pending_deletion_review
  ON partner_account_lifecycle_reviews(user_id)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_partner_lifecycle_reviews_user
  ON partner_account_lifecycle_reviews(user_id, created_at DESC);

CREATE OR REPLACE FUNCTION partner_account_lifecycle_review_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Account lifecycle review history is retained';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending'
       OR NEW.decided_at IS NOT NULL
       OR NEW.decided_by_user_id IS NOT NULL
       OR NEW.decision_reason IS NOT NULL THEN
      RAISE EXCEPTION 'A lifecycle review must begin in pending state';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.expected_account_revision IS DISTINCT FROM OLD.expected_account_revision
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Account lifecycle review identity is immutable';
  END IF;
  IF OLD.state <> 'pending' THEN
    RAISE EXCEPTION 'Account lifecycle review is terminal';
  END IF;
  IF NEW.state NOT IN ('approved', 'cancelled') THEN
    RAISE EXCEPTION 'Account lifecycle review has no legal transition';
  END IF;
  IF NEW.decided_at IS NULL OR NEW.decided_by_user_id IS NULL THEN
    RAISE EXCEPTION 'A terminal lifecycle review requires a decision actor and time';
  END IF;
  NEW.decided_at := COALESCE(NEW.decided_at, CURRENT_TIMESTAMP);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_lifecycle_review_guard
  ON partner_account_lifecycle_reviews;
CREATE TRIGGER trg_partner_account_lifecycle_review_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_account_lifecycle_reviews
FOR EACH ROW EXECUTE FUNCTION public.partner_account_lifecycle_review_guard();

CREATE TABLE IF NOT EXISTS partner_account_lifecycle_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  actor_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'suspended', 'deletion_review_started', 'deletion_review_approved',
    'deletion_review_cancelled', 'deactivated', 'reactivated'
  )),
  from_state TEXT NOT NULL CHECK (from_state IN (
    'operational', 'suspended', 'deletion_review', 'deactivated'
  )),
  to_state TEXT NOT NULL CHECK (to_state IN (
    'operational', 'suspended', 'deletion_review', 'deactivated'
  )),
  account_revision BIGINT NOT NULL CHECK (account_revision > 0),
  lifecycle_version BIGINT NOT NULL CHECK (lifecycle_version > 0),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 2 AND 500),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (from_state <> to_state OR event_type = 'reactivated')
);

CREATE INDEX IF NOT EXISTS idx_partner_lifecycle_events_user
  ON partner_account_lifecycle_events(user_id, occurred_at DESC, id);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_lifecycle_event_version
  ON partner_account_lifecycle_events(user_id, lifecycle_version);

CREATE OR REPLACE FUNCTION partner_account_lifecycle_event_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Account lifecycle events are append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_lifecycle_event_guard
  ON partner_account_lifecycle_events;
CREATE TRIGGER trg_partner_account_lifecycle_event_guard
BEFORE UPDATE OR DELETE ON partner_account_lifecycle_events
FOR EACH ROW EXECUTE FUNCTION public.partner_account_lifecycle_event_guard();

CREATE TABLE IF NOT EXISTS partner_email_change_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  starting_auth_generation BIGINT NOT NULL DEFAULT 1 CHECK (starting_auth_generation > 0),
  starting_account_revision BIGINT NOT NULL DEFAULT 1 CHECK (starting_account_revision > 0),
  supersedes_request_id TEXT REFERENCES partner_email_change_requests(id),
  state TEXT NOT NULL DEFAULT 'pending_old_approval'
    CHECK (state IN (
      'pending_old_approval', 'pending_new_verification', 'completed',
      'cancelled', 'expired'
    )),
  old_email_lookup_hash BYTEA,
  old_email_ciphertext BYTEA,
  old_email_iv BYTEA,
  old_email_tag BYTEA,
  old_email_key_id TEXT,
  old_email_reference TEXT,
  new_email_lookup_hash BYTEA,
  new_email_ciphertext BYTEA,
  new_email_iv BYTEA,
  new_email_tag BYTEA,
  new_email_key_id TEXT,
  new_email_reference TEXT,
  old_completion_notice_reference TEXT,
  new_completion_notice_reference TEXT,
  old_token_reference TEXT,
  new_token_reference TEXT,
  old_token_hash BYTEA,
  old_token_key_id TEXT,
  old_token_purpose TEXT,
  new_token_hash BYTEA,
  new_token_key_id TEXT,
  new_token_purpose TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  old_approved_at TIMESTAMPTZ,
  new_verified_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  expired_at TIMESTAMPTZ,
  old_consumed_at TIMESTAMPTZ,
  new_consumed_at TIMESTAMPTZ,
  cancellation_reason TEXT CHECK (
    cancellation_reason IS NULL OR char_length(trim(cancellation_reason)) BETWEEN 2 AND 500
  ),
  expiry_reason TEXT CHECK (
    expiry_reason IS NULL OR char_length(trim(expiry_reason)) BETWEEN 2 AND 500
  ),
  CHECK (expires_at > created_at AND expires_at <= created_at + INTERVAL '24 hours'),
  CHECK ((new_email_ciphertext IS NULL AND new_email_iv IS NULL AND new_email_tag IS NULL)
    OR (new_email_ciphertext IS NOT NULL AND octet_length(new_email_iv) = 12
      AND octet_length(new_email_tag) = 16 AND new_email_key_id IS NOT NULL)),
  CHECK (new_email_ciphertext IS NULL OR new_email_reference IS NOT NULL),
  CHECK (old_email_ciphertext IS NULL OR old_email_reference IS NOT NULL),
  CHECK (old_token_hash IS NULL OR old_token_reference IS NOT NULL),
  CHECK (new_token_hash IS NULL OR new_token_reference IS NOT NULL),
  CHECK (old_token_hash IS NULL OR octet_length(old_token_hash) = 32),
  CHECK (new_token_hash IS NULL OR octet_length(new_token_hash) = 32)
  ,CHECK (old_email_lookup_hash IS NULL OR octet_length(old_email_lookup_hash) = 32)
  ,CHECK (new_email_lookup_hash IS NULL OR octet_length(new_email_lookup_hash) = 32)
  ,CHECK ((old_email_ciphertext IS NULL AND old_email_iv IS NULL AND old_email_tag IS NULL)
    OR (old_email_ciphertext IS NOT NULL AND octet_length(old_email_iv) = 12
      AND octet_length(old_email_tag) = 16 AND old_email_key_id IS NOT NULL))
  ,CHECK (old_token_hash IS NULL OR (
    old_token_key_id IS NOT NULL AND old_token_purpose = 'email_change_old_approval'
  ))
  ,CHECK (new_token_hash IS NULL OR (
    new_token_key_id IS NOT NULL AND new_token_purpose = 'email_change_new_verification'
  ))
  ,CHECK (old_token_reference IS NULL OR char_length(trim(old_token_reference)) BETWEEN 1 AND 200)
  ,CHECK (new_token_reference IS NULL OR char_length(trim(new_token_reference)) BETWEEN 1 AND 200)
  ,CHECK (old_completion_notice_reference IS NULL OR char_length(trim(old_completion_notice_reference)) BETWEEN 1 AND 200)
  ,CHECK (new_completion_notice_reference IS NULL OR char_length(trim(new_completion_notice_reference)) BETWEEN 1 AND 200)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_open_email_change_request
  ON partner_email_change_requests(user_id)
  WHERE state IN ('pending_old_approval', 'pending_new_verification');
CREATE INDEX IF NOT EXISTS idx_partner_email_change_expiry
  ON partner_email_change_requests(expires_at)
  WHERE state IN ('pending_old_approval', 'pending_new_verification');
CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_email_change_old_token_reference
  ON partner_email_change_requests(old_token_reference)
  WHERE old_token_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_email_change_new_token_reference
  ON partner_email_change_requests(new_token_reference)
  WHERE new_token_reference IS NOT NULL;

CREATE OR REPLACE FUNCTION partner_email_change_request_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Email change history is retained';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending_old_approval'
       OR NEW.old_approved_at IS NOT NULL
       OR NEW.new_verified_at IS NOT NULL
       OR NEW.completed_at IS NOT NULL
       OR NEW.cancelled_at IS NOT NULL
       OR NEW.expired_at IS NOT NULL
       OR NEW.old_consumed_at IS NOT NULL
       OR NEW.new_consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'An email change request must begin pending old approval';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'Email change request identity is immutable';
  END IF;
  IF OLD.state IN ('completed', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'Email change request is terminal';
  END IF;
  IF NEW.state NOT IN ('completed', 'cancelled', 'expired') AND (
       NEW.starting_auth_generation IS DISTINCT FROM OLD.starting_auth_generation
       OR NEW.starting_account_revision IS DISTINCT FROM OLD.starting_account_revision
       OR NEW.supersedes_request_id IS DISTINCT FROM OLD.supersedes_request_id
       OR NEW.old_email_lookup_hash IS DISTINCT FROM OLD.old_email_lookup_hash
       OR NEW.old_email_ciphertext IS DISTINCT FROM OLD.old_email_ciphertext
       OR NEW.old_email_iv IS DISTINCT FROM OLD.old_email_iv
       OR NEW.old_email_tag IS DISTINCT FROM OLD.old_email_tag
       OR NEW.old_email_key_id IS DISTINCT FROM OLD.old_email_key_id
       OR NEW.old_email_reference IS DISTINCT FROM OLD.old_email_reference
       OR NEW.new_email_lookup_hash IS DISTINCT FROM OLD.new_email_lookup_hash
       OR NEW.new_email_ciphertext IS DISTINCT FROM OLD.new_email_ciphertext
       OR NEW.new_email_iv IS DISTINCT FROM OLD.new_email_iv
       OR NEW.new_email_tag IS DISTINCT FROM OLD.new_email_tag
       OR NEW.new_email_key_id IS DISTINCT FROM OLD.new_email_key_id
       OR NEW.new_email_reference IS DISTINCT FROM OLD.new_email_reference
       OR NEW.old_completion_notice_reference IS DISTINCT FROM OLD.old_completion_notice_reference
       OR NEW.new_completion_notice_reference IS DISTINCT FROM OLD.new_completion_notice_reference
       OR NEW.old_token_reference IS DISTINCT FROM OLD.old_token_reference
       OR NEW.new_token_reference IS DISTINCT FROM OLD.new_token_reference
       OR NEW.old_token_hash IS DISTINCT FROM OLD.old_token_hash
       OR NEW.old_token_key_id IS DISTINCT FROM OLD.old_token_key_id
       OR NEW.old_token_purpose IS DISTINCT FROM OLD.old_token_purpose
       OR NEW.new_token_hash IS DISTINCT FROM OLD.new_token_hash
       OR NEW.new_token_key_id IS DISTINCT FROM OLD.new_token_key_id
       OR NEW.new_token_purpose IS DISTINCT FROM OLD.new_token_purpose
     ) THEN
    RAISE EXCEPTION 'Email change workflow material is immutable until terminal wipe';
  END IF;
  IF NOT (
    (OLD.state = 'pending_old_approval' AND NEW.state IN ('pending_new_verification', 'cancelled', 'expired'))
    OR (OLD.state = 'pending_new_verification' AND NEW.state IN ('completed', 'cancelled', 'expired'))
  ) THEN
    RAISE EXCEPTION 'Email change request has no legal transition';
  END IF;
  IF NEW.state = 'pending_new_verification' AND NEW.old_approved_at IS NULL THEN
    RAISE EXCEPTION 'Old address approval is required first';
  END IF;
  IF NEW.state = 'pending_new_verification' THEN
    NEW.old_consumed_at := COALESCE(NEW.old_consumed_at, CURRENT_TIMESTAMP);
  END IF;
  IF NEW.state = 'completed' AND NEW.new_verified_at IS NULL THEN
    RAISE EXCEPTION 'New address verification is required first';
  END IF;
  IF NEW.state = 'completed' THEN
    NEW.new_consumed_at := COALESCE(NEW.new_consumed_at, CURRENT_TIMESTAMP);
  END IF;
  IF NEW.state = 'cancelled' AND NEW.cancellation_reason IS NULL THEN
    RAISE EXCEPTION 'Cancellation requires a reason';
  END IF;
  IF NEW.state = 'expired' AND NEW.expiry_reason IS NULL THEN
    RAISE EXCEPTION 'Expiry requires a reason';
  END IF;
  IF NEW.state IN ('completed', 'cancelled', 'expired') THEN
    NEW.old_email_lookup_hash := NULL;
    NEW.new_email_lookup_hash := NULL;
    NEW.old_email_ciphertext := NULL;
    NEW.old_email_iv := NULL;
    NEW.old_email_tag := NULL;
    NEW.old_email_key_id := NULL;
    NEW.old_email_reference := NULL;
    NEW.new_email_ciphertext := NULL;
    NEW.new_email_iv := NULL;
    NEW.new_email_tag := NULL;
    NEW.new_email_key_id := NULL;
    NEW.new_email_reference := NULL;
    NEW.old_token_reference := NULL;
    NEW.new_token_reference := NULL;
    NEW.old_token_hash := NULL;
    NEW.old_token_key_id := NULL;
    NEW.old_token_purpose := NULL;
    NEW.new_token_hash := NULL;
    NEW.new_token_key_id := NULL;
    NEW.new_token_purpose := NULL;
    IF NEW.state = 'completed' THEN
      NEW.completed_at := COALESCE(NEW.completed_at, CURRENT_TIMESTAMP);
    ELSIF NEW.state = 'cancelled' THEN
      NEW.cancelled_at := COALESCE(NEW.cancelled_at, CURRENT_TIMESTAMP);
    ELSE
      NEW.expired_at := COALESCE(NEW.expired_at, CURRENT_TIMESTAMP);
    END IF;
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_email_change_request_guard
  ON partner_email_change_requests;
CREATE TRIGGER trg_partner_email_change_request_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_email_change_requests
FOR EACH ROW EXECUTE FUNCTION public.partner_email_change_request_guard();

CREATE OR REPLACE FUNCTION partner_expire_email_change_requests()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE expired_count INTEGER;
BEGIN
  UPDATE partner_email_change_requests
     SET state = 'expired',
         expiry_reason = COALESCE(expiry_reason, 'Request expired after its total expiry window')
   WHERE state IN ('pending_old_approval', 'pending_new_verification')
     AND expires_at <= CURRENT_TIMESTAMP;
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END;
$$;

CREATE TABLE IF NOT EXISTS partner_outbox (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  dedupe_hash BYTEA NOT NULL CHECK (octet_length(dedupe_hash) = 32),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'email_verification_initial', 'email_verification_resend',
    'password_reset_request', 'password_reset_completed',
    'email_change_old_approval', 'email_change_new_verification',
    'email_change_completed_old_notice', 'email_change_completed_new_notice',
    'email_address_claim_notice', 'account_recovery', 'account_lifecycle_notice'
  )),
  template TEXT NOT NULL CHECK (template IN (
    'email_verification', 'password_reset_request', 'password_reset_completed',
    'email_change_old_approval', 'email_change_new_verification',
    'email_change_completed_old_notice', 'email_change_completed_new_notice',
    'email_address_claim_notice', 'account_recovery', 'lifecycle_notice'
  )),
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued', 'claimed', 'sending', 'accepted', 'retry_wait', 'failed', 'unknown', 'cancelled')),
  recipient_ciphertext BYTEA,
  recipient_iv BYTEA,
  recipient_tag BYTEA,
  recipient_key_id TEXT,
  workflow_reference TEXT NOT NULL CHECK (char_length(trim(workflow_reference)) BETWEEN 1 AND 200),
  token_reference TEXT CHECK (token_reference IS NULL OR char_length(trim(token_reference)) BETWEEN 1 AND 200),
  claim_owner TEXT CHECK (claim_owner IS NULL OR char_length(trim(claim_owner)) BETWEEN 1 AND 128),
  claim_token_hash BYTEA,
  claim_lease_until TIMESTAMPTZ,
  reclaimed_at TIMESTAMPTZ,
  reclaim_count SMALLINT NOT NULL DEFAULT 0 CHECK (reclaim_count BETWEEN 0 AND 5),
  token_hash BYTEA,
  token_key_id TEXT,
  token_purpose TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  next_attempt_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  sending_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ,
  terminal_at TIMESTAMPTZ,
  recipient_wiped_at TIMESTAMPTZ,
  purge_after TIMESTAMPTZ,
  provider_result_hash BYTEA,
  last_error_code TEXT,
  sanitized_error TEXT CHECK (sanitized_error IS NULL OR char_length(sanitized_error) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, dedupe_hash),
  CHECK (jsonb_typeof(payload) = 'object'),
  CHECK (NOT (payload ?| ARRAY[
    'recipient', 'email', 'phone', 'token', 'message', 'body', 'html',
    'raw_address', 'plaintext_recipient', 'plaintext_token'
  ]) AND payload::TEXT !~* '\"(recipient|email|phone|token|message|body|html|raw_address|plaintext_recipient|plaintext_token)\"[[:space:]]*:'),
  CHECK (((recipient_ciphertext IS NULL AND recipient_iv IS NULL AND recipient_tag IS NULL)
    OR (recipient_ciphertext IS NOT NULL AND octet_length(recipient_ciphertext) > 0
      AND octet_length(recipient_iv) = 12
      AND octet_length(recipient_tag) = 16 AND recipient_key_id IS NOT NULL
      AND char_length(trim(recipient_key_id)) BETWEEN 1 AND 200)) IS TRUE),
  CHECK (token_hash IS NULL OR octet_length(token_hash) = 32),
  CHECK (((token_reference IS NULL AND token_hash IS NULL AND token_key_id IS NULL AND token_purpose IS NULL)
    OR (token_reference IS NOT NULL AND token_hash IS NOT NULL
      AND token_key_id IS NOT NULL AND token_purpose IS NOT NULL)) IS TRUE),
  CHECK (((token_hash IS NULL AND token_reference IS NULL)
    OR (token_hash IS NOT NULL AND token_reference IS NOT NULL)) IS TRUE),
  CHECK (token_hash IS NULL OR (
    token_key_id IS NOT NULL AND char_length(trim(token_key_id)) BETWEEN 1 AND 200
    AND token_purpose IN (
      'sign_in', 'password_reset', 'email_verification', 'account_recovery',
      'email_change_old_approval', 'email_change_new_verification', 'email_address_claim'
    )
  )),
  CHECK (provider_result_hash IS NULL OR octet_length(provider_result_hash) = 32),
  CHECK (claim_token_hash IS NULL OR octet_length(claim_token_hash) = 32),
  CHECK ((state <> 'claimed') OR (
    claim_owner IS NOT NULL AND claim_token_hash IS NOT NULL
    AND claim_lease_until IS NOT NULL
  )),
  CHECK ((state IN ('accepted', 'failed', 'unknown', 'cancelled'))
    OR (recipient_ciphertext IS NOT NULL AND recipient_key_id IS NOT NULL
      AND recipient_iv IS NOT NULL AND recipient_tag IS NOT NULL)),
  CHECK ((
    (event_type = 'email_verification_initial' AND template = 'email_verification')
    OR (event_type = 'email_verification_resend' AND template = 'email_verification')
    OR (event_type = 'email_change_old_approval' AND template = 'email_change_old_approval')
    OR (event_type = 'email_change_new_verification' AND template = 'email_change_new_verification')
    OR (event_type = 'email_change_completed_old_notice' AND template = 'email_change_completed_old_notice')
    OR (event_type = 'email_change_completed_new_notice' AND template = 'email_change_completed_new_notice')
    OR (event_type = 'email_address_claim_notice' AND template = 'email_address_claim_notice')
    OR (event_type = 'password_reset_request' AND template = 'password_reset_request')
    OR (event_type = 'password_reset_completed' AND template = 'password_reset_completed')
    OR (event_type = 'account_recovery' AND template = 'account_recovery')
    OR (event_type = 'account_lifecycle_notice' AND template = 'lifecycle_notice')
  ) IS TRUE),
  CHECK ((
    (event_type = 'email_verification_initial'
      AND token_reference IS NOT NULL AND token_hash IS NOT NULL
      AND token_key_id IS NOT NULL AND token_purpose = 'email_verification')
    OR (event_type = 'email_verification_resend'
      AND token_reference IS NOT NULL AND token_hash IS NOT NULL
      AND token_key_id IS NOT NULL AND token_purpose = 'email_verification')
    OR (event_type = 'password_reset_request'
      AND token_reference IS NOT NULL AND token_hash IS NOT NULL
      AND token_key_id IS NOT NULL AND token_purpose = 'password_reset')
    OR (event_type = 'email_change_old_approval'
      AND token_reference IS NOT NULL AND token_hash IS NOT NULL
      AND token_key_id IS NOT NULL AND token_purpose = 'email_change_old_approval')
    OR (event_type = 'email_change_new_verification'
      AND token_reference IS NOT NULL AND token_hash IS NOT NULL
      AND token_key_id IS NOT NULL AND token_purpose = 'email_change_new_verification')
    OR (event_type = 'account_recovery'
      AND token_reference IS NOT NULL AND token_hash IS NOT NULL
      AND token_key_id IS NOT NULL AND token_purpose = 'account_recovery')
    OR (event_type IN (
      'password_reset_completed',
      'email_change_completed_old_notice',
      'email_change_completed_new_notice',
      'email_address_claim_notice',
      'account_lifecycle_notice'
    ) AND token_reference IS NULL AND token_hash IS NULL
      AND token_key_id IS NULL AND token_purpose IS NULL)
    OR (state IN ('accepted', 'failed', 'unknown', 'cancelled')
      AND event_type IN (
        'email_verification_initial', 'email_verification_resend',
        'password_reset_request', 'email_change_old_approval',
        'email_change_new_verification', 'account_recovery'
      )
      AND token_reference IS NULL AND token_hash IS NULL
      AND token_key_id IS NULL AND token_purpose IS NULL)
  ) IS TRUE)
);

CREATE INDEX IF NOT EXISTS idx_partner_outbox_claimable
  ON partner_outbox(state, available_at, next_attempt_at, created_at, id)
  WHERE state IN ('queued', 'retry_wait');
CREATE INDEX IF NOT EXISTS idx_partner_outbox_purge
  ON partner_outbox(purge_after)
  WHERE purge_after IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_partner_outbox_claim_lease
  ON partner_outbox(claim_lease_until, id)
  WHERE state = 'claimed';

ALTER TABLE partner_outbox
  ALTER COLUMN user_id SET NOT NULL;

CREATE OR REPLACE FUNCTION partner_outbox_retry_delay_seconds(attempt_count SMALLINT)
RETURNS INTEGER
LANGUAGE SQL
IMMUTABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT CASE attempt_count
    WHEN 1 THEN 60
    WHEN 2 THEN 120
    WHEN 3 THEN 300
    WHEN 4 THEN 600
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION partner_outbox_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.purge_after IS NULL OR OLD.purge_after > CURRENT_TIMESTAMP THEN
      RAISE EXCEPTION 'Outbox rows are retained until their purge time';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.attempts <> 0
       OR NEW.claim_owner IS NOT NULL OR NEW.claim_token_hash IS NOT NULL
       OR NEW.claim_lease_until IS NOT NULL OR NEW.claimed_at IS NOT NULL
       OR NEW.sending_at IS NOT NULL OR NEW.accepted_at IS NOT NULL
       OR NEW.terminal_at IS NOT NULL OR NEW.recipient_wiped_at IS NOT NULL THEN
      RAISE EXCEPTION 'Outbox rows must begin queued and unclaimed';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.dedupe_hash IS DISTINCT FROM OLD.dedupe_hash
     OR NEW.event_type IS DISTINCT FROM OLD.event_type
     OR NEW.template IS DISTINCT FROM OLD.template
     OR NEW.workflow_reference IS DISTINCT FROM OLD.workflow_reference
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Outbox identity is immutable';
  END IF;
  IF NEW.workflow_reference IS DISTINCT FROM OLD.workflow_reference
     OR (NEW.payload IS DISTINCT FROM OLD.payload
         AND NEW.state NOT IN ('accepted', 'failed', 'unknown', 'cancelled')) THEN
    RAISE EXCEPTION 'Outbox workflow material is immutable until terminal wipe';
  END IF;
  IF NEW.state IN ('accepted', 'failed', 'unknown', 'cancelled')
     AND (
       (NEW.recipient_ciphertext IS DISTINCT FROM OLD.recipient_ciphertext
        AND NEW.recipient_ciphertext IS NOT NULL)
       OR (NEW.recipient_iv IS DISTINCT FROM OLD.recipient_iv
        AND NEW.recipient_iv IS NOT NULL)
       OR (NEW.recipient_tag IS DISTINCT FROM OLD.recipient_tag
        AND NEW.recipient_tag IS NOT NULL)
       OR (NEW.recipient_key_id IS DISTINCT FROM OLD.recipient_key_id
        AND NEW.recipient_key_id IS NOT NULL)
       OR (NEW.token_reference IS DISTINCT FROM OLD.token_reference
        AND NEW.token_reference IS NOT NULL)
       OR (NEW.token_hash IS DISTINCT FROM OLD.token_hash
        AND NEW.token_hash IS NOT NULL)
       OR (NEW.token_key_id IS DISTINCT FROM OLD.token_key_id
        AND NEW.token_key_id IS NOT NULL)
       OR (NEW.token_purpose IS DISTINCT FROM OLD.token_purpose
        AND NEW.token_purpose IS NOT NULL)
       OR (NEW.payload IS DISTINCT FROM OLD.payload AND NEW.payload <> '{}'::JSONB)
     ) THEN
    RAISE EXCEPTION 'Outbox workflow material is immutable; terminal transition may only wipe it';
  END IF;
  IF OLD.state IN ('accepted', 'failed', 'unknown', 'cancelled') THEN
    RAISE EXCEPTION 'Outbox row is terminal';
  END IF;
  IF OLD.state = 'claimed' AND NEW.state = 'claimed' THEN
    IF OLD.claim_lease_until > CURRENT_TIMESTAMP
       AND NEW.claim_owner = OLD.claim_owner
       AND NEW.claim_token_hash IS NOT DISTINCT FROM OLD.claim_token_hash
       AND NEW.reclaim_count = OLD.reclaim_count
       AND NEW.claim_lease_until <= CURRENT_TIMESTAMP THEN
      -- The current owner may release its lease, leaving a deterministic stale
      -- claim that another worker can recover.
      NEW.updated_at := CURRENT_TIMESTAMP;
      RETURN NEW;
    END IF;
    -- Refresh the reclaim timestamp before validating the replacement lease.
    -- A successful reclaim therefore records when this worker took ownership,
    -- independent of the age of the prior claim.
    NEW.claimed_at := CURRENT_TIMESTAMP;
    IF OLD.claim_owner IS NULL OR OLD.claim_token_hash IS NULL
       OR OLD.claim_lease_until IS NULL OR OLD.claim_lease_until > CURRENT_TIMESTAMP
       OR NEW.claim_owner IS NULL OR NEW.claim_token_hash IS NULL
       OR NEW.claim_lease_until IS NULL OR NEW.claim_lease_until <= CURRENT_TIMESTAMP
       OR NEW.claim_owner = OLD.claim_owner
       OR NEW.claim_token_hash IS NOT DISTINCT FROM OLD.claim_token_hash
       OR OLD.reclaim_count >= 5
       OR NEW.reclaim_count NOT IN (OLD.reclaim_count, OLD.reclaim_count + 1) THEN
      RAISE EXCEPTION 'Only an expired claim can be recovered';
    END IF;
    NEW.reclaimed_at := CURRENT_TIMESTAMP;
    NEW.reclaim_count := OLD.reclaim_count + 1;
  ELSIF NOT (
    (OLD.state = 'queued' AND NEW.state IN ('claimed', 'cancelled'))
    OR (OLD.state = 'claimed' AND NEW.state IN ('sending', 'cancelled'))
    OR (OLD.state = 'sending' AND NEW.state IN ('accepted', 'retry_wait', 'failed', 'unknown'))
    OR (OLD.state = 'retry_wait' AND NEW.state IN ('claimed', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'Outbox row has no legal transition';
  END IF;
  IF NEW.state = 'claimed' THEN
    IF OLD.state <> 'claimed' THEN
      NEW.claimed_at := CURRENT_TIMESTAMP;
    END IF;
    IF NEW.claim_owner IS NULL OR NEW.claim_token_hash IS NULL
       OR NEW.claim_lease_until IS NULL OR NEW.claim_lease_until <= CURRENT_TIMESTAMP THEN
      RAISE EXCEPTION 'A claim requires an owner, token hash, and future lease';
    END IF;
    IF NEW.claim_lease_until > NEW.claimed_at + INTERVAL '2 minutes 1 second' THEN
      RAISE EXCEPTION 'A claim lease cannot exceed two minutes';
    END IF;
  ELSIF OLD.state = 'claimed' AND NEW.state = 'sending' THEN
    IF NEW.claim_owner IS DISTINCT FROM OLD.claim_owner
       OR NEW.claim_token_hash IS DISTINCT FROM OLD.claim_token_hash
       OR NEW.claim_lease_until IS NULL OR NEW.claim_lease_until <= CURRENT_TIMESTAMP THEN
      RAISE EXCEPTION 'Sending requires the live claim';
    END IF;
    IF NEW.attempts <> OLD.attempts + 1 OR NEW.attempts NOT BETWEEN 1 AND 5 THEN
      RAISE EXCEPTION 'Sending must consume exactly one bounded attempt';
    END IF;
  END IF;
  IF NEW.state = 'retry_wait' THEN
    NEW.last_attempt_at := COALESCE(NEW.last_attempt_at, OLD.last_attempt_at, OLD.sending_at);
    IF NEW.attempts NOT BETWEEN 1 AND 4 OR NEW.next_attempt_at IS NULL
       OR NEW.last_attempt_at IS NULL
       OR NEW.next_attempt_at IS DISTINCT FROM NEW.last_attempt_at
         + partner_outbox_retry_delay_seconds(NEW.attempts) * INTERVAL '1 second' THEN
      RAISE EXCEPTION 'Retry wait requires attempts one through four and a next attempt time';
    END IF;
  END IF;
  IF NEW.state = 'unknown' THEN
    NEW.next_attempt_at := NULL;
  END IF;
  IF NEW.state IN ('accepted', 'failed', 'unknown', 'cancelled') THEN
    NEW.terminal_at := LEAST(COALESCE(NEW.terminal_at, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP);
    NEW.purge_after := LEAST(
      COALESCE(NEW.purge_after, NEW.terminal_at + INTERVAL '30 days'),
      NEW.terminal_at + INTERVAL '30 days'
    );
    NEW.recipient_ciphertext := NULL;
    NEW.recipient_iv := NULL;
    NEW.recipient_tag := NULL;
    NEW.recipient_key_id := NULL;
    NEW.recipient_wiped_at := COALESCE(NEW.recipient_wiped_at, CURRENT_TIMESTAMP);
    NEW.token_hash := NULL;
    NEW.token_key_id := NULL;
    NEW.token_purpose := NULL;
    NEW.token_reference := NULL;
    NEW.claim_owner := NULL;
    NEW.claim_token_hash := NULL;
    NEW.claim_lease_until := NULL;
    NEW.payload := '{}'::JSONB;
    NEW.next_attempt_at := NULL;
  END IF;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_outbox_guard ON partner_outbox;
CREATE TRIGGER trg_partner_outbox_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_outbox
FOR EACH ROW EXECUTE FUNCTION public.partner_outbox_guard();

CREATE OR REPLACE FUNCTION partner_purge_terminal_outbox(maximum_rows INTEGER DEFAULT 1000)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE purged_count INTEGER;
BEGIN
  WITH candidates AS (
    SELECT id FROM partner_outbox
     WHERE purge_after IS NOT NULL AND purge_after <= CURRENT_TIMESTAMP
     ORDER BY purge_after, id
     LIMIT LEAST(GREATEST(maximum_rows, 1), 10000)
     FOR UPDATE SKIP LOCKED
  )
  DELETE FROM partner_outbox outbox
   USING candidates
   WHERE outbox.id = candidates.id;
  GET DIAGNOSTICS purged_count = ROW_COUNT;
  RETURN purged_count;
END;
$$;

ALTER TABLE partner_mutation_requests
  ADD COLUMN IF NOT EXISTS request_fingerprint_hash BYTEA,
  ADD COLUMN IF NOT EXISTS response_status INTEGER;
ALTER TABLE partner_mutation_requests
  DROP CONSTRAINT IF EXISTS partner_mutation_requests_fingerprint_check,
  ADD CONSTRAINT partner_mutation_requests_fingerprint_check
    CHECK (request_fingerprint_hash IS NULL OR octet_length(request_fingerprint_hash) = 32),
  DROP CONSTRAINT IF EXISTS partner_mutation_requests_response_status_check,
  ADD CONSTRAINT partner_mutation_requests_response_status_check
    CHECK (response_status IS NULL OR response_status BETWEEN 100 AND 599);

ALTER TABLE partner_auth_attempts
  DROP CONSTRAINT IF EXISTS partner_auth_attempts_operation_check;
ALTER TABLE partner_auth_attempts
  ADD CONSTRAINT partner_auth_attempts_operation_check
  CHECK (operation IN (
    'passkey_options', 'passkey_verify', 'pin_setup', 'pin_verify',
    'invite_accept', 'recovery_issue', 'recovery_accept', 'bootstrap',
    'phone_lookup', 'phone_verify', 'legacy_admin', 'legacy_signup',
    'email_link_request', 'email_link_consume', 'password_verify',
    'password_setup', 'email_change', 'email_verification_resend', 'signup'
  ));

CREATE SCHEMA IF NOT EXISTS partner_internal;

REVOKE ALL ON SCHEMA partner_internal FROM PUBLIC;

CREATE TABLE IF NOT EXISTS partner_internal.transaction_user_effects (
  transaction_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  account_applied BOOLEAN NOT NULL DEFAULT FALSE,
  auth_applied BOOLEAN NOT NULL DEFAULT FALSE,
  sessions_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  reason_code TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transaction_id, user_id)
);

CREATE TABLE IF NOT EXISTS partner_internal.profile_update_effects (
  transaction_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  effect_sequence BIGINT NOT NULL CHECK (effect_sequence > 0),
  old_active INTEGER NOT NULL CHECK (old_active IN (0, 1)),
  new_active INTEGER NOT NULL CHECK (new_active IN (0, 1)),
  old_lifecycle_state TEXT NOT NULL,
  new_lifecycle_state TEXT NOT NULL,
  old_lifecycle_version BIGINT NOT NULL,
  new_lifecycle_version BIGINT NOT NULL,
  old_lifecycle_changed_at TIMESTAMPTZ,
  new_lifecycle_changed_at TIMESTAMPTZ,
  old_account_revision BIGINT NOT NULL,
  new_account_revision BIGINT NOT NULL,
  old_auth_generation BIGINT NOT NULL,
  new_auth_generation BIGINT NOT NULL,
  reason_code TEXT NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transaction_id, user_id, effect_sequence)
);

CREATE TABLE IF NOT EXISTS partner_internal.lifecycle_event_effects (
  transaction_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  lifecycle_version BIGINT NOT NULL CHECK (lifecycle_version > 0),
  actor_user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  account_revision BIGINT NOT NULL CHECK (account_revision > 0),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 2 AND 500),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transaction_id, user_id, lifecycle_version)
);

CREATE TABLE IF NOT EXISTS partner_internal.legacy_inactive_compatibility (
  user_id TEXT PRIMARY KEY,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  consumed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS partner_internal.transition_authority_witnesses (
  transaction_id TEXT NOT NULL,
  target_user_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  user_ids TEXT[] NOT NULL,
  domain_keys TEXT[] NOT NULL,
  leadership_scope_keys TEXT[] NOT NULL,
  partner_invitation_ids TEXT[] NOT NULL,
  worship_invitation_ids TEXT[] NOT NULL,
  needs_app_admin_quorum BOOLEAN NOT NULL,
  include_lifecycle_event BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transaction_id, target_user_id, actor_user_id)
);

INSERT INTO partner_internal.legacy_inactive_compatibility(user_id)
SELECT id FROM partner_profiles WHERE active = 0
ON CONFLICT (user_id) DO NOTHING;

ALTER TABLE partner_internal.transaction_user_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_internal.profile_update_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_internal.lifecycle_event_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_internal.legacy_inactive_compatibility ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_internal.transition_authority_witnesses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE partner_internal.transaction_user_effects,
  partner_internal.profile_update_effects, partner_internal.lifecycle_event_effects,
  partner_internal.legacy_inactive_compatibility,
  partner_internal.transition_authority_witnesses FROM PUBLIC;

DROP FUNCTION IF EXISTS partner_internal.register_profile_edge(TEXT, TEXT, TEXT, BIGINT, BIGINT);
DROP FUNCTION IF EXISTS partner_internal.consume_profile_edge(TEXT, TEXT, TEXT, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT);
DROP FUNCTION IF EXISTS partner_internal.profile_effect_prepared(TEXT);
DROP FUNCTION IF EXISTS partner_internal.mark_profile_transition_effect(TEXT, TEXT);
DROP FUNCTION IF EXISTS partner_internal.transition_profile(TEXT, TEXT, TEXT, BIGINT, BIGINT, BIGINT, INTEGER, TEXT);
DROP FUNCTION IF EXISTS partner_internal.discover_transition_authority(TEXT, TEXT);
DROP FUNCTION IF EXISTS partner_internal.acquire_transition_advisories(TEXT, TEXT);
DROP FUNCTION IF EXISTS partner_internal.record_transition_authority_witness(TEXT, TEXT, JSONB, JSONB, JSONB, JSONB, JSONB, BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS partner_internal.lock_transition_rows(TEXT, TEXT);

CREATE OR REPLACE FUNCTION partner_internal.transaction_id()
RETURNS TEXT
LANGUAGE SQL
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.txid_current()::TEXT;
$$;

CREATE OR REPLACE FUNCTION public.partner_account_lifecycle_event_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  pending_event RECORD;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT event_effect.*
      INTO pending_event
      FROM partner_internal.lifecycle_event_effects event_effect
     WHERE event_effect.transaction_id = partner_internal.transaction_id()
       AND event_effect.user_id = NEW.user_id
       AND event_effect.lifecycle_version = NEW.lifecycle_version
       AND event_effect.consumed_at IS NULL
     FOR UPDATE;
    IF NOT FOUND
       OR pending_event.actor_user_id IS DISTINCT FROM NEW.actor_user_id
       OR pending_event.event_type IS DISTINCT FROM NEW.event_type
       OR pending_event.from_state IS DISTINCT FROM NEW.from_state
       OR pending_event.to_state IS DISTINCT FROM NEW.to_state
       OR pending_event.account_revision IS DISTINCT FROM NEW.account_revision
       OR pending_event.reason IS DISTINCT FROM NEW.reason THEN
      RAISE EXCEPTION 'Lifecycle events require a database-owned transition';
    END IF;
    UPDATE partner_internal.lifecycle_event_effects
       SET consumed_at = CURRENT_TIMESTAMP
     WHERE transaction_id = pending_event.transaction_id
       AND user_id = pending_event.user_id
       AND lifecycle_version = pending_event.lifecycle_version
       AND consumed_at IS NULL;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Account lifecycle events are append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_account_lifecycle_event_guard
  ON partner_account_lifecycle_events;
CREATE TRIGGER trg_partner_account_lifecycle_event_guard
BEFORE INSERT OR UPDATE OR DELETE ON partner_account_lifecycle_events
FOR EACH ROW EXECUTE FUNCTION public.partner_account_lifecycle_event_guard();

CREATE OR REPLACE FUNCTION partner_internal.register_profile_update_effect(
  target_user_id TEXT,
  p_old_active INTEGER,
  p_new_active INTEGER,
  p_old_lifecycle_state TEXT,
  p_new_lifecycle_state TEXT,
  p_old_lifecycle_version BIGINT,
  p_new_lifecycle_version BIGINT,
  p_old_lifecycle_changed_at TIMESTAMPTZ,
  p_new_lifecycle_changed_at TIMESTAMPTZ,
  p_old_account_revision BIGINT,
  p_new_account_revision BIGINT,
  p_old_auth_generation BIGINT,
  p_new_auth_generation BIGINT,
  p_reason_code TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  next_sequence BIGINT;
BEGIN
  SELECT COALESCE(MAX(effect.effect_sequence), 0) + 1
    INTO next_sequence
    FROM partner_internal.profile_update_effects effect
   WHERE effect.transaction_id = partner_internal.transaction_id()
     AND effect.user_id = target_user_id;
  INSERT INTO partner_internal.profile_update_effects(
    transaction_id, user_id, effect_sequence,
    old_active, new_active, old_lifecycle_state, new_lifecycle_state,
    old_lifecycle_version, new_lifecycle_version,
    old_lifecycle_changed_at, new_lifecycle_changed_at,
    old_account_revision, new_account_revision,
    old_auth_generation, new_auth_generation, reason_code
  ) VALUES (
    partner_internal.transaction_id(), target_user_id, next_sequence,
    p_old_active, p_new_active, p_old_lifecycle_state, p_new_lifecycle_state,
    p_old_lifecycle_version, p_new_lifecycle_version,
    p_old_lifecycle_changed_at, p_new_lifecycle_changed_at,
    p_old_account_revision, p_new_account_revision,
    p_old_auth_generation, p_new_auth_generation, p_reason_code
  );
  RETURN next_sequence;
END;
$$;

/*
 * Discover the complete invitation and enrollment authority set for one
 * target. Callers must use this helper instead of reconstructing a partial
 * set from one invitation. Its result is a sorted, deduplicated witness for
 * every claimed Partner or Worship invitation currently visible to this
 * transaction.
 */
CREATE OR REPLACE FUNCTION partner_internal.discover_transition_authority(
  p_target_user_id TEXT,
  p_actor_user_id TEXT
)
RETURNS TABLE (
  user_ids TEXT[],
  domain_keys TEXT[],
  leadership_scope_keys TEXT[],
  partner_invitation_ids TEXT[],
  worship_invitation_ids TEXT[]
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  candidate RECORD;
  replacement RECORD;
  discovered_users TEXT[] := ARRAY[p_target_user_id, p_actor_user_id];
  discovered_domain_keys TEXT[] := ARRAY[]::TEXT[];
  discovered_leadership_keys TEXT[] := ARRAY[]::TEXT[];
  discovered_partner_ids TEXT[] := ARRAY[]::TEXT[];
  discovered_worship_ids TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_target_user_id IS NULL OR char_length(trim(p_target_user_id)) = 0
     OR p_actor_user_id IS NULL OR char_length(trim(p_actor_user_id)) = 0 THEN
    RAISE EXCEPTION 'Transition authority principals are required';
  END IF;

  FOR candidate IN
    SELECT 'partner' AS source,
           invitation.id, invitation.inviter_user_id, invitation.role,
           invitation.age_group_id, invitation.group_id, invitation.unit_id,
           invitation.grant_group_leader, invitation.grant_unit_leader,
           invitation.replacement_appointment_id,
           invitation.group_replacement_appointment_id,
           invitation.unit_replacement_appointment_id
      FROM public.partner_restricted_enrollment_sessions enrollment
      JOIN public.partner_invitations invitation
        ON invitation.id = enrollment.invitation_id
     WHERE enrollment.user_id = p_target_user_id
       AND enrollment.purpose = 'invitation'
       AND enrollment.consumed_at IS NULL
       AND enrollment.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
       AND invitation.accepted_by_user_id = p_target_user_id
       AND invitation.accepted_at IS NULL
       AND invitation.revoked_at IS NULL
       AND invitation.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
    UNION ALL
    SELECT 'worship' AS source,
           invitation.id, invitation.inviter_user_id, invitation.membership_role,
           invitation.department_id, invitation.roster_entry_id, NULL::TEXT,
           FALSE, FALSE, NULL::TEXT, NULL::TEXT, NULL::TEXT
      FROM public.worship_enrollment_sessions enrollment
      JOIN public.worship_invitations invitation
        ON invitation.id = enrollment.invitation_id
     WHERE enrollment.user_id = p_target_user_id
       AND enrollment.consumed_at IS NULL
       AND enrollment.expires_at > CURRENT_TIMESTAMP
       AND invitation.accepted_by_user_id = p_target_user_id
       AND invitation.accepted_at IS NULL
       AND invitation.revoked_at IS NULL
       AND invitation.expires_at > CURRENT_TIMESTAMP
  LOOP
    discovered_users := array_append(discovered_users, candidate.inviter_user_id::TEXT);
    IF candidate.source = 'partner' THEN
      discovered_partner_ids := array_append(discovered_partner_ids, candidate.id::TEXT);
      IF candidate.age_group_id IS NOT NULL THEN
        discovered_domain_keys := array_append(
          discovered_domain_keys,
          'partner-organization:age-group:' || candidate.age_group_id::TEXT
        );
      END IF;
      IF candidate.group_id IS NOT NULL THEN
        discovered_domain_keys := array_append(
          discovered_domain_keys,
          'partner-organization:group:' || candidate.group_id::TEXT
        );
      END IF;
      IF candidate.unit_id IS NOT NULL THEN
        discovered_domain_keys := array_append(
          discovered_domain_keys,
          'partner-organization:unit:' || candidate.unit_id::TEXT
        );
      END IF;
      IF (candidate.role = 'group_leader' OR candidate.grant_group_leader)
         AND candidate.group_id IS NOT NULL THEN
        discovered_leadership_keys := array_append(
          discovered_leadership_keys,
          'partner-leadership-scope:group_leader:' || candidate.group_id::TEXT
        );
      END IF;
      IF (candidate.role = 'unit_leader' OR candidate.grant_unit_leader)
         AND candidate.unit_id IS NOT NULL THEN
        discovered_leadership_keys := array_append(
          discovered_leadership_keys,
          'partner-leadership-scope:unit_leader:' || candidate.unit_id::TEXT
        );
      END IF;
      IF candidate.replacement_appointment_id IS NOT NULL
         AND candidate.role = 'group_leader' AND candidate.group_id IS NOT NULL THEN
        discovered_leadership_keys := array_append(
          discovered_leadership_keys,
          'partner-leadership-scope:group_leader:' || candidate.group_id::TEXT
        );
      END IF;
      IF candidate.replacement_appointment_id IS NOT NULL
         AND candidate.role = 'unit_leader' AND candidate.unit_id IS NOT NULL THEN
        discovered_leadership_keys := array_append(
          discovered_leadership_keys,
          'partner-leadership-scope:unit_leader:' || candidate.unit_id::TEXT
        );
      END IF;
      IF candidate.group_replacement_appointment_id IS NOT NULL
         AND candidate.group_id IS NOT NULL THEN
        discovered_leadership_keys := array_append(
          discovered_leadership_keys,
          'partner-leadership-scope:group_leader:' || candidate.group_id::TEXT
        );
      END IF;
      IF candidate.unit_replacement_appointment_id IS NOT NULL
         AND candidate.unit_id IS NOT NULL THEN
        discovered_leadership_keys := array_append(
          discovered_leadership_keys,
          'partner-leadership-scope:unit_leader:' || candidate.unit_id::TEXT
        );
      END IF;
      FOR replacement IN
        SELECT appointment.user_id
          FROM public.partner_leader_appointments appointment
         WHERE appointment.id IN (
           candidate.replacement_appointment_id,
           candidate.group_replacement_appointment_id,
           candidate.unit_replacement_appointment_id
         )
      LOOP
        discovered_users := array_append(discovered_users, replacement.user_id::TEXT);
      END LOOP;
    ELSE
      discovered_worship_ids := array_append(discovered_worship_ids, candidate.id::TEXT);
      discovered_domain_keys := array_append(
        discovered_domain_keys,
        'worship-department:' || candidate.age_group_id::TEXT
      );
      IF candidate.group_id IS NOT NULL THEN
        discovered_domain_keys := array_append(
          discovered_domain_keys,
          'worship-roster:' || candidate.group_id::TEXT
        );
      END IF;
    END IF;
  END LOOP;

  user_ids := ARRAY(
    SELECT DISTINCT value
      FROM unnest(discovered_users) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  );
  domain_keys := ARRAY(
    SELECT DISTINCT value
      FROM unnest(discovered_domain_keys) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  );
  leadership_scope_keys := ARRAY(
    SELECT DISTINCT value
      FROM unnest(discovered_leadership_keys) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  );
  partner_invitation_ids := ARRAY(
    SELECT DISTINCT value
      FROM unnest(discovered_partner_ids) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  );
  worship_invitation_ids := ARRAY(
    SELECT DISTINCT value
      FROM unnest(discovered_worship_ids) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  );
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION partner_internal.discover_transition_authority(TEXT, TEXT) FROM PUBLIC;

/*
 * A transition witness is created after the complete advisory phase and
 * before application row locks. Its exact discovered set is immutable for
 * the transaction and is the only state accepted by transition_profile.
 * The function is safe for direct service_role use because it performs the
 * advisory phase itself and validates the supplied set against the database.
 */
CREATE OR REPLACE FUNCTION partner_internal.record_transition_authority_witness(
  p_target_user_id TEXT,
  p_actor_user_id TEXT,
  p_user_ids JSONB,
  p_domain_keys JSONB,
  p_leadership_scope_keys JSONB,
  p_partner_invitation_ids JSONB,
  p_worship_invitation_ids JSONB,
  p_needs_app_admin_quorum BOOLEAN,
  p_include_lifecycle_event BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  discovered RECORD;
  final_discovered RECORD;
  existing RECORD;
  lock_value TEXT;
  inserted_count INTEGER;
  supplied_users TEXT[];
  supplied_domain_keys TEXT[];
  supplied_leadership_keys TEXT[];
  supplied_partner_ids TEXT[];
  supplied_worship_ids TEXT[];
BEGIN
  IF p_target_user_id IS NULL OR char_length(trim(p_target_user_id)) = 0
     OR p_actor_user_id IS NULL OR char_length(trim(p_actor_user_id)) = 0 THEN
    RAISE EXCEPTION 'Transition authority principals are required';
  END IF;
  IF p_needs_app_admin_quorum IS DISTINCT FROM TRUE
     OR p_include_lifecycle_event IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Transition witness requires quorum and lifecycle advisory state';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(728014520191);
  SELECT * INTO discovered
    FROM partner_internal.discover_transition_authority(p_target_user_id, p_actor_user_id);
  supplied_users := CASE WHEN p_user_ids IS NULL THEN discovered.user_ids ELSE ARRAY(
    SELECT DISTINCT value
      FROM pg_catalog.jsonb_array_elements_text(p_user_ids) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  ) END;
  supplied_domain_keys := CASE WHEN p_domain_keys IS NULL THEN discovered.domain_keys ELSE ARRAY(
    SELECT DISTINCT value
      FROM pg_catalog.jsonb_array_elements_text(p_domain_keys) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  ) END;
  supplied_leadership_keys := CASE WHEN p_leadership_scope_keys IS NULL THEN discovered.leadership_scope_keys ELSE ARRAY(
    SELECT DISTINCT value
      FROM pg_catalog.jsonb_array_elements_text(p_leadership_scope_keys) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  ) END;
  supplied_partner_ids := CASE WHEN p_partner_invitation_ids IS NULL THEN discovered.partner_invitation_ids ELSE ARRAY(
    SELECT DISTINCT value
      FROM pg_catalog.jsonb_array_elements_text(p_partner_invitation_ids) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  ) END;
  supplied_worship_ids := CASE WHEN p_worship_invitation_ids IS NULL THEN discovered.worship_invitation_ids ELSE ARRAY(
    SELECT DISTINCT value
      FROM pg_catalog.jsonb_array_elements_text(p_worship_invitation_ids) AS values(value)
     WHERE char_length(trim(value)) > 0
     ORDER BY value
  ) END;

  IF supplied_users IS DISTINCT FROM discovered.user_ids
     OR supplied_domain_keys IS DISTINCT FROM discovered.domain_keys
     OR supplied_leadership_keys IS DISTINCT FROM discovered.leadership_scope_keys
     OR supplied_partner_ids IS DISTINCT FROM discovered.partner_invitation_ids
     OR supplied_worship_ids IS DISTINCT FROM discovered.worship_invitation_ids THEN
    RAISE EXCEPTION 'Transition witness does not match the exact discovered authority set';
  END IF;

  FOR lock_value IN SELECT value FROM unnest(supplied_users) AS values(value) ORDER BY value LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('partner-user-authority:' || lock_value)
    );
  END LOOP;
  FOR lock_value IN
    SELECT value FROM unnest(supplied_domain_keys || supplied_leadership_keys) AS values(value)
     ORDER BY value
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(lock_value));
  END LOOP;
  FOR lock_value IN SELECT value FROM unnest(supplied_users) AS values(value) ORDER BY value LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('partner-lifecycle-event:' || lock_value)
    );
  END LOOP;

  SELECT * INTO final_discovered
    FROM partner_internal.discover_transition_authority(p_target_user_id, p_actor_user_id);
  IF supplied_users IS DISTINCT FROM final_discovered.user_ids
     OR supplied_domain_keys IS DISTINCT FROM final_discovered.domain_keys
     OR supplied_leadership_keys IS DISTINCT FROM final_discovered.leadership_scope_keys
     OR supplied_partner_ids IS DISTINCT FROM final_discovered.partner_invitation_ids
     OR supplied_worship_ids IS DISTINCT FROM final_discovered.worship_invitation_ids THEN
    RAISE EXCEPTION 'Transition authority changed during advisory acquisition';
  END IF;

  SELECT * INTO existing
    FROM partner_internal.transition_authority_witnesses current_witness
   WHERE current_witness.transaction_id = partner_internal.transaction_id()
     AND current_witness.target_user_id = p_target_user_id
     AND current_witness.actor_user_id = p_actor_user_id;
  IF FOUND THEN
    IF existing.user_ids IS DISTINCT FROM supplied_users
       OR existing.domain_keys IS DISTINCT FROM supplied_domain_keys
       OR existing.leadership_scope_keys IS DISTINCT FROM supplied_leadership_keys
       OR existing.partner_invitation_ids IS DISTINCT FROM supplied_partner_ids
       OR existing.worship_invitation_ids IS DISTINCT FROM supplied_worship_ids
       OR existing.needs_app_admin_quorum IS DISTINCT FROM TRUE
       OR existing.include_lifecycle_event IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Transition authority witness conflicts with the existing transaction witness';
    END IF;
    RETURN TRUE;
  END IF;

  INSERT INTO partner_internal.transition_authority_witnesses(
    transaction_id, target_user_id, actor_user_id, user_ids, domain_keys,
    leadership_scope_keys, partner_invitation_ids, worship_invitation_ids,
    needs_app_admin_quorum, include_lifecycle_event
  ) VALUES (
    partner_internal.transaction_id(), p_target_user_id, p_actor_user_id,
    supplied_users, supplied_domain_keys, supplied_leadership_keys,
    supplied_partner_ids, supplied_worship_ids, TRUE, TRUE
  );
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count <> 1 THEN
    RAISE EXCEPTION 'Transition authority witness was not stored';
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.acquire_transition_advisories(
  p_target_user_id TEXT,
  p_actor_user_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM partner_internal.record_transition_authority_witness(
    p_target_user_id, p_actor_user_id, NULL, NULL, NULL, NULL, NULL, TRUE, TRUE
  );
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.lock_transition_rows(
  p_target_user_id TEXT,
  p_actor_user_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  witness RECORD;
  current_authority RECORD;
  lock_value TEXT;
BEGIN
  SELECT * INTO witness
    FROM partner_internal.transition_authority_witnesses current_witness
   WHERE current_witness.transaction_id = partner_internal.transaction_id()
     AND current_witness.target_user_id = p_target_user_id
     AND current_witness.actor_user_id = p_actor_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A verified transition witness is required';
  END IF;
  SELECT * INTO current_authority
    FROM partner_internal.discover_transition_authority(p_target_user_id, p_actor_user_id);
  IF witness.user_ids IS DISTINCT FROM current_authority.user_ids
     OR witness.domain_keys IS DISTINCT FROM current_authority.domain_keys
     OR witness.leadership_scope_keys IS DISTINCT FROM current_authority.leadership_scope_keys
     OR witness.partner_invitation_ids IS DISTINCT FROM current_authority.partner_invitation_ids
     OR witness.worship_invitation_ids IS DISTINCT FROM current_authority.worship_invitation_ids
     OR witness.needs_app_admin_quorum IS DISTINCT FROM TRUE
     OR witness.include_lifecycle_event IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Transition authority witness no longer matches the discovered authority set';
  END IF;
  FOR lock_value IN SELECT value FROM unnest(witness.partner_invitation_ids) AS values(value) ORDER BY value LOOP
    PERFORM 1 FROM public.partner_invitations invitation WHERE invitation.id = lock_value FOR UPDATE;
  END LOOP;
  FOR lock_value IN SELECT value FROM unnest(witness.worship_invitation_ids) AS values(value) ORDER BY value LOOP
    PERFORM 1 FROM public.worship_invitations invitation WHERE invitation.id = lock_value FOR UPDATE;
  END LOOP;
  FOR lock_value IN SELECT value FROM unnest(witness.user_ids) AS values(value) ORDER BY value LOOP
    PERFORM 1 FROM public.partner_account_lifecycle_events event
     WHERE event.user_id = lock_value FOR UPDATE;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION partner_internal.acquire_transition_advisories(TEXT, TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION partner_internal.apply_authority_effect(
  target_user_id TEXT,
  account_effect BOOLEAN,
  p_reason_code TEXT DEFAULT 'security_response'
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  profile public.partner_profiles%ROWTYPE;
  prior_account BOOLEAN := FALSE;
  prior_auth BOOLEAN := FALSE;
  prior_sessions BOOLEAN := FALSE;
  account_delta BIGINT := 0;
  auth_delta BIGINT := 0;
  current_transaction TEXT := partner_internal.transaction_id();
BEGIN
  IF p_reason_code NOT IN (
    'lifecycle_transition', 'account_suspended', 'deletion_review',
    'account_deactivated', 'admin_revoked', 'credential_changed',
    'session_expired', 'security_response'
  ) THEN
    RAISE EXCEPTION 'Unknown authority effect reason';
  END IF;
  SELECT * INTO profile
    FROM public.partner_profiles
   WHERE public.partner_profiles.id = target_user_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authority effect target profile is missing';
  END IF;
  INSERT INTO partner_internal.transaction_user_effects(
    transaction_id, user_id, account_applied, auth_applied, reason_code
  ) VALUES (
    current_transaction, target_user_id, FALSE, FALSE, p_reason_code
  ) ON CONFLICT (transaction_id, user_id) DO NOTHING;
  SELECT account_applied, auth_applied, sessions_revoked
    INTO prior_account, prior_auth, prior_sessions
    FROM partner_internal.transaction_user_effects
   WHERE transaction_id = current_transaction
     AND user_id = target_user_id
   FOR UPDATE;
  account_delta := CASE WHEN account_effect AND NOT prior_account THEN 1 ELSE 0 END;
  auth_delta := CASE WHEN NOT prior_auth THEN 1 ELSE 0 END;
  IF account_delta <> 0 OR auth_delta <> 0 THEN
    PERFORM partner_internal.register_profile_update_effect(
      target_user_id,
      profile.active,
      profile.active,
      profile.lifecycle_state,
      profile.lifecycle_state,
      profile.lifecycle_version,
      profile.lifecycle_version,
      profile.lifecycle_changed_at,
      profile.lifecycle_changed_at,
      profile.account_revision,
      profile.account_revision + account_delta,
      profile.auth_generation,
      profile.auth_generation + auth_delta,
      p_reason_code
    );
    UPDATE public.partner_profiles AS target_profile
       SET account_revision = target_profile.account_revision + account_delta,
           auth_generation = target_profile.auth_generation + auth_delta,
           updated_at = CURRENT_TIMESTAMP::TEXT
     WHERE target_profile.id = target_user_id;
  END IF;
  IF NOT prior_sessions THEN
    UPDATE public.partner_sessions
       SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP::TEXT),
           revocation_reason_code = COALESCE(revocation_reason_code, p_reason_code)
     WHERE user_id = target_user_id AND revoked_at IS NULL;
  END IF;
  UPDATE partner_internal.transaction_user_effects
     SET account_applied = prior_account OR account_effect,
         auth_applied = TRUE,
         sessions_revoked = TRUE,
         reason_code = p_reason_code
   WHERE transaction_id = current_transaction
     AND user_id = target_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.advance_authority(
  target_user_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('partner-user-authority:' || target_user_id)
  );
  PERFORM partner_internal.apply_authority_effect(target_user_id, FALSE, 'admin_revoked');
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.transition_profile(
  target_user_id TEXT,
  p_from_state TEXT,
  p_to_state TEXT,
  p_expected_lifecycle_version BIGINT,
  p_expected_account_revision BIGINT,
  p_expected_auth_generation BIGINT,
  p_active INTEGER,
  p_actor_user_id TEXT,
  p_session_id TEXT,
  p_event_type TEXT,
  p_reason_code TEXT,
  p_reason TEXT
)
RETURNS TABLE (
  id TEXT,
  active INTEGER,
  lifecycle_state TEXT,
  lifecycle_version BIGINT,
  account_revision BIGINT,
  auth_generation BIGINT
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  profile public.partner_profiles%ROWTYPE;
  prior_account BOOLEAN := FALSE;
  prior_auth BOOLEAN := FALSE;
  prior_sessions BOOLEAN := FALSE;
  account_delta BIGINT := 0;
  auth_delta BIGINT := 0;
  current_transaction TEXT := partner_internal.transaction_id();
  invitation_ok BOOLEAN := FALSE;
  legacy_ok BOOLEAN := FALSE;
  app_admin_target BOOLEAN := FALSE;
  actor_is_authorized BOOLEAN := FALSE;
  partner_witness_id TEXT;
  worship_witness_id TEXT;
  legacy_user_id TEXT;
  next_event_id TEXT;
  next_lifecycle_changed_at TIMESTAMPTZ := CURRENT_TIMESTAMP;
BEGIN
  IF p_active NOT IN (0, 1) THEN
    RAISE EXCEPTION 'Profile active state is invalid';
  END IF;
  IF p_actor_user_id IS NULL OR char_length(trim(p_actor_user_id)) = 0 THEN
    RAISE EXCEPTION 'A transition actor is required';
  END IF;
  IF p_event_type NOT IN (
    'suspended', 'deletion_review_started', 'deletion_review_approved',
    'deletion_review_cancelled', 'reactivated'
  ) THEN
    RAISE EXCEPTION 'Unknown lifecycle event type';
  END IF;
  IF p_reason IS NULL OR char_length(trim(p_reason)) NOT BETWEEN 2 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Lifecycle event reason must be 2 to 500 printable characters';
  END IF;
  IF p_reason_code NOT IN (
    'lifecycle_transition', 'account_suspended', 'deletion_review',
    'account_deactivated', 'admin_revoked', 'credential_changed',
    'session_expired', 'security_response'
  ) THEN
    RAISE EXCEPTION 'Unknown lifecycle effect reason';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM partner_internal.transition_authority_witnesses witness
     WHERE witness.transaction_id = current_transaction
       AND witness.target_user_id = $1
       AND witness.actor_user_id = p_actor_user_id
       AND witness.needs_app_admin_quorum = TRUE
       AND witness.include_lifecycle_event = TRUE
  ) THEN
    PERFORM partner_internal.acquire_transition_advisories(target_user_id, p_actor_user_id);
  END IF;
  PERFORM partner_internal.lock_transition_rows(target_user_id, p_actor_user_id);
  SELECT * INTO profile
    FROM public.partner_profiles
   WHERE public.partner_profiles.id = target_user_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile lifecycle target is missing';
  END IF;
  IF profile.lifecycle_state IS DISTINCT FROM p_from_state
     OR profile.lifecycle_version IS DISTINCT FROM p_expected_lifecycle_version
     OR profile.account_revision IS DISTINCT FROM p_expected_account_revision
     OR profile.auth_generation IS DISTINCT FROM p_expected_auth_generation THEN
    RAISE EXCEPTION 'Profile lifecycle transition is stale';
  END IF;
  IF profile.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Profile lifecycle target is deleted';
  END IF;
  IF NOT (
    (p_from_state = 'operational' AND profile.active = 1
      AND p_to_state IN ('suspended', 'deletion_review') AND p_active = 0)
    OR (p_from_state = 'operational' AND p_to_state = 'operational'
      AND profile.active = 0 AND p_active = 1)
    OR (p_from_state = 'suspended' AND profile.active = 0
      AND p_to_state = 'operational' AND p_active = 1)
    OR (p_from_state = 'deletion_review' AND profile.active = 0
      AND p_to_state IN ('operational', 'deactivated')
      AND p_active = CASE WHEN p_to_state = 'operational' THEN 1 ELSE 0 END)
    OR (p_from_state = 'deactivated' AND profile.active = 0
      AND p_to_state = 'operational' AND p_active = 1)
  ) THEN
    RAISE EXCEPTION 'Profile lifecycle transition is not legal';
  END IF;
  IF (p_from_state, p_to_state, p_event_type) NOT IN (
    ('operational', 'suspended', 'suspended'),
    ('operational', 'deletion_review', 'deletion_review_started'),
    ('deletion_review', 'deactivated', 'deletion_review_approved'),
    ('deletion_review', 'operational', 'deletion_review_cancelled'),
    ('suspended', 'operational', 'reactivated'),
    ('deactivated', 'operational', 'reactivated'),
    ('operational', 'operational', 'reactivated')
  ) THEN
    RAISE EXCEPTION 'Lifecycle event type does not match the transition';
  END IF;
  IF p_from_state = 'deletion_review' AND p_to_state = 'deactivated'
     AND NOT EXISTS (
       SELECT 1
         FROM public.partner_account_lifecycle_reviews review
        WHERE review.user_id = target_user_id
          AND review.state = 'approved'
          AND review.expected_account_revision = p_expected_account_revision - 1
     ) THEN
    RAISE EXCEPTION 'Deactivation requires an approved deletion review';
  END IF;
  IF profile.active = 0 AND p_active = 1 AND p_to_state = 'operational'
     AND p_from_state IN ('operational', 'deactivated') THEN
    SELECT enrollment.id
      INTO partner_witness_id
      FROM public.partner_restricted_enrollment_sessions enrollment
      JOIN public.partner_invitations invitation ON invitation.id = enrollment.invitation_id
     WHERE enrollment.user_id = target_user_id
       AND enrollment.purpose = 'invitation'
       AND enrollment.consumed_at IS NULL
       AND enrollment.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
       AND invitation.accepted_by_user_id = target_user_id
       AND invitation.accepted_at IS NULL
       AND invitation.revoked_at IS NULL
       AND invitation.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
     ORDER BY enrollment.id
     LIMIT 1
     FOR UPDATE OF enrollment, invitation;
    SELECT enrollment.id
      INTO worship_witness_id
      FROM public.worship_enrollment_sessions enrollment
      JOIN public.worship_invitations invitation ON invitation.id = enrollment.invitation_id
     WHERE enrollment.user_id = target_user_id
       AND enrollment.consumed_at IS NULL
       AND enrollment.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
       AND invitation.accepted_by_user_id = target_user_id
       AND invitation.accepted_at IS NULL
       AND invitation.revoked_at IS NULL
       AND invitation.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
     ORDER BY enrollment.id
     LIMIT 1
     FOR UPDATE OF enrollment, invitation;
    invitation_ok := partner_witness_id IS NOT NULL OR worship_witness_id IS NOT NULL;
    SELECT legacy.user_id
      INTO legacy_user_id
      FROM partner_internal.legacy_inactive_compatibility legacy
     WHERE legacy.user_id = target_user_id
       AND legacy.consumed_at IS NULL
     FOR UPDATE;
    legacy_ok := legacy_user_id IS NOT NULL;
    IF NOT invitation_ok AND NOT legacy_ok THEN
      RAISE EXCEPTION 'Profile activation requires a claimed invitation or one-time legacy inactive compatibility';
    END IF;
    IF NOT invitation_ok AND legacy_ok THEN
      UPDATE partner_internal.legacy_inactive_compatibility
         SET consumed_at = CURRENT_TIMESTAMP
       WHERE user_id = target_user_id
         AND consumed_at IS NULL;
      GET DIAGNOSTICS account_delta = ROW_COUNT;
      legacy_ok := account_delta = 1;
      account_delta := 0;
      IF NOT invitation_ok AND NOT legacy_ok THEN
        RAISE EXCEPTION 'Profile activation requires a claimed invitation or one-time legacy inactive compatibility';
      END IF;
    END IF;
  END IF;
  SELECT EXISTS (
    SELECT 1
      FROM public.partner_sessions session
      JOIN public.partner_profiles actor ON actor.id = session.user_id
      JOIN public.partner_global_role_appointments appointment
        ON appointment.user_id = actor.id
       AND appointment.role = 'app_admin'
       AND appointment.started_at <= CURRENT_TIMESTAMP
       AND appointment.ended_at IS NULL
     WHERE session.id = p_session_id
       AND session.user_id = p_actor_user_id
       AND session.revoked_at IS NULL
       AND session.expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP
       AND (session.absolute_expires_at IS NULL OR session.absolute_expires_at::TIMESTAMPTZ > CURRENT_TIMESTAMP)
       AND session.profile_lifecycle_version = actor.lifecycle_version
       AND session.auth_generation = actor.auth_generation
       AND actor.active = 1
       AND actor.lifecycle_state = 'operational'
       AND actor.deleted_at IS NULL
       AND actor.auth_locked_at IS NULL
       AND actor.transfer_in_progress = FALSE
  ) INTO actor_is_authorized;
  IF NOT actor_is_authorized
     AND NOT (
       p_actor_user_id = target_user_id
       AND p_session_id IS NULL
       AND (invitation_ok OR legacy_ok)
     ) THEN
    RAISE EXCEPTION 'Lifecycle transition actor is not authorized by a current session or target invitation';
  END IF;
  IF profile.active = 1 AND profile.lifecycle_state = 'operational'
     AND (p_active = 0 OR p_to_state <> 'operational') THEN
    app_admin_target := EXISTS (
      SELECT 1
        FROM public.partner_global_role_appointments appointment
       WHERE appointment.user_id = target_user_id
         AND appointment.role = 'app_admin'
         AND appointment.started_at <= CURRENT_TIMESTAMP
         AND appointment.ended_at IS NULL
    );
    IF app_admin_target THEN
      PERFORM partner_internal.assert_app_admin_quorum();
    END IF;
  END IF;
  INSERT INTO partner_internal.transaction_user_effects(
    transaction_id, user_id, account_applied, auth_applied, reason_code
  ) VALUES (
    current_transaction, target_user_id, FALSE, FALSE, p_reason_code
  ) ON CONFLICT (transaction_id, user_id) DO NOTHING;
  SELECT account_applied, auth_applied, sessions_revoked
    INTO prior_account, prior_auth, prior_sessions
    FROM partner_internal.transaction_user_effects
   WHERE transaction_id = current_transaction
     AND user_id = target_user_id
   FOR UPDATE;
  account_delta := CASE WHEN NOT prior_account THEN 1 ELSE 0 END;
  auth_delta := CASE WHEN NOT prior_auth THEN 1 ELSE 0 END;
  PERFORM partner_internal.register_profile_update_effect(
    target_user_id,
    profile.active,
    p_active,
    profile.lifecycle_state,
    p_to_state,
    profile.lifecycle_version,
    profile.lifecycle_version + 1,
    profile.lifecycle_changed_at,
    next_lifecycle_changed_at,
    profile.account_revision,
    profile.account_revision + account_delta,
    profile.auth_generation,
    profile.auth_generation + auth_delta,
    p_reason_code
  );
  IF NOT prior_sessions THEN
    UPDATE public.partner_sessions
       SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP::TEXT),
           revocation_reason_code = COALESCE(revocation_reason_code, p_reason_code)
     WHERE user_id = target_user_id
       AND revoked_at IS NULL;
  END IF;
  UPDATE public.partner_profiles AS target_profile
     SET active = p_active,
         lifecycle_state = p_to_state,
         lifecycle_version = target_profile.lifecycle_version + 1,
         lifecycle_changed_at = next_lifecycle_changed_at,
         account_revision = target_profile.account_revision + account_delta,
         auth_generation = target_profile.auth_generation + auth_delta,
         updated_at = CURRENT_TIMESTAMP::TEXT
   WHERE target_profile.id = target_user_id;
  next_event_id := 'ale_' || md5(current_transaction || ':' || target_user_id || ':' ||
    (profile.lifecycle_version + 1)::TEXT);
  INSERT INTO partner_internal.lifecycle_event_effects(
    transaction_id, user_id, lifecycle_version, actor_user_id, event_type,
    from_state, to_state, account_revision, reason
  ) VALUES (
    current_transaction, target_user_id, profile.lifecycle_version + 1,
    p_actor_user_id, p_event_type, p_from_state, p_to_state,
    profile.account_revision + account_delta, trim(p_reason)
  );
  INSERT INTO public.partner_account_lifecycle_events(
    id, user_id, actor_user_id, event_type, from_state, to_state,
    account_revision, lifecycle_version, reason
  ) VALUES (
    next_event_id, target_user_id, p_actor_user_id, p_event_type,
    p_from_state, p_to_state, profile.account_revision + account_delta,
    profile.lifecycle_version + 1, trim(p_reason)
  );
  UPDATE partner_internal.transaction_user_effects
     SET account_applied = TRUE,
         auth_applied = TRUE,
         sessions_revoked = TRUE,
         reason_code = p_reason_code
   WHERE transaction_id = current_transaction
     AND user_id = target_user_id;
  id := profile.id;
  active := p_active;
  lifecycle_state := p_to_state;
  lifecycle_version := profile.lifecycle_version + 1;
  account_revision := profile.account_revision + account_delta;
  auth_generation := profile.auth_generation + auth_delta;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION partner_internal.guard_profile_change(
  old_row public.partner_profiles,
  new_row public.partner_profiles
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  effect RECORD;
  protected_change BOOLEAN := FALSE;
BEGIN
  IF old_row.deleted_at IS DISTINCT FROM new_row.deleted_at THEN
    RAISE EXCEPTION 'Profile deleted_at can only change through the account lifecycle review';
  END IF;
  protected_change := old_row.active IS DISTINCT FROM new_row.active
    OR old_row.lifecycle_state IS DISTINCT FROM new_row.lifecycle_state
    OR old_row.lifecycle_version IS DISTINCT FROM new_row.lifecycle_version
    OR old_row.lifecycle_changed_at IS DISTINCT FROM new_row.lifecycle_changed_at
    OR old_row.account_revision IS DISTINCT FROM new_row.account_revision
    OR old_row.auth_generation IS DISTINCT FROM new_row.auth_generation;
  IF NOT protected_change THEN RETURN TRUE; END IF;
  SELECT update_effect.*
    INTO effect
    FROM partner_internal.profile_update_effects update_effect
   WHERE update_effect.transaction_id = partner_internal.transaction_id()
     AND update_effect.user_id = new_row.id
     AND update_effect.consumed_at IS NULL
   ORDER BY update_effect.effect_sequence DESC
   LIMIT 1
   FOR UPDATE;
  IF FOUND
     AND effect.old_active = old_row.active
     AND effect.new_active = new_row.active
     AND effect.old_lifecycle_state IS NOT DISTINCT FROM old_row.lifecycle_state
     AND effect.new_lifecycle_state IS NOT DISTINCT FROM new_row.lifecycle_state
     AND effect.old_lifecycle_version = old_row.lifecycle_version
     AND effect.new_lifecycle_version = new_row.lifecycle_version
     AND effect.old_lifecycle_changed_at IS NOT DISTINCT FROM old_row.lifecycle_changed_at
     AND effect.new_lifecycle_changed_at IS NOT DISTINCT FROM new_row.lifecycle_changed_at
     AND effect.old_account_revision = old_row.account_revision
     AND effect.new_account_revision = new_row.account_revision
     AND effect.old_auth_generation = old_row.auth_generation
     AND effect.new_auth_generation = new_row.auth_generation THEN
    UPDATE partner_internal.profile_update_effects
       SET consumed_at = CURRENT_TIMESTAMP
     WHERE transaction_id = effect.transaction_id
       AND user_id = effect.user_id
       AND effect_sequence = effect.effect_sequence
       AND consumed_at IS NULL;
    RETURN TRUE;
  END IF;
  IF old_row.active IS NOT DISTINCT FROM new_row.active
     AND old_row.lifecycle_state IS NOT DISTINCT FROM new_row.lifecycle_state
     AND old_row.lifecycle_version IS NOT DISTINCT FROM new_row.lifecycle_version
     AND old_row.lifecycle_changed_at IS NOT DISTINCT FROM new_row.lifecycle_changed_at THEN
    RAISE EXCEPTION 'Profile authority revisions require a database-owned effect';
  END IF;
  IF old_row.active = 1 AND new_row.active = 0 THEN
    RAISE EXCEPTION 'Profile active state can only be disabled by a versioned lifecycle transition';
  END IF;
  IF old_row.active = 0 AND new_row.active = 1 THEN
    RAISE EXCEPTION 'Profile active state can only be enabled by a claimed invitation or versioned lifecycle transition';
  END IF;
  RAISE EXCEPTION 'Profile lifecycle state can only change through a valid lifecycle edge';
END;
$$;

CREATE OR REPLACE FUNCTION partner_guard_profile_lifecycle_edge()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM partner_internal.guard_profile_change(OLD, NEW);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_guard_profile_lifecycle_edge ON partner_profiles;
CREATE TRIGGER trg_partner_guard_profile_lifecycle_edge
BEFORE UPDATE OF active, lifecycle_state, lifecycle_version, lifecycle_changed_at,
  account_revision, auth_generation, deleted_at ON partner_profiles
FOR EACH ROW EXECUTE FUNCTION public.partner_guard_profile_lifecycle_edge();

CREATE OR REPLACE FUNCTION partner_reject_profile_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Partner profiles cannot be physically deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_reject_profile_delete ON partner_profiles;
CREATE TRIGGER trg_partner_reject_profile_delete
BEFORE DELETE ON partner_profiles
FOR EACH ROW EXECUTE FUNCTION public.partner_reject_profile_delete();

CREATE OR REPLACE FUNCTION partner_invalidate_user_auth(target_user_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM partner_internal.apply_authority_effect(target_user_id, FALSE, 'security_response');
END;
$$;

CREATE OR REPLACE FUNCTION partner_advance_authority_revision(target_user_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM partner_internal.apply_authority_effect(target_user_id, TRUE, 'admin_revoked');
END;
$$;

CREATE OR REPLACE FUNCTION partner_invalidate_auth_on_authority_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_user_id TEXT;
  old_app_admin_authority BOOLEAN := FALSE;
  app_admin_authority BOOLEAN := FALSE;
BEGIN
  IF TG_TABLE_NAME = 'partner_global_role_appointments' THEN
    IF TG_OP = 'DELETE' THEN
      old_app_admin_authority := OLD.role = 'app_admin';
      app_admin_authority := old_app_admin_authority;
    ELSIF TG_OP = 'UPDATE' THEN
      old_app_admin_authority := OLD.role = 'app_admin';
      app_admin_authority := old_app_admin_authority OR NEW.role = 'app_admin';
    ELSE
      app_admin_authority := NEW.role = 'app_admin';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    PERFORM partner_internal.apply_authority_effect(
      OLD.user_id, old_app_admin_authority,
      CASE WHEN old_app_admin_authority THEN 'admin_revoked' ELSE 'security_response' END
    );
  END IF;
  target_user_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  PERFORM partner_internal.apply_authority_effect(
    target_user_id, app_admin_authority, CASE WHEN app_admin_authority THEN 'admin_revoked' ELSE 'security_response' END
  );
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION partner_invalidate_auth_on_profile_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.display_name IS DISTINCT FROM NEW.display_name
     OR OLD.language IS DISTINCT FROM NEW.language
     OR OLD.auth_locked_at IS DISTINCT FROM NEW.auth_locked_at
     OR OLD.auth_lock_reason IS DISTINCT FROM NEW.auth_lock_reason
     OR OLD.transfer_in_progress IS DISTINCT FROM NEW.transfer_in_progress THEN
    PERFORM partner_internal.apply_authority_effect(NEW.id, FALSE, 'security_response');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_profile_auth_invalidation ON partner_profiles;
CREATE TRIGGER trg_partner_profile_auth_invalidation
AFTER UPDATE OF display_name, language, auth_locked_at, auth_lock_reason, transfer_in_progress
ON partner_profiles
FOR EACH ROW EXECUTE FUNCTION public.partner_invalidate_auth_on_profile_change();

CREATE OR REPLACE FUNCTION partner_internal.guard_session_insert(
  target_user_id TEXT,
  session_lifecycle_version BIGINT,
  session_auth_generation BIGINT,
  session_expires_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE profile RECORD;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('partner-user-authority:' || target_user_id)
  );
  SELECT id, active, lifecycle_state, lifecycle_version, auth_generation,
         deleted_at, auth_locked_at, transfer_in_progress
    INTO profile
    FROM public.partner_profiles
   WHERE id = target_user_id
   FOR UPDATE;
  IF NOT FOUND
     OR profile.active <> 1
     OR profile.lifecycle_state <> 'operational'
     OR profile.deleted_at IS NOT NULL
     OR profile.auth_locked_at IS NOT NULL
     OR profile.transfer_in_progress
     OR session_lifecycle_version <> profile.lifecycle_version
     OR session_auth_generation <> profile.auth_generation
     OR session_expires_at <= CURRENT_TIMESTAMP THEN
    RAISE EXCEPTION 'Session profile state is stale or unavailable';
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION partner_guard_session_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM partner_internal.guard_session_insert(
    NEW.user_id, NEW.profile_lifecycle_version, NEW.auth_generation, NEW.expires_at::TIMESTAMPTZ
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_session_lifecycle_guard ON partner_sessions;
CREATE TRIGGER trg_partner_session_lifecycle_guard
BEFORE INSERT ON partner_sessions
FOR EACH ROW EXECUTE FUNCTION public.partner_guard_session_lifecycle();

CREATE OR REPLACE FUNCTION partner_internal.assert_app_admin_quorum()
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE capable_count INTEGER;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(728014520191);
  SELECT COUNT(DISTINCT profile.id)::INTEGER INTO capable_count
    FROM public.partner_profiles profile
    JOIN public.partner_global_role_appointments appointment
      ON appointment.user_id = profile.id
     AND appointment.role = 'app_admin'
     AND appointment.started_at <= CURRENT_TIMESTAMP
     AND appointment.ended_at IS NULL
    JOIN public.partner_password_credentials password
      ON password.user_id = profile.id
     AND password.algorithm = 'scrypt-v1'
     AND octet_length(password.password_salt) = 16
     AND octet_length(password.password_hash) = 64
   WHERE profile.active = 1
     AND profile.lifecycle_state = 'operational'
     AND profile.deleted_at IS NULL
     AND profile.auth_locked_at IS NULL
     AND profile.transfer_in_progress = FALSE;
  IF capable_count <= 1 THEN
    RAISE EXCEPTION 'Keep another authenticating administrator before ending the last administrator';
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION partner_guard_app_admin_quorum()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (TG_OP = 'DELETE' AND OLD.role = 'app_admin')
     OR (TG_OP = 'UPDATE'
       AND (OLD.role = 'app_admin' OR NEW.role = 'app_admin')
       AND (OLD.role IS DISTINCT FROM NEW.role
         OR OLD.ended_at IS DISTINCT FROM NEW.ended_at
         OR OLD.user_id IS DISTINCT FROM NEW.user_id)) THEN
    PERFORM partner_internal.assert_app_admin_quorum();
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_guard_app_admin_quorum ON partner_global_role_appointments;
CREATE TRIGGER trg_partner_guard_app_admin_quorum
BEFORE DELETE OR UPDATE OF ended_at, role, user_id ON partner_global_role_appointments
FOR EACH ROW EXECUTE FUNCTION public.partner_guard_app_admin_quorum();

DROP TRIGGER IF EXISTS trg_partner_legacy_leader_auth_invalidation ON partner_leader_appointments;
CREATE TRIGGER trg_partner_legacy_leader_auth_invalidation
AFTER INSERT OR UPDATE OR DELETE ON partner_leader_appointments
FOR EACH ROW EXECUTE FUNCTION public.partner_invalidate_auth_on_authority_change();

ALTER TABLE partner_account_lifecycle_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_account_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_email_change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA partner_internal FROM PUBLIC;
REVOKE ALL ON TABLE partner_internal.transaction_user_effects,
  partner_internal.profile_update_effects, partner_internal.lifecycle_event_effects,
  partner_internal.legacy_inactive_compatibility,
  partner_internal.transition_authority_witnesses FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.transaction_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.register_profile_update_effect(
  TEXT, INTEGER, INTEGER, TEXT, TEXT, BIGINT, BIGINT, TIMESTAMPTZ, TIMESTAMPTZ,
  BIGINT, BIGINT, BIGINT, BIGINT, TEXT
) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.apply_authority_effect(TEXT, BOOLEAN, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.advance_authority(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.record_transition_authority_witness(
  TEXT, TEXT, JSONB, JSONB, JSONB, JSONB, JSONB, BOOLEAN, BOOLEAN
) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.lock_transition_rows(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.transition_profile(
  TEXT, TEXT, TEXT, BIGINT, BIGINT, BIGINT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.guard_profile_change(public.partner_profiles, public.partner_profiles) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.guard_session_insert(TEXT, BIGINT, BIGINT, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION partner_internal.assert_app_admin_quorum() FROM PUBLIC;
REVOKE ALL ON TABLE partner_account_lifecycle_reviews,
  partner_account_lifecycle_events, partner_email_change_requests, partner_outbox FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_account_lifecycle_review_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_account_lifecycle_event_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_email_change_request_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_expire_email_change_requests() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_outbox_retry_delay_seconds(SMALLINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_outbox_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_purge_terminal_outbox(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_guard_profile_lifecycle_edge() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_reject_profile_delete() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_invalidate_user_auth(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_advance_authority_revision(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_invalidate_auth_on_authority_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_invalidate_auth_on_profile_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_guard_session_lifecycle() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.partner_guard_app_admin_quorum() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON SCHEMA partner_internal FROM anon;
    REVOKE ALL ON TABLE partner_internal.transaction_user_effects,
      partner_internal.profile_update_effects, partner_internal.lifecycle_event_effects,
      partner_internal.legacy_inactive_compatibility,
      partner_internal.transition_authority_witnesses FROM anon;
    REVOKE ALL ON TABLE partner_account_lifecycle_reviews,
      partner_account_lifecycle_events, partner_email_change_requests, partner_outbox FROM anon;
    REVOKE ALL ON FUNCTION public.partner_account_lifecycle_review_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_account_lifecycle_event_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_email_change_request_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_expire_email_change_requests() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_outbox_retry_delay_seconds(SMALLINT) FROM anon;
    REVOKE ALL ON FUNCTION public.partner_outbox_guard() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_purge_terminal_outbox(INTEGER) FROM anon;
    REVOKE ALL ON FUNCTION public.partner_guard_profile_lifecycle_edge() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_reject_profile_delete() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_invalidate_user_auth(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION public.partner_advance_authority_revision(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION public.partner_invalidate_auth_on_authority_change() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_invalidate_auth_on_profile_change() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_guard_session_lifecycle() FROM anon;
    REVOKE ALL ON FUNCTION public.partner_guard_app_admin_quorum() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON SCHEMA partner_internal FROM authenticated;
    REVOKE ALL ON TABLE partner_internal.transaction_user_effects,
      partner_internal.profile_update_effects, partner_internal.lifecycle_event_effects,
      partner_internal.legacy_inactive_compatibility,
      partner_internal.transition_authority_witnesses FROM authenticated;
    REVOKE ALL ON TABLE partner_account_lifecycle_reviews,
      partner_account_lifecycle_events, partner_email_change_requests, partner_outbox FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_account_lifecycle_review_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_account_lifecycle_event_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_email_change_request_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_expire_email_change_requests() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_outbox_retry_delay_seconds(SMALLINT) FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_outbox_guard() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_purge_terminal_outbox(INTEGER) FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_guard_profile_lifecycle_edge() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_reject_profile_delete() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_invalidate_user_auth(TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_advance_authority_revision(TEXT) FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_invalidate_auth_on_authority_change() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_invalidate_auth_on_profile_change() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_guard_session_lifecycle() FROM authenticated;
    REVOKE ALL ON FUNCTION public.partner_guard_app_admin_quorum() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON SCHEMA partner_internal FROM service_role;
    REVOKE ALL ON TABLE partner_internal.transaction_user_effects,
      partner_internal.profile_update_effects, partner_internal.lifecycle_event_effects,
      partner_internal.legacy_inactive_compatibility,
      partner_internal.transition_authority_witnesses FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.transaction_id() FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.register_profile_update_effect(
      TEXT, INTEGER, INTEGER, TEXT, TEXT, BIGINT, BIGINT, TIMESTAMPTZ, TIMESTAMPTZ,
      BIGINT, BIGINT, BIGINT, BIGINT, TEXT
    ) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.apply_authority_effect(TEXT, BOOLEAN, TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.advance_authority(TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.acquire_transition_advisories(TEXT, TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.discover_transition_authority(TEXT, TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.record_transition_authority_witness(
      TEXT, TEXT, JSONB, JSONB, JSONB, JSONB, JSONB, BOOLEAN, BOOLEAN
    ) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.lock_transition_rows(TEXT, TEXT) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.transition_profile(
      TEXT, TEXT, TEXT, BIGINT, BIGINT, BIGINT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT
    ) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.guard_profile_change(public.partner_profiles, public.partner_profiles) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.guard_session_insert(TEXT, BIGINT, BIGINT, TIMESTAMPTZ) FROM service_role;
    REVOKE ALL ON FUNCTION partner_internal.assert_app_admin_quorum() FROM service_role;
    GRANT USAGE ON SCHEMA partner_internal TO service_role;
    GRANT EXECUTE ON FUNCTION partner_internal.transition_profile(
      TEXT, TEXT, TEXT, BIGINT, BIGINT, BIGINT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT
    ) TO service_role;
    GRANT EXECUTE ON FUNCTION partner_internal.record_transition_authority_witness(
      TEXT, TEXT, JSONB, JSONB, JSONB, JSONB, JSONB, BOOLEAN, BOOLEAN
    ) TO service_role;
    GRANT EXECUTE ON FUNCTION partner_internal.advance_authority(TEXT) TO service_role;
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1044, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
