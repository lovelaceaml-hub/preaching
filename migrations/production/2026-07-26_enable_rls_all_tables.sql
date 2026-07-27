-- Applied to the live `lv-preaching` Supabase project on 2026-07-26.
--
-- WHY THIS EXISTS, SEPARATE FROM migrations/partner/
--
-- The partner migration runner reports production at **version 2**, while this
-- repo contains migrations 000-011. Migrations 003-011 have never been applied
-- to production — and two of them (006 "server-only access" and 011 "final
-- security") are the ones that enable RLS and revoke browser-role grants.
--
-- The result was that Row Level Security was OFF on all 18 public tables, and a
-- request carrying only the project's publishable key could read `signups`
-- (18 rows), `partner_profiles` and `partner_sessions` over PostgREST. Verified
-- by request, not assumed.
--
-- Migrations 006/011 also only cover the partner_* tables. The legacy Prime Time
-- tables — signups, locations, clusters — are not in their list, so applying them
-- alone would still have left `signups` exposed. This file covers all 18.
--
-- WHY ENABLING RLS WITH NO POLICIES IS THE RIGHT FIX HERE
--
-- This app does not use supabase-js or PostgREST at all. It connects straight to
-- Postgres with the `postgres` package (src/lib/db/postgres.ts, DATABASE_URL) as
-- the table owner. A table owner bypasses RLS unless FORCE ROW LEVEL SECURITY is
-- set, so RLS with zero policies denies anon/authenticated over the REST API
-- while leaving the application completely untouched. Confirmed after applying:
-- /api/directory and /api/signups both still return live data.
--
-- DELIBERATELY NOT setting FORCE ROW LEVEL SECURITY. That would apply RLS to the
-- owner too and take the app down.
--
-- WHEN THE PARTNER REBUILD LAUNCHES: if any part of it is ever changed to reach
-- Supabase through PostgREST, it will get zero rows until explicit policies are
-- written. That is the intended failure direction — deny by default.

do $$
declare t text;
begin
  foreach t in array array[
    'clusters','locations','signups',
    'partner_age_groups','partner_assignment_members','partner_assignments',
    'partner_audit_events','partner_availability','partner_groups',
    'partner_identities','partner_invitations','partner_leader_appointments',
    'partner_memberships','partner_planning_weeks','partner_profiles',
    'partner_schema_migrations','partner_sessions','partner_units'
  ]
  loop
    if exists (
      select 1 from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = t and c.relkind = 'r'
    ) then
      execute format('alter table public.%I enable row level security', t);
    end if;
  end loop;
end $$;
