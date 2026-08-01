/**
 * Fail-open kill switch for the Worship Duty module.
 *
 * Only the exact string "false" disables Worship, so a missing, empty, or
 * misspelled variable leaves the module serving normally. Setting
 * WORSHIP_ENABLED=false turns every /api/worship route and every member-facing
 * /worship page into a 404. It deliberately does not cover /api/internal/*,
 * which is CRON-authenticated background work rather than member traffic.
 *
 * Server-only: WORSHIP_ENABLED is not a NEXT_PUBLIC variable, so this must be
 * read from a Server Component or route handler.
 */
export function isWorshipDisabled(): boolean {
  return process.env.WORSHIP_ENABLED === "false";
}

/**
 * Temporary launch mode: anyone may open the published Worship schedule.
 *
 * It is intentionally opt-in and defaults to off. Removing this one
 * environment value returns the app to its normal signed-in-only behaviour;
 * the accompanying admin-PIN route refuses to operate unless this is on.
 */
export function isTemporaryPublicWorshipAccessEnabled(): boolean {
  return process.env.WORSHIP_TEMPORARY_PUBLIC_ACCESS === "true";
}
