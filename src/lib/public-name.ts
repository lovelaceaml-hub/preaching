/**
 * How LV Zion shortens a member's name on a page anyone can open.
 *
 * There is exactly one definition of this on purpose. Study Rooms has shortened
 * lobby-display names this way since August 1; Section 10 needs the same rule on
 * the public Worship schedule, and a second copy is how the two surfaces start
 * disagreeing about what "public" means — the same mistake `PARTNER_PUBLIC_PATHS`
 * was created to stop after an emailed link redirected the person it was mailed
 * to.
 *
 * The rules come from how the congregation actually writes names:
 * - Honorifics are dropped, spelled out ("Brother Anthony Lovelace") or
 *   abbreviated ("B. Anthony L."). B/S/E/M/D/P are Brother, Sister, Elder,
 *   Missionary, Deacon or Deaconess, and Pastor.
 * - A bare single letter at the front is NOT an honorific — it is part of the
 *   name as the Sheet writes it ("D Chloe Daniels" → "D Chloe D."), so it stays.
 * - Everything else becomes first name plus last initial.
 *
 * The fallback is the caller's, because an empty name means different things in
 * different places: a room with no name is "Reserved", a duty with no name is
 * "Assigned".
 */
export function publicPersonName(value: unknown, fallback: string): string {
  const parts = String(value ?? "")
    .normalize("NFKC")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((part) => !/^(brother|sister|elder|missionary|deacon|deaconess|pastor)$/i.test(part));
  if (parts.length > 2 && /^[A-Za-z]$/.test(parts[0])) {
    return `${parts[0]} ${parts.slice(1, -1).join(" ")} ${parts.at(-1)?.charAt(0).toUpperCase()}.`;
  }
  if (parts.length > 1 && /^[BSEMDP]\.$/i.test(parts[0])) parts.shift();
  if (parts.length === 0) return fallback;
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts.at(-1)?.charAt(0).toUpperCase()}.`;
}
