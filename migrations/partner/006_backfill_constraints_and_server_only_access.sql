-- Partner Scheduling migration 006
-- Backfills canonical authority, serializes and rejects overlapping member
-- assignment writes, and blocks direct browser-role access to all Partner
-- Scheduling tables.

BEGIN;

INSERT INTO partner_roster_placements (
  id,
  user_id,
  age_group_id,
  group_id,
  unit_id,
  started_at,
  created_by_user_id,
  created_at,
  updated_at
)
SELECT
  'legacy-placement-' || membership.id,
  membership.user_id,
  membership.age_group_id,
  membership.group_id,
  membership.unit_id,
  membership.started_at::TIMESTAMPTZ,
  COALESCE(membership.created_by, membership.user_id),
  membership.started_at::TIMESTAMPTZ,
  CURRENT_TIMESTAMP
FROM partner_memberships membership
WHERE membership.active = 1
  AND membership.role <> 'app_admin'
  AND membership.age_group_id IS NOT NULL
  AND membership.group_id IS NOT NULL
ON CONFLICT (id) DO NOTHING;

INSERT INTO partner_scoped_role_appointments (
  id,
  user_id,
  roster_placement_id,
  role,
  age_group_id,
  group_id,
  unit_id,
  started_at,
  appointed_by_user_id,
  created_at
)
SELECT
  'legacy-scoped-role-' || appointment.id,
  appointment.user_id,
  'legacy-placement-' || membership.id,
  appointment.role,
  appointment.age_group_id,
  appointment.group_id,
  appointment.unit_id,
  appointment.started_at::TIMESTAMPTZ,
  COALESCE(membership.created_by, appointment.user_id),
  appointment.started_at::TIMESTAMPTZ
FROM partner_leader_appointments appointment
JOIN partner_memberships membership ON membership.id = appointment.membership_id
WHERE appointment.ended_at IS NULL
  AND membership.active = 1
ON CONFLICT (id) DO NOTHING;

INSERT INTO partner_global_role_appointments (
  id,
  user_id,
  role,
  started_at,
  appointed_by_user_id,
  appointment_reason,
  created_at
)
SELECT
  'legacy-global-role-' || membership.id,
  membership.user_id,
  'app_admin',
  membership.started_at::TIMESTAMPTZ,
  COALESCE(membership.created_by, membership.user_id),
  'Backfilled from the existing administrator membership',
  membership.started_at::TIMESTAMPTZ
FROM partner_memberships membership
WHERE membership.active = 1 AND membership.role = 'app_admin'
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION partner_prevent_assignment_member_overlap()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  candidate partner_assignments%ROWTYPE;
BEGIN
  IF NEW.active <> 1 THEN
    RETURN NEW;
  END IF;

  -- Every assignment writer, including a direct server-side SQL writer, uses
  -- the same per-member transaction lock before checking for overlap.
  PERFORM pg_advisory_xact_lock(
    hashtext('partner-user-authority:' || NEW.user_id)
  );
  PERFORM pg_advisory_xact_lock(
    hashtext('partner-assignment:' || NEW.assignment_id)
  );

  SELECT * INTO candidate
  FROM partner_assignments
  WHERE id = NEW.assignment_id;

  IF candidate.id IS NULL THEN
    RAISE EXCEPTION 'Assignment does not exist';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM partner_assignment_members existing_member
    JOIN partner_assignments existing_assignment
      ON existing_assignment.id = existing_member.assignment_id
    WHERE existing_member.user_id = NEW.user_id
      AND existing_member.active = 1
      AND existing_member.id <> NEW.id
      AND existing_assignment.status <> 'cancelled'
      AND candidate.status <> 'cancelled'
      AND existing_assignment.date = candidate.date
      AND existing_assignment.start_time < candidate.end_time
      AND existing_assignment.end_time > candidate.start_time
  ) THEN
    RAISE EXCEPTION 'Member has an overlapping active assignment';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_prevent_assignment_member_overlap
  ON partner_assignment_members;
CREATE TRIGGER trg_partner_prevent_assignment_member_overlap
BEFORE INSERT OR UPDATE OF assignment_id, user_id, active
ON partner_assignment_members
FOR EACH ROW EXECUTE FUNCTION partner_prevent_assignment_member_overlap();

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename LIKE 'partner\_%' ESCAPE '\'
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
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1006, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
