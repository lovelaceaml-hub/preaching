/**
 * Rehearse the song import against a throwaway in-process Postgres.
 *
 * This is how the Section 7 verification diff gets produced without any
 * production credential: every partner migration is applied to a fresh PGlite
 * database, the real Firestore export is imported into it, and the same
 * summary the live importer prints is printed here — counts on both sides,
 * every source anomaly, and a row-level comparison of stored song order and
 * computed counters against the export.
 *
 * It writes nothing outside memory and never opens DATABASE_URL, so it is safe
 * to run at any time, including before migration 030 reaches production.
 *
 *   node scripts/rehearse-song-import.mjs
 *   node scripts/rehearse-song-import.mjs --input data/song-export/songs.json
 *
 * Produce the export first with scripts/export-songs-firebase.mjs.
 */

import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { runSongImport, summaryLines } from "./import-songs-firebase.mjs";

const DEFAULT_INPUT = "data/song-export/songs.json";
const CATALOG = "src/lib/worship/song-catalog.json";

/** The slice of the `postgres` tagged-template API the importer uses. */
function pgliteSql(client) {
  const run = async (strings, values) => {
    let index = 0;
    const query = strings.reduce(
      (accumulator, chunk, position) =>
        accumulator + chunk + (position < values.length ? `$${++index}` : ""),
      "",
    );
    return (await client.query(query, values)).rows;
  };
  const sql = (strings, ...values) => run(strings, values);
  sql.array = (value) => value;
  sql.json = (value) => JSON.stringify(value);
  sql.begin = async (work) => {
    await client.exec("BEGIN");
    try {
      const outcome = await work(sql);
      await client.exec("COMMIT");
      return outcome;
    } catch (error) {
      await client.exec("ROLLBACK");
      throw error;
    }
  };
  sql.end = async () => {};
  return sql;
}

async function freshDatabase() {
  const client = new PGlite();
  // The partner migrations build on the original preaching tables.
  await client.exec(`
    CREATE TABLE clusters (id INTEGER PRIMARY KEY, region TEXT NOT NULL, name TEXT NOT NULL,
      cross_streets TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE locations (id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL, chain TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'grocery',
      address TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE, traffic INTEGER NOT NULL DEFAULT 2);
    CREATE TABLE signups (id INTEGER PRIMARY KEY, date TEXT NOT NULL, slot TEXT NOT NULL,
      location_id INTEGER REFERENCES locations(id), member_name TEXT NOT NULL, grp TEXT NOT NULL,
      owner_token TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE UNIQUE INDEX uniq_signup_member ON signups(date, slot, member_name);
  `);
  const directory = path.join(process.cwd(), "migrations", "partner");
  const files = (await readdir(directory))
    .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
    .sort();
  for (const file of files) {
    await client.exec(await readFile(path.join(directory, file), "utf8"));
  }
  return { client, migrations: files.length };
}

async function main() {
  const argv = process.argv.slice(2);
  let input = DEFAULT_INPUT;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--input") input = argv[++index] ?? DEFAULT_INPUT;
    else if (argv[index] === "--help") {
      console.log("Usage: node scripts/rehearse-song-import.mjs [--input data/song-export/songs.json]");
      return;
    }
  }

  const raw = JSON.parse(await readFile(path.resolve(input), "utf8"));
  const catalog = JSON.parse(await readFile(path.resolve(CATALOG), "utf8"));
  const { client, migrations } = await freshDatabase();
  const sql = pgliteSql(client);
  console.log(`Rehearsing against a fresh database with ${migrations} partner migrations applied.\n`);

  console.log("── Dry run ──");
  const dryRun = await runSongImport(raw, catalog, null, { sql, apply: false });
  for (const line of summaryLines(dryRun, { apply: false, prune: false })) console.log(line);

  console.log("\n── Apply, then verify against the export ──");
  const applied = await runSongImport(raw, catalog, null, { sql, apply: true });
  for (const line of summaryLines(applied, { apply: true, prune: false })) console.log(line);

  console.log("\n── Second run, to prove it is idempotent ──");
  const again = await runSongImport(raw, catalog, null, { sql, apply: true });
  for (const line of summaryLines(again, { apply: true, prune: false })) console.log(line);

  const clean =
    applied.verification?.ok &&
    again.verification?.ok &&
    again.counts.setlistsToInsert === 0 &&
    again.counts.setlistsToUpdate === 0 &&
    again.counts.historyToInsert === 0 &&
    again.counts.historyToUpdate === 0 &&
    again.counts.historyToDelete === 0;
  console.log(
    clean
      ? "\nRehearsal clean. Nothing on production was contacted."
      : "\nREHEARSAL FAILED — see the mismatches above.",
  );
  if (!clean) process.exitCode = 1;
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    console.error(`Song import rehearsal stopped: ${error?.message ?? "unknown error"}`);
    process.exitCode = 1;
  });
}
