import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import seedData from "@/data/locations-seed.json";
import type {
  ClusterRow,
  LocationRow,
  MySignupRow,
  NewSignup,
  PreachingDb,
  SignupRow,
} from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = process.env.SQLITE_PATH ?? path.join(DATA_DIR, "preaching.db");

let db: Database.Database | null = null;

function connect(): Database.Database {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS clusters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      region TEXT NOT NULL,
      name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL,
      chain TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'grocery',
      address TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      traffic INTEGER NOT NULL DEFAULT 2
    );
    CREATE TABLE IF NOT EXISTS signups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id),
      member_name TEXT NOT NULL,
      grp TEXT NOT NULL,
      owner_token TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    DROP INDEX IF EXISTS uniq_signup_member;
    CREATE INDEX IF NOT EXISTS idx_signups_date ON signups(date);
    CREATE INDEX IF NOT EXISTS idx_signups_token ON signups(owner_token);
    CREATE TABLE IF NOT EXISTS legacy_admin_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_legacy_admin_session_expiry
      ON legacy_admin_sessions(expires_at);
  `);
  migrate(db);
  seedIfEmpty(db);
  return db;
}

// Upgrades databases created before traffic grades / the availability pool.
function migrate(d: Database.Database) {
  const locCols = (d.pragma("table_info(locations)") as { name: string }[]).map((c) => c.name);
  if (!locCols.includes("traffic")) {
    d.exec("ALTER TABLE locations ADD COLUMN traffic INTEGER NOT NULL DEFAULT 2");
  }
  const signupCols = d.pragma("table_info(signups)") as { name: string; notnull: number }[];
  const locationCol = signupCols.find((c) => c.name === "location_id");
  if (locationCol?.notnull) {
    d.exec(`
      BEGIN;
      CREATE TABLE signups_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        slot TEXT NOT NULL,
        location_id INTEGER REFERENCES locations(id),
        member_name TEXT NOT NULL,
        grp TEXT NOT NULL,
        owner_token TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO signups_new SELECT * FROM signups;
      DROP TABLE signups;
      ALTER TABLE signups_new RENAME TO signups;
      CREATE INDEX IF NOT EXISTS idx_signups_date ON signups(date);
      CREATE INDEX IF NOT EXISTS idx_signups_token ON signups(owner_token);
      COMMIT;
    `);
  }
}

function seedIfEmpty(d: Database.Database) {
  const count = d.prepare("SELECT COUNT(*) AS n FROM clusters").get() as { n: number };
  if (count.n > 0) return;
  const insertCluster = d.prepare(
    "INSERT INTO clusters (region, name, cross_streets, notes, sort) VALUES (?, ?, ?, ?, ?)"
  );
  const insertLocation = d.prepare(
    "INSERT INTO locations (cluster_id, name, chain, type, address, traffic) VALUES (?, ?, ?, ?, ?, ?)"
  );
  const tx = d.transaction(() => {
    seedData.clusters.forEach((c, i) => {
      const res = insertCluster.run(c.region, c.name, c.crossStreets ?? "", ("notes" in c && c.notes) || "", i);
      const clusterId = Number(res.lastInsertRowid);
      for (const loc of c.locations) {
        const traffic = "traffic" in loc && typeof loc.traffic === "number" ? loc.traffic : 2;
        insertLocation.run(clusterId, loc.name, loc.chain, loc.type, loc.address, traffic);
      }
    });
  });
  tx();
}

function mapLocation(r: Record<string, unknown>): LocationRow {
  return {
    id: r.id as number,
    clusterId: r.cluster_id as number,
    name: r.name as string,
    chain: r.chain as string,
    type: r.type as string,
    address: r.address as string,
    active: (r.active as number) === 1,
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

export const sqliteDb: PreachingDb = {
  async getDirectory() {
    const d = connect();
    const clusters = d
      .prepare("SELECT * FROM clusters ORDER BY sort, id")
      .all() as Record<string, unknown>[];
    const locations = d
      .prepare("SELECT * FROM locations ORDER BY id")
      .all() as Record<string, unknown>[];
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
    const d = connect();
    const rows = d
      .prepare("SELECT * FROM signups WHERE date = ? ORDER BY slot, id")
      .all(date) as Record<string, unknown>[];
    return rows.map(mapSignup);
  },

  async getSignupsByToken(token, fromDate) {
    const d = connect();
    const rows = d
      .prepare(
        `SELECT s.*, l.name AS location_name, l.address, c.region, c.name AS cluster_name
         FROM signups s
         LEFT JOIN locations l ON l.id = s.location_id
         LEFT JOIN clusters c ON c.id = l.cluster_id
         WHERE s.owner_token = ? AND s.date >= ?
         ORDER BY s.date, s.slot`
      )
      .all(token, fromDate) as Record<string, unknown>[];
    return rows.map((r) => ({
      ...mapSignup(r),
      locationName: (r.location_name as string | null) ?? null,
      address: (r.address as string | null) ?? null,
      region: (r.region as string | null) ?? null,
      clusterName: (r.cluster_name as string | null) ?? null,
    })) as MySignupRow[];
  },

  async createSignups(input: NewSignup) {
    const d = connect();
    const existing = d.prepare(
      "SELECT id FROM signups WHERE date = ? AND slot = ? AND owner_token = ? ORDER BY id LIMIT 1"
    );
    const update = d.prepare(
      "UPDATE signups SET location_id = ?, member_name = ?, grp = ? WHERE id = ?"
    );
    const insert = d.prepare(
      `INSERT INTO signups (date, slot, location_id, member_name, grp, owner_token)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    let created = 0;
    const tx = d.transaction(() => {
      for (const slot of input.slots) {
        const row = existing.get(input.date, slot, input.ownerToken) as { id: number } | undefined;
        if (row) {
          update.run(input.locationId ?? null, input.name, input.group, row.id);
        } else {
          insert.run(input.date, slot, input.locationId ?? null, input.name, input.group, input.ownerToken);
        }
        created += 1;
      }
    });
    tx();
    return { created, duplicates: input.slots.length - created };
  },

  async deleteSignup(id, opts) {
    const d = connect();
    const res = opts.admin
      ? d.prepare("DELETE FROM signups WHERE id = ?").run(id)
      : d.prepare("DELETE FROM signups WHERE id = ? AND owner_token = ?").run(id, opts.ownerToken ?? "");
    return res.changes > 0;
  },

  async createAdminSession(input) {
    connect()
      .prepare("INSERT INTO legacy_admin_sessions(id, token_hash, expires_at) VALUES (?, ?, ?)")
      .run(input.id, input.tokenHash, input.expiresAt);
  },

  async getAdminSession(tokenHash, current) {
    const row = connect()
      .prepare(
        `SELECT id FROM legacy_admin_sessions
         WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?`
      )
      .get(tokenHash, current) as { id: string } | undefined;
    return row ?? null;
  },

  async revokeAdminSession(tokenHash, current) {
    connect()
      .prepare("UPDATE legacy_admin_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL")
      .run(current, tokenHash);
  },

  async addCluster(input) {
    const d = connect();
    const max = d.prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM clusters").get() as { m: number };
    const res = d
      .prepare("INSERT INTO clusters (region, name, cross_streets, notes, sort) VALUES (?, ?, ?, ?, ?)")
      .run(input.region, input.name, input.crossStreets ?? "", input.notes ?? "", max.m + 1);
    return Number(res.lastInsertRowid);
  },

  async addLocation(input) {
    const d = connect();
    const res = d
      .prepare("INSERT INTO locations (cluster_id, name, chain, type, address, traffic) VALUES (?, ?, ?, ?, ?, ?)")
      .run(input.clusterId, input.name, input.chain, input.type, input.address, input.traffic ?? 2);
    return Number(res.lastInsertRowid);
  },

  async addLocationWithCluster(input) {
    const d = connect();
    return d.transaction(() => {
      const max = d.prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM clusters").get() as { m: number };
      const cluster = d
        .prepare("INSERT INTO clusters (region, name, cross_streets, notes, sort) VALUES (?, ?, ?, '', ?)")
        .run(input.region, input.clusterName, input.crossStreets ?? "", max.m + 1);
      const clusterId = Number(cluster.lastInsertRowid);
      const location = d
        .prepare("INSERT INTO locations (cluster_id, name, chain, type, address, traffic) VALUES (?, ?, ?, ?, ?, ?)")
        .run(clusterId, input.name, input.chain, input.type, input.address, input.traffic ?? 2);
      return { id: Number(location.lastInsertRowid), clusterId };
    })();
  },

  async setLocationActive(id, active) {
    const d = connect();
    const res = d.prepare("UPDATE locations SET active = ? WHERE id = ?").run(active ? 1 : 0, id);
    return res.changes > 0;
  },

  async setLocationTraffic(id, traffic) {
    const d = connect();
    const res = d.prepare("UPDATE locations SET traffic = ? WHERE id = ?").run(traffic, id);
    return res.changes > 0;
  },

  async assignSignup(id, locationId) {
    const d = connect();
    const res = d.prepare("UPDATE signups SET location_id = ? WHERE id = ?").run(locationId ?? null, id);
    return res.changes > 0;
  },
};
