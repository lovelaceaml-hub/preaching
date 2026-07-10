import type { PreachingDb } from "./types";

// Local development uses SQLite (zero setup). Production (Vercel + Supabase)
// sets DATABASE_URL, which switches to the Postgres driver. Dynamic requires
// keep the unused driver's native dependency out of the bundle path.
let cached: PreachingDb | null = null;

export function getDb(): PreachingDb {
  if (cached) return cached;
  if (process.env.DATABASE_URL) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = (require("./postgres") as typeof import("./postgres")).postgresDb;
  } else {
    // On a serverless host (Vercel) SQLite writes to an ephemeral disk that is
    // wiped between invocations, so every sign-up would be silently lost. Refuse
    // to start instead of pretending to work. Local dev keeps using SQLite.
    if (process.env.VERCEL) {
      throw new Error(
        "DATABASE_URL is not set — refusing to start with SQLite on a serverless host, data would not persist.",
      );
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = (require("./sqlite") as typeof import("./sqlite")).sqliteDb;
  }
  return cached;
}

export * from "./types";
