import { notFound } from "next/navigation";

/**
 * Design preview and direction-gallery routes are never served from the
 * production deployment.
 *
 * This checks VERCEL_ENV rather than NODE_ENV on purpose: the local design
 * fidelity gates run against a real production build (`next build && next
 * start`), where NODE_ENV is "production" but VERCEL_ENV is unset. The same
 * precedent guards the serverless database URL in
 * `src/lib/db/connection.ts`.
 */
export function assertPreviewRouteAvailable(): void {
  if (process.env.VERCEL_ENV === "production") notFound();
}
