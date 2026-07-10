import postgres from "postgres";
import seedData from "@/data/locations-seed.json";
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
let sql: ReturnType<typeof postgres> | null = null;
let ready: Promise<void> | null = null;

// Arbitrary constant key for the advisory lock that serializes initial seeding
// across concurrent serverless cold starts. Any fixed bigint works.
const SEED_LOCK_KEY = 728014520190;

function client() {
  if (!sql) {
    sql = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
  }
  return sql;
}

async function ensureReady() {
  if (!ready) ready = init();
  await ready;
}

async function init() {
  const s = client();
  await s`
    CREATE TABLE IF NOT EXISTS clusters (
      id SERIAL PRIMARY KEY,
      region TEXT NOT NULL,
      name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    )`;
  await s`
    CREATE TABLE IF NOT EXISTS locations (
      id SERIAL PRIMARY KEY,
      cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL,
      chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery',
      address TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      traffic INTEGER NOT NULL DEFAULT 2
    )`;
  await s`
    CREATE TABLE IF NOT EXISTS signups (
      id SERIAL PRIMARY KEY,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id),
      member_name TEXT NOT NULL,
      grp TEXT NOT NULL,
      owner_token TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  // Upgrades for databases created before traffic grades / the availability pool.
  await s`ALTER TABLE locations ADD COLUMN IF NOT EXISTS traffic INTEGER NOT NULL DEFAULT 2`;
  await s`ALTER TABLE signups ALTER COLUMN location_id DROP NOT NULL`;
  await s`ALTER TABLE signups DROP CONSTRAINT IF EXISTS signups_date_slot_location_id_member_name_key`;
  await s`CREATE UNIQUE INDEX IF NOT EXISTS uniq_signup_member ON signups(date, slot, member_name)`;
  await s`CREATE INDEX IF NOT EXISTS idx_signups_date ON signups(date)`;
  await s`CREATE INDEX IF NOT EXISTS idx_signups_token ON signups(owner_token)`;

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
    for (const slot of input.slots) {
      const res = await s`
        INSERT INTO signups (date, slot, location_id, member_name, grp, owner_token)
        VALUES (${input.date}, ${slot}, ${input.locationId ?? null}, ${input.name}, ${input.group}, ${input.ownerToken})
        ON CONFLICT (date, slot, member_name) DO NOTHING`;
      created += res.count;
    }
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
