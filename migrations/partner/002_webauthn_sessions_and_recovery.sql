-- Partner Scheduling migration 002
-- Adds passkeys, server-held ceremonies, one-time recovery, and revocable sessions.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  credential_id BYTEA NOT NULL UNIQUE,
  public_key BYTEA NOT NULL,
  public_key_algorithm INTEGER NOT NULL,
  sign_count BIGINT NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  transports TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  discoverable BOOLEAN NOT NULL DEFAULT TRUE,
  backup_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  backup_state BOOLEAN NOT NULL DEFAULT FALSE,
  authenticator_attachment TEXT
    CHECK (authenticator_attachment IS NULL OR authenticator_attachment IN ('platform', 'cross-platform')),
  aaguid UUID,
  credential_label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id),
  revocation_reason TEXT,
  CHECK (cardinality(transports) <= 8),
  CHECK (credential_label IS NULL OR char_length(credential_label) BETWEEN 1 AND 80),
  CHECK (revocation_reason IS NULL OR char_length(revocation_reason) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS idx_partner_active_webauthn_credentials
  ON partner_webauthn_credentials(user_id, last_used_at DESC)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_webauthn_challenges (
  id TEXT PRIMARY KEY,
  challenge_hash BYTEA NOT NULL UNIQUE,
  ceremony TEXT NOT NULL CHECK (ceremony IN ('registration', 'authentication')),
  user_id TEXT REFERENCES partner_profiles(id),
  session_id TEXT REFERENCES partner_sessions(id),
  expected_origin TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  user_verification TEXT NOT NULL DEFAULT 'required'
    CHECK (user_verification IN ('required', 'preferred', 'discouraged')),
  registration_context TEXT
    CHECK (registration_context IS NULL OR registration_context IN ('invitation', 'recovery', 'bootstrap', 'settings')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK (expires_at > created_at),
  CHECK (
    (ceremony = 'registration' AND user_id IS NOT NULL)
    OR ceremony = 'authentication'
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_open_webauthn_challenges
  ON partner_webauthn_challenges(expires_at)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_recovery_tokens (
  id TEXT PRIMARY KEY,
  token_hash BYTEA NOT NULL UNIQUE,
  target_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  issued_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  issued_under_scoped_appointment_id TEXT REFERENCES partner_scoped_role_appointments(id),
  issued_under_global_appointment_id TEXT REFERENCES partner_global_role_appointments(id),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 2 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  consumed_session_id TEXT REFERENCES partner_sessions(id),
  revoked_at TIMESTAMPTZ,
  revoked_by_user_id TEXT REFERENCES partner_profiles(id),
  revocation_reason TEXT,
  revoke_existing_sessions BOOLEAN NOT NULL DEFAULT TRUE,
  enrollment_completed_at TIMESTAMPTZ,
  CHECK (expires_at > created_at),
  CHECK (consumed_at IS NULL OR revoked_at IS NULL),
  CHECK (
    num_nonnulls(issued_under_scoped_appointment_id, issued_under_global_appointment_id) = 1
  ),
  CHECK (revocation_reason IS NULL OR char_length(revocation_reason) BETWEEN 1 AND 500)
);

CREATE INDEX IF NOT EXISTS idx_partner_open_recovery_tokens
  ON partner_recovery_tokens(target_user_id, expires_at)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION partner_validate_recovery_issuer()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  scoped partner_scoped_role_appointments%ROWTYPE;
  global_role partner_global_role_appointments%ROWTYPE;
  target partner_roster_placements%ROWTYPE;
  issuer_profile partner_profiles%ROWTYPE;
  target_profile partner_profiles%ROWTYPE;
  target_is_protected BOOLEAN;
BEGIN
  SELECT * INTO issuer_profile FROM partner_profiles WHERE id = NEW.issued_by_user_id;
  SELECT * INTO target_profile FROM partner_profiles WHERE id = NEW.target_user_id;
  IF issuer_profile.id IS NULL OR issuer_profile.active <> 1
    OR target_profile.id IS NULL OR target_profile.active <> 1 THEN
    RAISE EXCEPTION 'Recovery requires active issuer and target profiles';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM partner_global_role_appointments appointment
    WHERE appointment.user_id = NEW.target_user_id AND appointment.ended_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM partner_scoped_role_appointments appointment
    WHERE appointment.user_id = NEW.target_user_id
      AND appointment.role = 'group_leader' AND appointment.ended_at IS NULL
  ) INTO target_is_protected;

  IF NEW.issued_under_global_appointment_id IS NOT NULL THEN
    SELECT * INTO global_role
    FROM partner_global_role_appointments
    WHERE id = NEW.issued_under_global_appointment_id;
    IF NOT FOUND OR global_role.user_id <> NEW.issued_by_user_id
      OR global_role.role <> 'app_admin' OR global_role.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only an active app-admin appointment may issue global recovery';
    END IF;
    IF target_is_protected AND NEW.target_user_id = NEW.issued_by_user_id THEN
      RAISE EXCEPTION 'Protected accounts require recovery by another app admin';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO scoped
  FROM partner_scoped_role_appointments
  WHERE id = NEW.issued_under_scoped_appointment_id;
  SELECT * INTO target
  FROM partner_roster_placements
  WHERE user_id = NEW.target_user_id AND ended_at IS NULL;

  IF scoped.id IS NULL OR scoped.user_id <> NEW.issued_by_user_id
    OR scoped.role <> 'group_leader' OR scoped.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Recovery issuer requires an active group-leader appointment';
  END IF;
  IF target.id IS NULL OR target.group_id <> scoped.group_id OR target_is_protected THEN
    RAISE EXCEPTION 'Recovery target is outside the issuer scope';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_recovery_issuer
  ON partner_recovery_tokens;
CREATE TRIGGER trg_partner_validate_recovery_issuer
BEFORE INSERT OR UPDATE OF target_user_id, issued_by_user_id,
  issued_under_scoped_appointment_id, issued_under_global_appointment_id
ON partner_recovery_tokens
FOR EACH ROW EXECUTE FUNCTION partner_validate_recovery_issuer();

CREATE TABLE IF NOT EXISTS partner_restricted_enrollment_sessions (
  id TEXT PRIMARY KEY,
  token_hash BYTEA NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('invitation', 'recovery', 'bootstrap')),
  invitation_id TEXT REFERENCES partner_invitations(id),
  recovery_token_id TEXT REFERENCES partner_recovery_tokens(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK (expires_at > created_at),
  CHECK (
    (purpose = 'invitation' AND invitation_id IS NOT NULL AND recovery_token_id IS NULL)
    OR (purpose = 'recovery' AND recovery_token_id IS NOT NULL AND invitation_id IS NULL)
    OR (purpose = 'bootstrap' AND invitation_id IS NULL AND recovery_token_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_partner_open_enrollment_sessions
  ON partner_restricted_enrollment_sessions(user_id, expires_at)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_auth_bootstrap_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  token_hash BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  consumed_by_user_id TEXT REFERENCES partner_profiles(id),
  CHECK (expires_at > created_at)
);

ALTER TABLE partner_sessions
  ADD COLUMN IF NOT EXISTS auth_generation BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS authentication_method TEXT,
  ADD COLUMN IF NOT EXISTS device_label TEXT,
  ADD COLUMN IF NOT EXISTS idle_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS absolute_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_authenticated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS credential_id TEXT REFERENCES partner_webauthn_credentials(id),
  ADD COLUMN IF NOT EXISTS replaced_by_session_id TEXT REFERENCES partner_sessions(id),
  ADD COLUMN IF NOT EXISTS ip_hash BYTEA,
  ADD COLUMN IF NOT EXISTS user_agent_hash BYTEA;

ALTER TABLE partner_sessions
  DROP CONSTRAINT IF EXISTS partner_sessions_authentication_method_check;
ALTER TABLE partner_sessions
  ADD CONSTRAINT partner_sessions_authentication_method_check
  CHECK (
    authentication_method IS NULL
    OR authentication_method IN ('passkey', 'invitation_enrollment', 'recovery_enrollment', 'bootstrap_enrollment')
  );

CREATE INDEX IF NOT EXISTS idx_partner_session_generation
  ON partner_sessions(user_id, auth_generation, absolute_expires_at)
  WHERE revoked_at IS NULL;

CREATE OR REPLACE FUNCTION partner_invalidate_user_auth(target_user_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE partner_profiles
  SET auth_generation = auth_generation + 1,
      updated_at = CURRENT_TIMESTAMP::TEXT
  WHERE id = target_user_id;

  UPDATE partner_sessions
  SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP::TEXT)
  WHERE user_id = target_user_id AND revoked_at IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION partner_invalidate_auth_on_authority_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM partner_invalidate_user_auth(
    CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END
  );
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_roster_auth_invalidation
  ON partner_roster_placements;
CREATE TRIGGER trg_partner_roster_auth_invalidation
AFTER INSERT OR UPDATE OR DELETE ON partner_roster_placements
FOR EACH ROW EXECUTE FUNCTION partner_invalidate_auth_on_authority_change();

DROP TRIGGER IF EXISTS trg_partner_scoped_role_auth_invalidation
  ON partner_scoped_role_appointments;
CREATE TRIGGER trg_partner_scoped_role_auth_invalidation
AFTER INSERT OR UPDATE OR DELETE ON partner_scoped_role_appointments
FOR EACH ROW EXECUTE FUNCTION partner_invalidate_auth_on_authority_change();

DROP TRIGGER IF EXISTS trg_partner_global_role_auth_invalidation
  ON partner_global_role_appointments;
CREATE TRIGGER trg_partner_global_role_auth_invalidation
AFTER INSERT OR UPDATE OR DELETE ON partner_global_role_appointments
FOR EACH ROW EXECUTE FUNCTION partner_invalidate_auth_on_authority_change();

DROP TRIGGER IF EXISTS trg_partner_webauthn_auth_invalidation
  ON partner_webauthn_credentials;
CREATE TRIGGER trg_partner_webauthn_auth_invalidation
AFTER INSERT OR DELETE OR UPDATE OF user_id, credential_id, public_key, revoked_at
ON partner_webauthn_credentials
FOR EACH ROW EXECUTE FUNCTION partner_invalidate_auth_on_authority_change();

CREATE OR REPLACE FUNCTION partner_invalidate_auth_on_recovery_consumption()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL
    AND NEW.revoke_existing_sessions THEN
    PERFORM partner_invalidate_user_auth(NEW.target_user_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_recovery_auth_invalidation
  ON partner_recovery_tokens;
CREATE TRIGGER trg_partner_recovery_auth_invalidation
AFTER UPDATE OF consumed_at ON partner_recovery_tokens
FOR EACH ROW EXECUTE FUNCTION partner_invalidate_auth_on_recovery_consumption();

CREATE OR REPLACE FUNCTION partner_invalidate_auth_on_profile_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM partner_invalidate_user_auth(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_profile_auth_invalidation
  ON partner_profiles;
CREATE TRIGGER trg_partner_profile_auth_invalidation
AFTER UPDATE OF display_name, language, active, auth_locked_at, auth_lock_reason
ON partner_profiles
FOR EACH ROW
WHEN (
  OLD.display_name IS DISTINCT FROM NEW.display_name
  OR OLD.language IS DISTINCT FROM NEW.language
  OR OLD.active IS DISTINCT FROM NEW.active
  OR OLD.auth_locked_at IS DISTINCT FROM NEW.auth_locked_at
  OR OLD.auth_lock_reason IS DISTINCT FROM NEW.auth_lock_reason
)
EXECUTE FUNCTION partner_invalidate_auth_on_profile_change();

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1002, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
