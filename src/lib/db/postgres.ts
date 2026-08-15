import seedData from "@/data/locations-seed.json";
import { createServerlessPostgresClient } from "./connection";
import type {
  ClusterRow,
  LocationRow,
  MySignupRow,
  NewSignup,
  PreachingDb,
  SignupRow,
} from "./types";

// Production driver: Supabase Postgres via the connection pooler.
// Use the "Transaction pooler" URI from Supabase (port 6543) — prepare must
// stay disabled for that mode.
let sql: ReturnType<typeof createServerlessPostgresClient> | null = null;
let ready: Promise<void> | null = null;

// Arbitrary constant key for the advisory lock that serializes initial seeding
// across concurrent serverless cold starts. Any fixed bigint works.
const SEED_LOCK_KEY = 728014520190;

function client() {
  if (!sql) {
    sql = createServerlessPostgresClient(process.env.DATABASE_URL!);
  }
  return sql;
}

async function ensureReady() {
  if (!ready) ready = init();
  try {
    await ready;
  } catch (error) {
    // Never memoize a failed startup check: keeping the rejected promise would
    // poison this warm instance for every later request until it was recycled.
    ready = null;
    throw error;
  }
}

async function init() {
  const s = client();
  const [migrationTable] = await s`
    SELECT to_regclass('public.partner_schema_migrations')::text AS name`;
  if (!migrationTable?.name) {
    throw new Error("Database migrations are required before starting the application.");
  }
  const [securityBoundary] = await s`
    SELECT version FROM partner_schema_migrations WHERE version = 1012`;
  if (!securityBoundary) {
    throw new Error("Partner migration 012 is required before starting the application.");
  }
  const securityTables = await s`
    SELECT class.relname, class.relrowsecurity
      FROM pg_class class
      JOIN pg_namespace namespace ON namespace.oid = class.relnamespace
     WHERE namespace.nspname = 'public'
       AND class.relname IN ('clusters', 'locations', 'signups', 'legacy_admin_sessions')`;
  if (
    securityTables.length !== 4 ||
    securityTables.some((table) => table.relrowsecurity !== true)
  ) {
    throw new Error("Legacy database tables must exist with row-level security before startup.");
  }

  // Seed inside a transaction guarded by an advisory lock so that two serverless
  // instances cold-starting at once cannot both see an empty table and
  // double-insert every location. The first instance to grab the lock seeds; any
  // other instance blocks until the transaction commits, then re-reads the count
  // as nonzero and skips seeding. The lock is released automatically on commit.
  await s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${SEED_LOCK_KEY})`;
    const [{ n }] = await tx`SELECT COUNT(*)::int AS n FROM clusters`;
    if (n !== 0) return;
    let i = 0;
    for (const c of seedData.clusters) {
      const [row] = await tx`
        INSERT INTO clusters (region, name, cross_streets, notes, sort)
        VALUES (${c.region}, ${c.name}, ${c.crossStreets ?? ""}, ${("notes" in c && c.notes) || ""}, ${i++})
        RETURNING id`;
      for (const loc of c.locations) {
        const traffic = "traffic" in loc && typeof loc.traffic === "number" ? loc.traffic : 2;
        await tx`
          INSERT INTO locations (cluster_id, name, chain, type, address, traffic)
          VALUES (${row.id}, ${loc.name}, ${loc.chain}, ${loc.type}, ${loc.address}, ${traffic})`;
      }
    }
  });
}

function mapLocation(r: Record<string, unknown>): LocationRow {
  return {
    id: r.id as number,
    clusterId: r.cluster_id as number,
    name: r.name as string,
    chain: r.chain as string,
    type: r.type as string,
    address: r.address as string,
    active: Boolean(r.active),
    traffic: (r.traffic as number) ?? 2,
  };
}

function mapSignup(r: Record<string, unknown>): SignupRow {
  return {
    id: r.id as number,
    date: r.date as string,
    slot: r.slot as string,
    locationId: (r.location_id as number | null) ?? null,
    name: r.member_name as string,
    group: r.grp as string,
  };
}

export const postgresDb: PreachingDb = {
  async getDirectory() {
    await ensureReady();
    const s = client();
    const clusters = await s`SELECT * FROM clusters ORDER BY sort, id`;
    const locations = await s`SELECT * FROM locations ORDER BY id`;
    const byCluster = new Map<number, LocationRow[]>();
    for (const raw of locations) {
      const loc = mapLocation(raw);
      const list = byCluster.get(loc.clusterId) ?? [];
      list.push(loc);
      byCluster.set(loc.clusterId, list);
    }
    const rows: ClusterRow[] = clusters.map((c) => ({
      id: c.id as number,
      region: c.region as string,
      name: c.name as string,
      crossStreets: c.cross_streets as string,
      notes: c.notes as string,
      locations: byCluster.get(c.id as number) ?? [],
    }));
    return { clusters: rows };
  },

  async getSignupsByDate(date) {
    await ensureReady();
    const rows = await client()`SELECT * FROM signups WHERE date = ${date} ORDER BY slot, id`;
    return rows.map(mapSignup);
  },

  async getSignupsByToken(token, fromDate) {
    await ensureReady();
    const rows = await client()`
      SELECT s.*, l.name AS location_name, l.address, c.region, c.name AS cluster_name
      FROM signups s
      LEFT JOIN locations l ON l.id = s.location_id
      LEFT JOIN clusters c ON c.id = l.cluster_id
      WHERE s.owner_token = ${token} AND s.date >= ${fromDate}
      ORDER BY s.date, s.slot`;
    return rows.map((r) => ({
      ...mapSignup(r),
      locationName: (r.location_name as string | null) ?? null,
      address: (r.address as string | null) ?? null,
      region: (r.region as string | null) ?? null,
      clusterName: (r.cluster_name as string | null) ?? null,
    })) as MySignupRow[];
  },

  async createSignups(input: NewSignup) {
    await ensureReady();
    const s = client();
    let created = 0;
    await s.begin(async (tx) => {
      for (const slot of input.slots) {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`${input.date}:${slot}:${input.ownerToken}`}))`;
        const [existing] = await tx`
          SELECT id FROM signups
          WHERE date = ${input.date} AND slot = ${slot} AND owner_token = ${input.ownerToken}
          ORDER BY id LIMIT 1`;
        if (existing) {
          await tx`
            UPDATE signups
               SET location_id = ${input.locationId ?? null},
                   member_name = ${input.name},
                   grp = ${input.group}
             WHERE id = ${existing.id}`;
        } else {
          await tx`
            INSERT INTO signups (date, slot, location_id, member_name, grp, owner_token)
            VALUES (${input.date}, ${slot}, ${input.locationId ?? null}, ${input.name}, ${input.group}, ${input.ownerToken})`;
        }
        created += 1;
      }
    });
    return { created, duplicates: input.slots.length - created };
  },

  async deleteSignup(id, opts) {
    await ensureReady();
    const s = client();
    const res = opts.admin
      ? await s`DELETE FROM signups WHERE id = ${id}`
      : await s`DELETE FROM signups WHERE id = ${id} AND owner_token = ${opts.ownerToken ?? ""}`;
    return res.count > 0;
  },

  async createAdminSession(input) {
    await ensureReady();
    await client()`
      INSERT INTO legacy_admin_sessions(id, token_hash, expires_at)
      VALUES (${input.id}, ${input.tokenHash}, ${input.expiresAt})`;
  },

  async getAdminSession(tokenHash, current) {
    await ensureReady();
    const [row] = await client()`
      SELECT id FROM legacy_admin_sessions
      WHERE token_hash = ${tokenHash}
        AND revoked_at IS NULL
        AND expires_at > ${current}`;
    return row ? { id: String(row.id) } : null;
  },

  async revokeAdminSession(tokenHash, current) {
    await ensureReady();
    await client()`
      UPDATE legacy_admin_sessions SET revoked_at = ${current}
      WHERE token_hash = ${tokenHash} AND revoked_at IS NULL`;
  },

  async addCluster(input) {
    await ensureReady();
    const s = client();
    const [{ m }] = await s`SELECT COALESCE(MAX(sort), 0)::int AS m FROM clusters`;
    const [row] = await s`
      INSERT INTO clusters (region, name, cross_streets, notes, sort)
      VALUES (${input.region}, ${input.name}, ${input.crossStreets ?? ""}, ${input.notes ?? ""}, ${m + 1})
      RETURNING id`;
    return row.id as number;
  },

  async addLocation(input) {
    await ensureReady();
    const [row] = await client()`
      INSERT INTO locations (cluster_id, name, chain, type, address, traffic)
      VALUES (${input.clusterId}, ${input.name}, ${input.chain}, ${input.type}, ${input.address}, ${input.traffic ?? 2})
      RETURNING id`;
    return row.id as number;
  },

  async addLocationWithCluster(input) {
    await ensureReady();
    return client().begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${SEED_LOCK_KEY})`;
      const [{ m }] = await tx`SELECT COALESCE(MAX(sort), 0)::int AS m FROM clusters`;
      const [cluster] = await tx`
        INSERT INTO clusters (region, name, cross_streets, notes, sort)
        VALUES (${input.region}, ${input.clusterName}, ${input.crossStreets ?? ""}, '', ${m + 1})
        RETURNING id`;
      const [location] = await tx`
        INSERT INTO locations (cluster_id, name, chain, type, address, traffic)
        VALUES (${cluster.id}, ${input.name}, ${input.chain}, ${input.type}, ${input.address}, ${input.traffic ?? 2})
        RETURNING id`;
      return { id: Number(location.id), clusterId: Number(cluster.id) };
    });
  },

  async setLocationActive(id, active) {
    await ensureReady();
    const res = await client()`UPDATE locations SET active = ${active} WHERE id = ${id}`;
    return res.count > 0;
  },

  async setLocationTraffic(id, traffic) {
    await ensureReady();
    const res = await client()`UPDATE locations SET traffic = ${traffic} WHERE id = ${id}`;
    return res.count > 0;
  },

  async assignSignup(id, locationId) {
    await ensureReady();
    const res = await client()`UPDATE signups SET location_id = ${locationId ?? null} WHERE id = ${id}`;
    return res.count > 0;
  },
};
