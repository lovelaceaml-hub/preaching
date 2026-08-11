-- LV Zion Worship Duty: preserve the promised twelve months of member history.
--
-- Migration 023 intentionally removed identifiable schedule history after six
-- months. The revised Worship contract now shows members twelve months of
-- published history, so the public maintenance entry point must not accept a
-- cutoff that would remove any part of that window. The original implementation
-- remains an internal helper because it also performs the existing anonymous
-- aggregation and six-month audit redaction safely.

BEGIN;

ALTER FUNCTION public.worship_purge_expired_history(DATE)
  RENAME TO worship_purge_expired_history_internal;

CREATE OR REPLACE FUNCTION public.worship_purge_expired_history(
  retention_cutoff DATE DEFAULT (CURRENT_DATE - INTERVAL '1 year')::DATE
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF retention_cutoff > (CURRENT_DATE - INTERVAL '1 year')::DATE THEN
    RAISE EXCEPTION 'Worship retention cutoff cannot be newer than one year';
  END IF;

  RETURN public.worship_purge_expired_history_internal(retention_cutoff);
END;
$$;

REVOKE ALL ON FUNCTION public.worship_purge_expired_history_internal(DATE)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_purge_expired_history(DATE)
  FROM PUBLIC;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1038, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
