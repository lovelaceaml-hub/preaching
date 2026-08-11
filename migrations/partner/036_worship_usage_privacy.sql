-- Exact daily Worship user counts without retaining member-level usage history.
-- The token is a server-keyed, day-scoped HMAC. It cannot be joined across days
-- and is deleted after the day closes; only aggregate totals remain for a year.
BEGIN;

CREATE TABLE IF NOT EXISTS worship_usage_daily_visitors (
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  visitor_token BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (usage_date, visitor_token)
);

-- Keep aggregate reporting and pruning on the same church-local date boundary.
CREATE OR REPLACE FUNCTION worship_prune_usage_daily_retention()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  pruned INTEGER;
BEGIN
  DELETE FROM worship_usage_daily
   WHERE usage_date <
     (CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE - INTERVAL '1 year';
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;

CREATE OR REPLACE FUNCTION worship_prune_usage_daily_visitors()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  pruned INTEGER;
BEGIN
  DELETE FROM worship_usage_daily_visitors
   WHERE usage_date < (CURRENT_TIMESTAMP AT TIME ZONE 'America/Los_Angeles')::DATE;
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;

CREATE OR REPLACE FUNCTION worship_prune_usage_daily_visitors_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM worship_prune_usage_daily_visitors();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_prune_usage_daily_visitors
  ON worship_usage_daily_visitors;
CREATE TRIGGER trg_worship_prune_usage_daily_visitors
AFTER INSERT ON worship_usage_daily_visitors
FOR EACH STATEMENT EXECUTE FUNCTION worship_prune_usage_daily_visitors_trigger();

REVOKE ALL ON FUNCTION worship_prune_usage_daily_visitors() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_prune_usage_daily_visitors_trigger() FROM PUBLIC;
REVOKE ALL ON FUNCTION worship_prune_usage_daily_retention() FROM PUBLIC;
ALTER TABLE worship_usage_daily_visitors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE worship_usage_daily_visitors FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE worship_usage_daily_visitors FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE worship_usage_daily_visitors FROM authenticated;
  END IF;
END;
$$;

COMMIT;
