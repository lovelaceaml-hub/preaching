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
