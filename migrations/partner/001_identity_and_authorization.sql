-- Partner Scheduling migration 001
-- Separates roster placement from scoped leadership and global authority.
-- PostgreSQL only. Apply with a migration runner before deploying matching code.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_roster_placements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  group_id TEXT NOT NULL,
  unit_id TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  created_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  ending_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (group_id, age_group_id)
    REFERENCES partner_groups(id, age_group_id),
  FOREIGN KEY (unit_id, group_id, age_group_id)
    REFERENCES partner_units(id, group_id, age_group_id),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK (ending_reason IS NULL OR char_length(ending_reason) BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_roster_placement
  ON partner_roster_placements(user_id)
  WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_roster_placement_scope
  ON partner_roster_placements(age_group_id, group_id, unit_id)
  WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS partner_scoped_role_appointments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  roster_placement_id TEXT NOT NULL REFERENCES partner_roster_placements(id),
  role TEXT NOT NULL CHECK (role IN ('group_leader', 'unit_leader')),
  age_group_id TEXT NOT NULL REFERENCES partner_age_groups(id),
  group_id TEXT NOT NULL,
  unit_id TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  appointed_by_user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  appointment_reason TEXT,
  ending_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (group_id, age_group_id)
    REFERENCES partner_groups(id, age_group_id),
  FOREIGN KEY (unit_id, group_id, age_group_id)
    REFERENCES partner_units(id, group_id, age_group_id),
  CHECK (
    (role = 'group_leader' AND unit_id IS NULL)
    OR (role = 'unit_leader' AND unit_id IS NOT NULL)
  ),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK (appointment_reason IS NULL OR char_length(appointment_reason) BETWEEN 1 AND 500),
  CHECK (ending_reason IS NULL OR char_length(ending_reason) BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_scoped_role_per_scope
  ON partner_scoped_role_appointments(
    user_id,
    role,
    age_group_id,
    group_id,
    COALESCE(unit_id, '')
  )
  WHERE ended_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_group_leader_v2
  ON partner_scoped_role_appointments(group_id)
  WHERE role = 'group_leader' AND ended_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_unit_leader_v2
  ON partner_scoped_role_appointments(unit_id)
  WHERE role = 'unit_leader' AND ended_at IS NULL;

CREATE OR REPLACE FUNCTION partner_validate_scoped_role_appointment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  placement partner_roster_placements%ROWTYPE;
BEGIN
  SELECT * INTO placement
  FROM partner_roster_placements
  WHERE id = NEW.roster_placement_id;

  IF NOT FOUND
    OR placement.user_id <> NEW.user_id
    OR placement.age_group_id <> NEW.age_group_id
    OR placement.group_id <> NEW.group_id
    OR placement.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Scoped role appointment must match an active roster placement';
  END IF;

  IF NEW.role = 'unit_leader' AND placement.unit_id IS DISTINCT FROM NEW.unit_id THEN
    RAISE EXCEPTION 'Unit-leader appointment must match the active unit placement';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_scoped_role_appointment
  ON partner_scoped_role_appointments;
CREATE TRIGGER trg_partner_validate_scoped_role_appointment
BEFORE INSERT OR UPDATE OF user_id, roster_placement_id, age_group_id, group_id, unit_id
ON partner_scoped_role_appointments
FOR EACH ROW EXECUTE FUNCTION partner_validate_scoped_role_appointment();

CREATE OR REPLACE FUNCTION partner_end_scoped_roles_with_placement()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL THEN
    UPDATE partner_scoped_role_appointments
    SET ended_at = NEW.ended_at,
        ended_by_user_id = NEW.ended_by_user_id,
        ending_reason = COALESCE(NEW.ending_reason, 'Roster placement ended')
    WHERE roster_placement_id = NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_end_scoped_roles_with_placement
  ON partner_roster_placements;
CREATE TRIGGER trg_partner_end_scoped_roles_with_placement
AFTER UPDATE OF ended_at
ON partner_roster_placements
FOR EACH ROW EXECUTE FUNCTION partner_end_scoped_roles_with_placement();

CREATE TABLE IF NOT EXISTS partner_global_role_appointments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES partner_profiles(id),
  role TEXT NOT NULL CHECK (role IN ('app_admin', 'overseer', 'assistant_overseer')),
  supervising_overseer_appointment_id TEXT
    REFERENCES partner_global_role_appointments(id),
  started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMPTZ,
  appointed_by_user_id TEXT REFERENCES partner_profiles(id),
  ended_by_user_id TEXT REFERENCES partner_profiles(id),
  appointment_reason TEXT,
  ending_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (role = 'assistant_overseer' AND supervising_overseer_appointment_id IS NOT NULL)
    OR (role IN ('app_admin', 'overseer') AND supervising_overseer_appointment_id IS NULL)
  ),
  CHECK (supervising_overseer_appointment_id IS NULL OR supervising_overseer_appointment_id <> id),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK (appointment_reason IS NULL OR char_length(appointment_reason) BETWEEN 1 AND 500),
  CHECK (ending_reason IS NULL OR char_length(ending_reason) BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_partner_active_global_role_per_user
  ON partner_global_role_appointments(user_id, role)
  WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_active_assistants_by_overseer
  ON partner_global_role_appointments(supervising_overseer_appointment_id)
  WHERE role = 'assistant_overseer' AND ended_at IS NULL;

CREATE OR REPLACE FUNCTION partner_validate_global_role_appointment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  supervisor partner_global_role_appointments%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.supervising_overseer_appointment_id IS DISTINCT FROM NEW.supervising_overseer_appointment_id THEN
    RAISE EXCEPTION 'End and recreate an assistant appointment to preserve supervision history';
  END IF;

  IF NEW.role = 'assistant_overseer' THEN
    SELECT * INTO supervisor
    FROM partner_global_role_appointments
    WHERE id = NEW.supervising_overseer_appointment_id;

    IF NOT FOUND OR supervisor.role <> 'overseer' OR supervisor.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'Assistant overseer requires an active overseer appointment';
    END IF;

    IF NEW.started_at < supervisor.started_at
      OR (supervisor.ended_at IS NOT NULL AND NEW.started_at >= supervisor.ended_at) THEN
      RAISE EXCEPTION 'Assistant appointment must begin during the supervisor appointment';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_validate_global_role_appointment
  ON partner_global_role_appointments;
CREATE TRIGGER trg_partner_validate_global_role_appointment
BEFORE INSERT OR UPDATE OF role, supervising_overseer_appointment_id, started_at
ON partner_global_role_appointments
FOR EACH ROW EXECUTE FUNCTION partner_validate_global_role_appointment();

CREATE OR REPLACE FUNCTION partner_preserve_global_appointment_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.user_id IS DISTINCT FROM NEW.user_id
    OR OLD.role IS DISTINCT FROM NEW.role
    OR OLD.supervising_overseer_appointment_id IS DISTINCT FROM NEW.supervising_overseer_appointment_id
    OR OLD.started_at IS DISTINCT FROM NEW.started_at
    OR OLD.appointed_by_user_id IS DISTINCT FROM NEW.appointed_by_user_id THEN
    RAISE EXCEPTION 'Global appointment identity is immutable; end it and create a new appointment';
  END IF;
  IF OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at THEN
    RAISE EXCEPTION 'Ended global appointments are immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_preserve_global_appointment_identity
  ON partner_global_role_appointments;
CREATE TRIGGER trg_partner_preserve_global_appointment_identity
BEFORE UPDATE ON partner_global_role_appointments
FOR EACH ROW EXECUTE FUNCTION partner_preserve_global_appointment_identity();

CREATE OR REPLACE FUNCTION partner_global_appointment_has_authority(
  appointment_id TEXT,
  actor_user_id TEXT,
  allowed_roles TEXT[]
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM partner_global_role_appointments appointment
    WHERE appointment.id = appointment_id
      AND appointment.user_id = actor_user_id
      AND appointment.role = ANY(allowed_roles)
      AND appointment.started_at <= CURRENT_TIMESTAMP
      AND appointment.ended_at IS NULL
      AND (
        appointment.role <> 'assistant_overseer'
        OR EXISTS (
          SELECT 1
          FROM partner_global_role_appointments supervisor
          WHERE supervisor.id = appointment.supervising_overseer_appointment_id
            AND supervisor.role = 'overseer'
            AND supervisor.started_at <= appointment.started_at
            AND supervisor.ended_at IS NULL
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION partner_block_overseer_end_with_active_assistants()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.role = 'overseer' AND OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM partner_global_role_appointments assistant
      WHERE assistant.supervising_overseer_appointment_id = OLD.id
        AND assistant.role = 'assistant_overseer'
        AND assistant.ended_at IS NULL
    ) THEN
    RAISE EXCEPTION 'Reassign or end active assistant overseers before ending the overseer appointment';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_block_overseer_end
  ON partner_global_role_appointments;
CREATE TRIGGER trg_partner_block_overseer_end
BEFORE UPDATE OF ended_at
ON partner_global_role_appointments
FOR EACH ROW EXECUTE FUNCTION partner_block_overseer_end_with_active_assistants();

ALTER TABLE partner_profiles
  ADD COLUMN IF NOT EXISTS auth_generation BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS auth_locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auth_lock_reason TEXT;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1001, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
