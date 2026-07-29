-- Preaching Companion migration 017
-- Pins the append-only trigger function to a safe schema search path.

BEGIN;

ALTER FUNCTION public.partner_reject_ministry_event_mutation()
  SET search_path = public, pg_temp;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1017, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
