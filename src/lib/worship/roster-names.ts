/**
 * A linked account owns the name people see in Worship. The roster value is
 * still retained as the source label so Sheet imports can resolve aliases
 * without guessing that two unlinked people are the same person.
 */
export function canonicalWorshipRosterDisplayName(
  rosterDisplayName: string,
  accountDisplayName?: string | null,
): string {
  return accountDisplayName && accountDisplayName.trim().length > 0
    ? accountDisplayName
    : rosterDisplayName;
}
