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
 * The New Song planner (Section 8 of the launch-completion plan).
 *
 * This one fails CLOSED, unlike `isWorshipDisabled` above, and the difference is
 * deliberate. Worship is live and its kill switch exists to take it down; the
 * song planner is new, and its data does not arrive in Postgres until the
 * Section 9 repoint. A planner opened against an empty catalog is not a smaller
 * feature, it is a broken screen with the church's name on it — so it stays off
 * until somebody sets this, and the service layer independently refuses when
 * migration 030 is missing or the catalog is empty.
 *
 * Server-only: not a NEXT_PUBLIC variable.
 */
export function isSongPlannerEnabled(): boolean {
  return process.env.WORSHIP_SONG_PLANNER_ENABLED === "true";
}

/**
 * Administrator authoring in the Worship app itself (Section 8B).
 *
 * Fails CLOSED like `isSongPlannerEnabled` above: Firebase remains the
 * schedule authority until this is explicitly turned on, so a missing,
 * empty, or misspelled variable keeps every authoring control disabled
 * rather than silently opening a second, unreconciled write path.
 *
 * Server-only: not a NEXT_PUBLIC variable.
 */
export function isWorshipAuthoringEnabled(): boolean {
  return process.env.LV_ZION_WORSHIP_AUTHORING_ENABLED === "true";
}
