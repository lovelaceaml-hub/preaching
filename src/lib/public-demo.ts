/**
 * Temporary public release mode for LV Zion.
 *
 * This mode never relaxes API authorization. Worship Duty and Study Rooms
 * render schedule-only Firebase projections on the server, while Preaching
 * stays on its isolated sample-data-only demo until the owner turns it off.
 */
export function isPublicDemoMode(): boolean {
  return process.env.LV_ZION_PUBLIC_DEMO !== "false";
}
