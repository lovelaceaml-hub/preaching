-- LV Zion migration 046: correct the app-admin quorum for a frozen transfer
-- source.
--
-- partner_internal.assert_app_admin_quorum runs from a BEFORE trigger on
-- partner_global_role_appointments and from transition_profile while the
-- subject profile is still operational. In both ordinary paths the subject is
-- still inside its own count, so "capable_count <= 1" reads as "no OTHER
-- authenticating administrator remains".
--
-- The only thing that dropped the subject from its own count was the
-- "profile.transfer_in_progress = FALSE" filter. During an account transfer the
-- source is frozen before its appointment ends, so the rule silently became
-- "at least two others must remain", and a transfer of an administrator to a
-- destination that already held administrator authority was refused even though
-- authority never lapsed. Removing that one filter restores the intended rule
-- and matches the locked transfer matrix: a source plus a destination that are
-- the only two administrators passes with a count of two, and a source that is
-- the only administrator with a non-administrator destination is still refused
-- with a count of one.
--
-- Suspension, role removal, deletion review, and approval are unchanged,
-- because those subjects are never frozen. The freeze is visible only inside
-- the apply and reversal transactions: apply sets it, and reversal clears it at
-- the end, after the deactivated to operational transition. No quorum check
-- runs after the transition that observes it, so no other transaction and no
-- later check is affected.

BEGIN;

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
     AND profile.auth_locked_at IS NULL;
  IF capable_count <= 1 THEN
    RAISE EXCEPTION 'Keep another authenticating administrator before ending the last administrator';
  END IF;
  RETURN TRUE;
END;
$$;

-- CREATE OR REPLACE keeps the existing ACL, but the boundary is restated here
-- so the privileges on this function are unambiguous in this migration alone.
REVOKE ALL ON FUNCTION partner_internal.assert_app_admin_quorum() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION partner_internal.assert_app_admin_quorum() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION partner_internal.assert_app_admin_quorum() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON FUNCTION partner_internal.assert_app_admin_quorum() FROM service_role;
  END IF;
END
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1046, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
