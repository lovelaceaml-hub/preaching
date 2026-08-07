import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import { encryptAccountEmail, profileEmailContext } from "./email-identity";

/**
 * Reminders, against the real migrations, on the two facts Section 6 turns on:
 * an onboarded member is reached by email, and a member the app has no verified
 * way to reach is never reached at all.
 *
 * This is the test that matters for the go-live gate. 49 real member names sit
 * in production today with no linked account and no verified address; if the
 * processor could reach a roster NAME, the gate would be the only thing
 * standing between a code change and mail to the congregation.
 */

const sent: Array<{ to: string; subject: string; text: string }> = [];
let outcome: "sent" | "failed" | "unconfigured" = "sent";

vi.mock("./email-delivery", () => ({
  sendTransactionalEmail: async (message: {
    to: string;
    subject: string;
    text: string;
  }) => {
    sent.push(message);
    return outcome;
  },
  transactionalEmailConfigured: () => true,
}));

const { processReminderJobs } = await import("./texting");

type Row = Record<string, unknown>;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGlitePartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(private readonly client: PGlite) {}

  async all<T extends Record<string, unknown>>(
    query: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    return (await this.client.query<T>(numbered(query), params)).rows;
  }

  async get<T extends Record<string, unknown>>(
    query: string,
    params: unknown[] = [],
  ): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    const result = await this.client.query(numbered(query), params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return work(this);
  }
}

const ONBOARDED = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ROSTER_ONLY = "usr_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

describe.sequential("reminder delivery", () => {
  let database: PGlite;

  beforeAll(async () => {
    // Inside the 08:00–20:00 Los Angeles sending window, and not a Friday
    // evening, so the availability queueing pass stays out of the way.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-05T18:00:00Z"));
    process.env.LV_ZION_PUBLIC_DEMO = "false";
    process.env.PARTNER_REMINDERS_ENABLED = "true";
    database = new PGlite();
    await database.exec(`
      CREATE TABLE clusters (id INTEGER PRIMARY KEY, region TEXT NOT NULL, name TEXT NOT NULL,
        cross_streets TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE locations (id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES clusters(id),
        name TEXT NOT NULL, chain TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'grocery',
        address TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE, traffic INTEGER NOT NULL DEFAULT 2);
      CREATE TABLE signups (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        slot TEXT NOT NULL,
        location_id INTEGER REFERENCES locations(id),
        member_name TEXT NOT NULL,
        grp TEXT NOT NULL,
        owner_token TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX uniq_signup_member ON signups(date, slot, member_name);
    `);
    const directory = path.join(process.cwd(), "migrations", "partner");
    const files = (await readdir(directory))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort();
    for (const file of files) {
      await database.exec(await readFile(path.join(directory, file), "utf8"));
    }

    const email = encryptAccountEmail(
      "member@example.com",
      profileEmailContext(ONBOARDED),
    );
    const sql = new PGlitePartnerSql(database);
    await sql.run(
      `INSERT INTO partner_profiles(id, display_name, created_at, updated_at)
       VALUES (?, 'Onboarded Member', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
              (?, 'Roster Name Only', CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT)`,
      [ONBOARDED, ROSTER_ONLY],
    );
    await sql.run(
      `UPDATE partner_profiles
          SET email_lookup_hash = ?, email_ciphertext = ?, email_iv = ?, email_tag = ?,
              email_key_version = ?, email_masked = 'm•••••@example.com',
              email_verified_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      [
        Buffer.alloc(32, 7),
        email.ciphertext,
        email.iv,
        email.tag,
        email.keyVersion,
        ONBOARDED,
      ],
    );
    setPartnerDbForTests(sql);
    // Applying every partner migration to a fresh PGlite database costs more
    // than Vitest's default 10s hook budget once the list passes thirty files.
  }, 120_000);

  afterAll(() => {
    vi.useRealTimers();
    setPartnerDbForTests(null);
  });

  afterEach(async () => {
    sent.length = 0;
    outcome = "sent";
    await database.query("DELETE FROM partner_reminder_deliveries");
    await database.query("DELETE FROM partner_reminder_jobs");
  });

  async function queueJob(userId: string, key: string) {
    await new PGlitePartnerSql(database).run(
      `INSERT INTO partner_reminder_jobs
        (id, user_id, job_type, scheduled_for, idempotency_key)
       VALUES (?, ?, 'availability', CURRENT_TIMESTAMP, ?)`,
      [`rem_${key}`, userId, key],
    );
  }

  async function jobStatus(key: string): Promise<Row | undefined> {
    return new PGlitePartnerSql(database).get<Row>(
      "SELECT status, last_error_code, attempt_count FROM partner_reminder_jobs WHERE id = ?",
      [`rem_${key}`],
    );
  }

  it("emails an onboarded member and records one brevo delivery", async () => {
    await queueJob(ONBOARDED, "a1");
    const result = await processReminderJobs("https://lvzion.vercel.app");
    expect(result).toMatchObject({ processed: 1, sent: 1, sentByEmail: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("member@example.com");
    expect(sent[0].text).toContain("https://lvzion.vercel.app/partner");
    expect(await jobStatus("a1")).toMatchObject({ status: "sent" });
    const delivery = await new PGlitePartnerSql(database).get<Row>(
      "SELECT provider, status FROM partner_reminder_deliveries",
    );
    expect(delivery).toMatchObject({ provider: "brevo", status: "sent" });
  });

  it("never mails a roster name with no verified address and no phone", async () => {
    await queueJob(ROSTER_ONLY, "b1");
    const result = await processReminderJobs("https://lvzion.vercel.app");
    expect(result).toMatchObject({ processed: 1, sent: 0 });
    expect(sent).toHaveLength(0);
    expect(await jobStatus("b1")).toMatchObject({ status: "cancelled" });
  });

  it("sends nothing at all while the go-live gate is shut", async () => {
    process.env.LV_ZION_PUBLIC_DEMO = "true";
    try {
      await queueJob(ONBOARDED, "c1");
      const result = await processReminderJobs("https://lvzion.vercel.app");
      expect(result).toEqual({
        processed: 0,
        sent: 0,
        suppressed: "public_demo_mode",
      });
      expect(sent).toHaveLength(0);
      expect(await jobStatus("c1")).toMatchObject({ status: "queued" });
    } finally {
      process.env.LV_ZION_PUBLIC_DEMO = "false";
    }
  });

  it("retries a provider failure and gives up on an unconfigured provider", async () => {
    outcome = "failed";
    await queueJob(ONBOARDED, "d1");
    await processReminderJobs("https://lvzion.vercel.app");
    expect(await jobStatus("d1")).toMatchObject({
      status: "failed",
      last_error_code: "retryable:email_delivery_failed",
      attempt_count: 1,
    });

    outcome = "unconfigured";
    await queueJob(ONBOARDED, "d2");
    await processReminderJobs("https://lvzion.vercel.app");
    expect(await jobStatus("d2")).toMatchObject({
      status: "failed",
      last_error_code: "email_unconfigured",
    });
  });
});
