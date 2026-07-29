import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const testDirectory = mkdtempSync(join(tmpdir(), "preaching-partner-upgrade-"));
const databasePath = join(testDirectory, "partner.sqlite");
process.env.SQLITE_PATH = databasePath;

const oldDatabase = new Database(databasePath);
oldDatabase.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE partner_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
  INSERT INTO partner_schema_migrations(version, applied_at)
  VALUES (2, '2026-07-19T07:28:48.728Z');

  CREATE TABLE partner_profiles (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  INSERT INTO partner_profiles
    (id, display_name, language, active, created_at, updated_at)
  VALUES
    ('usr_11111111111111111111111111111111', 'Older Local Member', 'en', 1,
     '2026-07-19T07:28:48.728Z', '2026-07-19T07:28:48.728Z');

  CREATE TABLE partner_assignments (
    id TEXT PRIMARY KEY,
    planning_week_id TEXT NOT NULL,
    age_group_id TEXT NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    location_id INTEGER,
    status TEXT NOT NULL DEFAULT 'draft',
    version INTEGER NOT NULL DEFAULT 1,
    created_by_user_id TEXT NOT NULL,
    published_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);
oldDatabase.close();

const { getPartnerDb, setPartnerDbForTests } = await import("./db");

describe("SQLite local-preview upgrade", () => {
  afterAll(() => {
    setPartnerDbForTests(null);
    rmSync(testDirectory, { recursive: true, force: true });
  });

  it("adds columns used by new indexes before replaying the current schema", async () => {
    const db = getPartnerDb();
    await expect(db.get(
      "SELECT version FROM partner_schema_migrations WHERE version = 13",
    )).resolves.toMatchObject({ version: 13 });

    const profileColumns = await db.all<{ name: string }>(
      "PRAGMA table_info(partner_profiles)",
    );
    expect(profileColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining(["username_normalized", "member_title"]),
    );

    const assignmentColumns = await db.all<{ name: string }>(
      "PRAGMA table_info(partner_assignments)",
    );
    expect(assignmentColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining(["origin", "leader_review_status"]),
    );
    await expect(db.get(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partner_preaching_count_events'",
    )).resolves.toMatchObject({ name: "partner_preaching_count_events" });
  });
});
