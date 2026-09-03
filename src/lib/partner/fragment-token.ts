/** Decode a mail-link fragment only after the raw value has been captured. */
export function decodePartnerFragmentToken(rawHash: string): string | null {
  const raw = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  if (!raw) return null;
  try {
    const token = decodeURIComponent(raw);
    return /^[A-Za-z0-9_-]{32,160}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}
