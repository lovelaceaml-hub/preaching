/**
 * Read-only export of the New Song collections from the Firebase app that
 * still owns them (project `lv-zion-duties`).
 *
 * This exists because the importer takes a local file, the way
 * import-study-rooms-firebase.mjs does, and nothing in this repository should
 * reach across to another project's live database during an import.
 *
 * The export CONTAINS REAL MEMBER NAMES — presiders, whoever marked a service
 * sung, and the Signal sender on ingested rows. Write it under `data/`, which
 * is gitignored, and nowhere else. The default output path already is.
 *
 * Credentials: the Firestore rules on `setlists` and `songStats` are open for
 * read and write with only a Web API key, because the Signal ingest daemon
 * writes to them over unauthenticated REST. That key is read from
 * SONG_FIREBASE_API_KEY, or from the ingest daemon's own config file, and is
 * never printed — not in the summary, not in an error.
 *
 *   node scripts/export-songs-firebase.mjs
 *   node scripts/export-songs-firebase.mjs --out data/song-export/songs.json
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_CONFIG = "/Users/anthony/tools/song-ingest/config.json";
const DEFAULT_OUT = "data/song-export/songs.json";
const APP_DOCUMENTS = ["presiders", "nameMap", "songSettings"];
const PAGE_SIZE = 300;

class SongExportError extends Error {
  constructor(message) {
    super(message);
    this.name = "SongExportError";
  }
}

function decodeValue(value) {
  if (value == null) return null;
  if ("nullValue" in value) return null;
  if ("booleanValue" in value) return value.booleanValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return value.doubleValue;
  if ("stringValue" in value) return value.stringValue;
  if ("timestampValue" in value) return value.timestampValue;
  if ("arrayValue" in value) {
    return (value.arrayValue?.values ?? []).map(decodeValue);
  }
  if ("mapValue" in value) return decodeFields(value.mapValue?.fields ?? {});
  throw new SongExportError("The export contains an unrecognised Firestore value.");
}

function decodeFields(fields) {
  return Object.fromEntries(
    Object.entries(fields ?? {}).map(([key, value]) => [key, decodeValue(value)]),
  );
}

async function resolveCredentials(configPath) {
  const projectId = process.env.SONG_FIREBASE_PROJECT_ID;
  const apiKey = process.env.SONG_FIREBASE_API_KEY;
  if (projectId && apiKey) return { projectId, apiKey };
  let raw;
  try {
    raw = JSON.parse(await readFile(resolve(configPath), "utf8"));
  } catch {
    throw new SongExportError(
      "Set SONG_FIREBASE_PROJECT_ID and SONG_FIREBASE_API_KEY, or point --config at the ingest daemon's config.json.",
    );
  }
  if (!raw?.projectId || !raw?.apiKey) {
    throw new SongExportError("The ingest configuration has no projectId or apiKey.");
  }
  return { projectId: raw.projectId, apiKey: raw.apiKey };
}

/** List one collection, following pagination. Never logs the URL — it carries the key. */
async function listCollection(credentials, collection, fetchImpl = fetch) {
  const base =
    `https://firestore.googleapis.com/v1/projects/${credentials.projectId}` +
    "/databases/(default)/documents";
  const documents = [];
  let pageToken = null;
  do {
    const url =
      `${base}/${encodeURIComponent(collection)}` +
      `?key=${encodeURIComponent(credentials.apiKey)}&pageSize=${PAGE_SIZE}` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
    const response = await fetchImpl(url, { method: "GET" });
    if (!response.ok) {
      throw new SongExportError(
        `Reading ${collection} failed with HTTP ${response.status}.`,
      );
    }
    const body = await response.json();
    for (const document of body.documents ?? []) {
      documents.push({
        id: String(document.name).split("/").pop(),
        ...decodeFields(document.fields ?? {}),
      });
    }
    pageToken = body.nextPageToken ?? null;
  } while (pageToken);
  return documents;
}

export async function exportSongData(credentials, fetchImpl = fetch) {
  const setlists = await listCollection(credentials, "setlists", fetchImpl);
  const songStats = await listCollection(credentials, "songStats", fetchImpl);
  const appDocuments = await listCollection(credentials, "app", fetchImpl);
  const app = Object.fromEntries(
    appDocuments
      .filter((document) => APP_DOCUMENTS.includes(document.id))
      .map((document) => [document.id, document]),
  );
  return {
    source: "firestore",
    projectId: credentials.projectId,
    exportedAt: new Date().toISOString(),
    setlists,
    songStats,
    app,
  };
}

function parseArguments(argv) {
  const options = { out: DEFAULT_OUT, config: DEFAULT_CONFIG };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--out") options.out = argv[++index] ?? null;
    else if (argument === "--config") options.config = argv[++index] ?? null;
    else if (argument === "--help") options.help = true;
    else throw new SongExportError("An unsupported command-line option was provided.");
  }
  if (!options.out) throw new SongExportError("--out needs a path.");
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(
      "Usage: node scripts/export-songs-firebase.mjs [--out data/song-export/songs.json] [--config <ingest config.json>]",
    );
    console.log("Read-only. Writes real member names — keep the output under data/.");
    return;
  }
  const credentials = await resolveCredentials(options.config);
  const data = await exportSongData(credentials);
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(data, null, 1)}\n`, "utf8");
  console.log(
    `Exported ${data.setlists.length} setlists, ${data.songStats.length} song-stat documents, ` +
      `and ${Object.keys(data.app).length} app documents to ${options.out}.`,
  );
  console.log("This file contains member names. It is gitignored under data/; do not move it.");
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    console.error(
      `Song export stopped: ${
        error instanceof SongExportError ? error.message : "the export failed before writing anything."
      }`,
    );
    process.exitCode = 1;
  });
}

export { SongExportError };
