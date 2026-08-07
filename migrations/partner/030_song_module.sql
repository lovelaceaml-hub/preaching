-- LV Zion migration 030 — the song module comes home
--
-- Section 7 of the launch-completion plan ports the New Song system out of
-- Firestore (project lv-zion-duties, collections `setlists`, `songStats`,
-- `app/presiders`, `app/nameMap`, `app/songSettings`) into Postgres. Firestore
-- stays canonical until Section 9's dual-write settles, so everything here is
-- shaped to be imported into repeatedly and diffed against the source, not
-- written once and forgotten.
--
-- Every choice below was made against the LIVE data as it stood on
-- 2026-08-07 — 110 setlists, 351 song-stat documents, 1,016 sung-history
-- entries — not against what the app's constants say the data ought to be.
-- Four of those choices look like missing constraints and are not:
--
--   1. THE SETLIST ID IS THE FIRESTORE DOCUMENT ID, VERBATIM. `song-lib.js`
--      builds it as `serviceIdFor(date, serviceLabel)` = `YYYY-MM-DD_<slug>`,
--      and that scheme defines every existing `setlists/{id}` document. It is
--      also the key the Signal ingest daemon will write against in Section 9,
--      so making it the primary key means dual-write needs no lookup table and
--      a parity diff is a straight key comparison. Do not re-key this table.
--
--   2. THERE IS NO UNIQUE (service_date, service_label). It is tempting — the
--      id looks derivable from those two columns — but three live setlists end
--      in `-2` and two of them are genuine second services on the same day with
--      the same label and different songs (2026-04-01_commemoration-2 and
--      2026-05-09_evening-2, the latter under a different presider). A
--      uniqueness rule here would refuse real worship history.
--
--   3. NOTHING REFERENCES worship_song_catalog BY FOREIGN KEY. Seven song keys
--      in live setlists and six in live stats have no catalog row at all —
--      appx-1, appx-5, appx-27, appx-32, appx-44, appx-52, appx-53. The Signal
--      parser and the in-app picker both mint `appx-<n>` from typed text
--      whether or not the appendix song is in the published catalog. Those are
--      real songs really sung; a foreign key would drop them on import.
--
--   4. A SETLIST MAY LIST THE SAME SONG TWICE. Two live setlists do. Position
--      is therefore part of the key and the song is not unique within a
--      setlist. The sung-history table dedupes instead, which is the same rule
--      `applySung` has always applied.
--
-- worship_type and service_label are free text for the same reason: the live
-- data holds eleven worship types where the app's constant lists six, and
-- includes 'Passover', '2nd Passover', 'Unleavened Bread', 'Resurrection Day'
-- and 'Special Service'. The feast calendar is not the schema's business.
--
-- These tables are deliberately SEPARATE from worship_song_plans /
-- worship_song_plan_items (migration 022). That model binds a plan to a
-- worship_services row and requires an active Presider assignment; the ported
-- data has neither — its presider is a typed name, and most of its services
-- have no LV Zion service row. Migration 023's retention worker also purges
-- plan items into an aggregate after six months, which would destroy exactly
-- the sung history this module exists to keep. worship_song_setlists carries a
-- nullable soft link to worship_services for Section 8's deep links instead.
--
-- WHAT IS DELIBERATELY NOT PORTED: `app/songSettings.editorPinHash`. Firestore
-- gated song editing behind one shared PIN because it had no accounts. LV Zion
-- has passkeys, roles and step-up, and Section 4's review already flagged the
-- surviving shared Worship PIN as an open bypass. Carrying a second shared
-- secret across would be a step backwards. Editing authority in this module is
-- the presider/coordinator role, resolved in the service layer.

BEGIN;

-- ---------------------------------------------------------------------------
-- The catalog. Reference data: song numbers, titles, categories, durations.
-- No personal data, so no retention rule reaches it. Seeded and re-synced by
-- scripts/import-songs-firebase.mjs from src/lib/worship/song-catalog.json,
-- which is the same 509-song list song-seed.js publishes to the Firestore app.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worship_song_catalog (
  song_key TEXT PRIMARY KEY
    CHECK (char_length(trim(song_key)) BETWEEN 1 AND 120),
  song_number TEXT NOT NULL
    CHECK (char_length(trim(song_number)) BETWEEN 1 AND 40),
  category TEXT NOT NULL
    CHECK (char_length(trim(category)) BETWEEN 1 AND 60),
  title TEXT NOT NULL
    CHECK (char_length(trim(title)) BETWEEN 1 AND 300),
  duration_sec INTEGER NOT NULL CHECK (duration_sec BETWEEN 0 AND 7200),
  -- Appendix songs sort after the numbered ones, exactly as the picker groups
  -- them (song-app.js splits on the `appx-` prefix).
  is_appendix BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_worship_song_catalog_number
  ON worship_song_catalog(song_number);
CREATE INDEX IF NOT EXISTS idx_worship_song_catalog_category
  ON worship_song_catalog(category, song_number);

-- ---------------------------------------------------------------------------
-- Setlists. One row per Firestore `setlists/{id}` document, same id.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worship_song_setlists (
  -- serviceIdFor(date, serviceLabel), possibly with a hand-added `-2` suffix
  -- for a repeated service. Format only; the value is never re-derived.
  id TEXT PRIMARY KEY
    CHECK (id ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}_[a-z0-9-]+$'),
  service_date DATE NOT NULL,
  service_label TEXT NOT NULL
    CHECK (char_length(trim(service_label)) BETWEEN 1 AND 120),
  worship_type TEXT NOT NULL
    CHECK (char_length(trim(worship_type)) BETWEEN 1 AND 120),

  -- The presider as a typed NAME, which is all Firestore ever held. Nullable
  -- so worship_redact_song_identity() can clear it without deleting the song
  -- facts; 18 live setlists have no presider recorded at all, so NULL here
  -- means "not recorded" and identity_redacted_at is what says "no longer
  -- retained". presider_user_id stays NULL until a real account is matched.
  presider_name TEXT CHECK (presider_name IS NULL OR char_length(presider_name) <= 160),
  presider_user_id TEXT REFERENCES partner_profiles(id) ON DELETE SET NULL,

  notes TEXT NOT NULL DEFAULT ''
    CHECK (char_length(notes) <= 500),
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'sung')),
  sung_at TIMESTAMPTZ,

  -- Sung outside the new-song portion of the service and excluded from the
  -- running total (countedSongIds in song-lib.js). Not foreign keys: see note 3.
  glory_song_key TEXT CHECK (glory_song_key IS NULL OR char_length(trim(glory_song_key)) BETWEEN 1 AND 120),
  thanks_song_key TEXT CHECK (thanks_song_key IS NULL OR char_length(trim(thanks_song_key)) BETWEEN 1 AND 120),

  -- 'signal' rows were read off the Worship Volunteers Signal group by
  -- ~/tools/song-ingest; signal_sender is the sender's display name, and is
  -- personal data on the same footing as presider_name.
  source TEXT CHECK (source IS NULL OR source IN ('manual', 'signal', 'schedule', 'firebase_import')),
  signal_sender TEXT CHECK (signal_sender IS NULL OR char_length(signal_sender) <= 160),
  ingested_at TIMESTAMPTZ,

  -- Soft link to an LV Zion service when one exists. Nullable and ON DELETE
  -- SET NULL: the ported history predates most worship_services rows and must
  -- survive without one.
  service_id TEXT REFERENCES worship_services(id) ON DELETE SET NULL,

  updated_by TEXT CHECK (updated_by IS NULL OR char_length(updated_by) <= 160),
  identity_redacted_at TIMESTAMPTZ,

  -- Import bookkeeping. legacy_source_sha256 is a hash of the canonical source
  -- document, so a re-run can tell "already imported and unchanged" from
  -- "changed in Firestore since" without reading every field back out.
  legacy_source_sha256 TEXT
    CHECK (legacy_source_sha256 IS NULL OR legacy_source_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at TIMESTAMPTZ,

  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- Holds across all 110 live rows: every sung setlist has a sungAt and no
  -- planned one does.
  CHECK (
    (status = 'sung' AND sung_at IS NOT NULL)
    OR (status = 'planned' AND sung_at IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_worship_song_setlist_date
  ON worship_song_setlists(service_date DESC, service_label);
CREATE INDEX IF NOT EXISTS idx_worship_song_setlist_status
  ON worship_song_setlists(status, service_date DESC);
CREATE INDEX IF NOT EXISTS idx_worship_song_setlist_presider
  ON worship_song_setlists(presider_user_id)
  WHERE presider_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_worship_song_setlist_service
  ON worship_song_setlists(service_id)
  WHERE service_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- The songs on a setlist, in order. Duplicates are legal (note 4), so the key
-- is the position.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worship_song_setlist_items (
  setlist_id TEXT NOT NULL
    REFERENCES worship_song_setlists(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 60),
  song_key TEXT NOT NULL
    CHECK (char_length(trim(song_key)) BETWEEN 1 AND 120),
  PRIMARY KEY (setlist_id, position)
);

CREATE INDEX IF NOT EXISTS idx_worship_song_setlist_item_song
  ON worship_song_setlist_items(song_key);

-- ---------------------------------------------------------------------------
-- Sung history — the append-only source of truth, one row per song per
-- service. The primary key IS the idempotency rule that song-lib.js applies in
-- JavaScript (`history.some(h => h.service === service)`): marking the same
-- service sung twice cannot double-count, whichever client does it. Backfilled
-- entries use the synthetic key `backfill-<date>-<songKey>`, so re-backfilling
-- one song on one date is idempotent for the same reason.
--
-- service_key is NOT a foreign key to worship_song_setlists: backfill keys have
-- no setlist, and a setlist can be deleted while its history stands.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worship_song_history (
  song_key TEXT NOT NULL
    CHECK (char_length(trim(song_key)) BETWEEN 1 AND 120),
  service_key TEXT NOT NULL
    CHECK (char_length(trim(service_key)) BETWEEN 1 AND 160),
  sung_date DATE NOT NULL,
  -- Who marked it. Personal data; see worship_redact_song_identity().
  marked_by TEXT CHECK (marked_by IS NULL OR char_length(marked_by) <= 160),
  marked_at TIMESTAMPTZ NOT NULL,
  backfilled BOOLEAN NOT NULL DEFAULT FALSE,
  identity_redacted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (song_key, service_key),
  -- True for all 1,016 live entries, and the invariant applyBackfill relies on.
  CHECK (backfilled = (service_key LIKE 'backfill-%'))
);

CREATE INDEX IF NOT EXISTS idx_worship_song_history_song
  ON worship_song_history(song_key, sung_date DESC);
CREATE INDEX IF NOT EXISTS idx_worship_song_history_service
  ON worship_song_history(service_key);
CREATE INDEX IF NOT EXISTS idx_worship_song_history_date
  ON worship_song_history(sung_date DESC);

-- ---------------------------------------------------------------------------
-- Stats. A cache of history, exactly as `recompute()` defines it:
-- timesSung = history.length, lastSung = max(history.date).
--
-- In Firestore these were written by the client and could drift; here the
-- trigger below owns them, so they cannot. Do not write this table directly.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worship_song_stats (
  song_key TEXT PRIMARY KEY
    CHECK (char_length(trim(song_key)) BETWEEN 1 AND 120),
  times_sung INTEGER NOT NULL DEFAULT 0 CHECK (times_sung >= 0),
  last_sung DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_worship_song_stats_recent
  ON worship_song_stats(last_sung DESC NULLS LAST);

CREATE OR REPLACE FUNCTION public.worship_refresh_song_stats(target_song_key TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  total INTEGER;
  latest DATE;
BEGIN
  SELECT COUNT(*)::INTEGER, MAX(sung_date)
    INTO total, latest
    FROM worship_song_history
   WHERE song_key = target_song_key;

  IF total = 0 THEN
    -- Matches applyUndo: a song whose history empties loses its stats row
    -- rather than keeping a zeroed one.
    DELETE FROM worship_song_stats WHERE song_key = target_song_key;
    RETURN;
  END IF;

  INSERT INTO worship_song_stats(song_key, times_sung, last_sung, updated_at)
  VALUES (target_song_key, total, latest, CURRENT_TIMESTAMP)
  ON CONFLICT (song_key) DO UPDATE
    SET times_sung = EXCLUDED.times_sung,
        last_sung = EXCLUDED.last_sung,
        updated_at = CURRENT_TIMESTAMP;
END;
$$;

CREATE OR REPLACE FUNCTION public.worship_song_history_stats_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM public.worship_refresh_song_stats(OLD.song_key);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM public.worship_refresh_song_stats(NEW.song_key);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_worship_song_history_stats ON worship_song_history;
CREATE TRIGGER trg_worship_song_history_stats
  AFTER INSERT OR UPDATE OR DELETE ON worship_song_history
  FOR EACH ROW
  EXECUTE FUNCTION public.worship_song_history_stats_trigger();

-- ---------------------------------------------------------------------------
-- Presiders (Firestore `app/presiders.names`) and the variant→canonical name
-- map (`app/nameMap.map`). Both are personal data; both stay behind RLS.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worship_song_presiders (
  name TEXT PRIMARY KEY
    CHECK (char_length(trim(name)) BETWEEN 1 AND 160),
  user_id TEXT REFERENCES partner_profiles(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_worship_song_presider_user
  ON worship_song_presiders(user_id)
  WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS worship_song_name_aliases (
  variant TEXT PRIMARY KEY
    CHECK (char_length(trim(variant)) BETWEEN 1 AND 160),
  canonical TEXT NOT NULL
    CHECK (char_length(trim(canonical)) BETWEEN 1 AND 160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (variant <> canonical)
);

-- ---------------------------------------------------------------------------
-- Module settings. A single row. Deliberately NOT a home for the Firestore
-- editor PIN (see the header). `firestore_canonical` records which system is
-- authoritative: TRUE until Section 9's dual-write and Section 11's cutover,
-- so a reader can tell whether a disagreement with Firestore is a bug or the
-- expected lag.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worship_song_module_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  firestore_canonical BOOLEAN NOT NULL DEFAULT TRUE,
  catalog_revision TEXT,
  catalog_synced_at TIMESTAMPTZ,
  last_import_at TIMESTAMPTZ,
  last_import_summary JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO worship_song_module_settings(id) VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Retention.
--
-- Migration 023 states LV Zion's rule: identifiable worship data does not
-- survive past six months, and worship_song_usage_history was built with "no
-- Presider, roster, assignment, or account ID" precisely so song facts could
-- outlive that window. This module imports names — presiders, the member who
-- marked a service sung, the Signal sender — alongside history reaching back
-- to January 2026, so the rule needs an expression here too.
--
-- The function below removes the NAMES and keeps the song facts: which song
-- was sung, on what date, for which service. That is the shape of the policy.
--
-- IT IS NOT WIRED INTO THE MAINTENANCE CRON, ON PURPOSE. Running it is
-- irreversible and, on the day this migration lands, it would immediately
-- clear the presider from every service before roughly February 2026. Whether
-- LV Zion keeps presider names on its own worship history indefinitely is
-- Anthony's decision, not a side effect of a schema migration. Call it, or
-- add it to runLvZionMaintenance, once that decision is made.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.worship_redact_song_identity(
  retention_cutoff DATE DEFAULT (CURRENT_DATE - INTERVAL '6 months')::DATE
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  setlists_redacted INTEGER := 0;
  history_redacted INTEGER := 0;
BEGIN
  IF retention_cutoff > (CURRENT_DATE - INTERVAL '6 months')::DATE THEN
    RAISE EXCEPTION 'Worship song retention cutoff cannot be newer than six months';
  END IF;

  UPDATE worship_song_setlists
     SET presider_name = NULL,
         updated_by = NULL,
         signal_sender = NULL,
         identity_redacted_at = CURRENT_TIMESTAMP
   WHERE service_date < retention_cutoff
     AND identity_redacted_at IS NULL
     AND (presider_name IS NOT NULL OR updated_by IS NOT NULL OR signal_sender IS NOT NULL);
  GET DIAGNOSTICS setlists_redacted = ROW_COUNT;

  UPDATE worship_song_history
     SET marked_by = NULL,
         identity_redacted_at = CURRENT_TIMESTAMP
   WHERE sung_date < retention_cutoff
     AND identity_redacted_at IS NULL
     AND marked_by IS NOT NULL;
  GET DIAGNOSTICS history_redacted = ROW_COUNT;

  RETURN setlists_redacted + history_redacted;
END;
$$;

-- ---------------------------------------------------------------------------
-- Security. Same posture as every other partner table: row-level security on,
-- nothing granted to the Supabase anon or authenticated roles. The app reaches
-- these through its own connection, never through PostgREST.
-- ---------------------------------------------------------------------------
ALTER TABLE worship_song_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_setlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_setlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_presiders ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_name_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE worship_song_module_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE worship_song_catalog FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_setlists FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_setlist_items FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_history FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_stats FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_presiders FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_name_aliases FROM PUBLIC;
REVOKE ALL ON TABLE worship_song_module_settings FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_refresh_song_stats(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_song_history_stats_trigger() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.worship_redact_song_identity(DATE) FROM PUBLIC;

DO $$
DECLARE
  guarded_role TEXT;
  guarded_table TEXT;
BEGIN
  FOREACH guarded_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = guarded_role) THEN
      FOREACH guarded_table IN ARRAY ARRAY[
        'worship_song_catalog',
        'worship_song_setlists',
        'worship_song_setlist_items',
        'worship_song_history',
        'worship_song_stats',
        'worship_song_presiders',
        'worship_song_name_aliases',
        'worship_song_module_settings'
      ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', guarded_table, guarded_role);
      END LOOP;
      EXECUTE format(
        'REVOKE ALL ON FUNCTION public.worship_refresh_song_stats(TEXT) FROM %I', guarded_role);
      EXECUTE format(
        'REVOKE ALL ON FUNCTION public.worship_song_history_stats_trigger() FROM %I', guarded_role);
      EXECUTE format(
        'REVOKE ALL ON FUNCTION public.worship_redact_song_identity(DATE) FROM %I', guarded_role);
    END IF;
  END LOOP;
END;
$$;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1030, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
