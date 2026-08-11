-- Optimistic concurrency for the unified Songs workspace.
BEGIN;

ALTER TABLE worship_song_setlists
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1
  CHECK (version > 0);

-- Preserve any drafts created in the former Song plans destination. Once
-- bridged, the unified setlist is the one visible/editable Songs record.
INSERT INTO worship_song_catalog
  (song_key, song_number, category, title, duration_sec, is_appendix, active)
SELECT DISTINCT item.song_key,
       'L' || substring(md5(item.song_key) FROM 1 FOR 12),
       'Legacy plan', item.song_title, 0, TRUE, TRUE
  FROM worship_song_plan_items item
 WHERE NOT EXISTS (
   SELECT 1 FROM worship_song_catalog catalog
    WHERE catalog.song_key = item.song_key
 )
ON CONFLICT DO NOTHING;

WITH bridge AS (
  SELECT plan.id AS legacy_plan_id,
         to_char(service.service_date, 'YYYY-MM-DD') || '_legacy-' ||
           substring(md5(plan.id) FROM 1 FOR 10) AS setlist_id,
         CASE WHEN EXISTS (
           SELECT 1 FROM worship_song_setlists existing
            WHERE existing.service_id = service.id
         ) THEN NULL ELSE service.id END AS service_id,
         service.service_date,
         CASE
           WHEN service.local_start_time < TIME '09:00' THEN 'Early Morning'
           WHEN service.local_start_time < TIME '12:00' THEN 'Morning'
           WHEN service.local_start_time < TIME '17:00' THEN 'Afternoon'
           ELSE 'Evening'
         END AS service_label,
         left(service.name, 120) AS worship_type,
         roster.display_name AS presider_name,
         roster.user_id AS presider_user_id,
         creator.display_name AS updated_by,
         plan.created_at,
         plan.updated_at,
         plan.version
    FROM worship_song_plans plan
    JOIN worship_services service ON service.id = plan.service_id
    LEFT JOIN worship_assignments assignment ON assignment.id = plan.presider_assignment_id
    LEFT JOIN worship_roster_entries roster ON roster.id = assignment.roster_entry_id
    JOIN partner_profiles creator ON creator.id = plan.created_by_user_id
)
INSERT INTO worship_song_setlists
  (id, service_date, service_label, worship_type, presider_name,
   presider_user_id, notes, status, source, service_id, updated_by,
   created_at, updated_at, version)
SELECT setlist_id, service_date, service_label, worship_type, presider_name,
       presider_user_id, '', 'planned', 'schedule', service_id, updated_by,
       created_at, updated_at, GREATEST(version, 1)
  FROM bridge
ON CONFLICT DO NOTHING;

WITH bridge AS (
  SELECT plan.id AS legacy_plan_id,
         to_char(service.service_date, 'YYYY-MM-DD') || '_legacy-' ||
           substring(md5(plan.id) FROM 1 FOR 10) AS setlist_id
    FROM worship_song_plans plan
    JOIN worship_services service ON service.id = plan.service_id
    JOIN worship_song_setlists setlist
      ON setlist.id = to_char(service.service_date, 'YYYY-MM-DD') || '_legacy-' ||
        substring(md5(plan.id) FROM 1 FOR 10)
)
INSERT INTO worship_song_setlist_items(setlist_id, position, song_key)
SELECT bridge.setlist_id, item.position, item.song_key
  FROM bridge
  JOIN worship_song_plan_items item ON item.song_plan_id = bridge.legacy_plan_id
ON CONFLICT DO NOTHING;

INSERT INTO partner_schema_migrations(version, applied_at)
VALUES (1037, CURRENT_TIMESTAMP::TEXT)
ON CONFLICT (version) DO NOTHING;

COMMIT;
