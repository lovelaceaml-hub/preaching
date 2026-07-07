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
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = (require("./sqlite") as typeof import("./sqlite")).sqliteDb;
  }
  return cached;
}

export * from "./types";
