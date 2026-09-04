/**
 * Canonical Worship Duty department order, matching the source Google Sheet.
 *
 * No screen ever sends `sortOrder` when creating a department: the only
 * department-creation path is the Administrator UI, and it never sets that
 * field. Every department row in Postgres therefore carries `sort_order = 0`,
 * so `listDepartments`'s `ORDER BY sort_order, name, id` (src/lib/worship/db.ts)
 * collapses to alphabetical by name, which puts Worship last instead of
 * first. This file fixes the display order in the browser instead of
 * writing a data migration that stamps real `sort_order` values into
 * production rows: a browser-side order is reversible with a normal deploy,
 * while a migrated column change is not.
 *
 * The order below is taken from the Firebase Worship Duty app's `CATEGORIES`
 * array, the app this Sheet parity is measured against
 * (/Users/anthony/Projects/worship-duty-app/functions/sheet-lib.js, the
 * `CATEGORIES` constant near the top of the file). It was cross-checked
 * against this repository's scripts/build-worship-sheet-rows.mjs, whose
 * `DEPARTMENTS` comment says it was taken from the Sheet's own Raw Data tab:
 * that list's first six entries, Worship, Usher Sisters, Usher Brothers,
 * Lobby, Translation, Media, appear in the same relative order as the first
 * six entries here. There is no disagreement between the two sources; the
 * build script's list simply omits the last two departments, Parking Lot and
 * Offering, which do not appear in that script's scope at all.
 */
export const WORSHIP_DEPARTMENT_CANONICAL_ORDER = [
  "Worship",
  "Usher Sisters",
  "Usher Brothers",
  "Lobby",
  "Translation",
  "Media",
  "Parking Lot",
  "Offering",
] as const;

function normalizeDepartmentName(name: string): string {
  return name.trim().toLowerCase();
}

const CANONICAL_RANK = new Map<string, number>(
  WORSHIP_DEPARTMENT_CANONICAL_ORDER.map((name, index) => [normalizeDepartmentName(name), index]),
);

const UNKNOWN_DEPARTMENT_RANK = CANONICAL_RANK.size;

/**
 * Rank of a department name within the canonical order, matched
 * case-insensitively and ignoring surrounding whitespace because these names
 * are typed by an administrator on one side and by a spreadsheet on the
 * other. A name outside the canonical list ranks after every known
 * department rather than being dropped, so a newly created department (or a
 * duty under one) still appears on the schedule automatically.
 */
export function worshipDepartmentSortRank(name: string): number {
  return CANONICAL_RANK.get(normalizeDepartmentName(name)) ?? UNKNOWN_DEPARTMENT_RANK;
}

/**
 * Comparator for anything carrying a department `name` and its existing
 * `sortOrder`. Two departments landing on the same rank, which in practice
 * only happens for unknown names, fall back to their existing `sortOrder`
 * and then their name so the order stays stable instead of depending on
 * whatever order the input array happened to arrive in.
 */
export function compareWorshipDepartments<T extends { name: string; sortOrder: number }>(
  left: T,
  right: T,
): number {
  const rankDifference = worshipDepartmentSortRank(left.name) - worshipDepartmentSortRank(right.name);
  if (rankDifference !== 0) return rankDifference;
  const sortOrderDifference = left.sortOrder - right.sortOrder;
  if (sortOrderDifference !== 0) return sortOrderDifference;
  return left.name.localeCompare(right.name);
}

/** Sorts a copy of `departments` into the canonical Sheet order; never mutates the input. */
export function sortWorshipDepartments<T extends { name: string; sortOrder: number }>(
  departments: readonly T[],
): T[] {
  return [...departments].sort(compareWorshipDepartments);
}
