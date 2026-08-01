/**
 * Temporary public release mode for LV Zion.
 *
 * This mode never relaxes API authorization. It sends the browser to separate,
 * sample-data-only module demos until the owner turns it off in Vercel.
 */
export function isPublicDemoMode(): boolean {
  return process.env.LV_ZION_PUBLIC_DEMO !== "false";
}
