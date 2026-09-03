import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { PartnerSql, SqlRunResult } from "./db";
import { setPartnerDbForTests } from "./db";
import { withPassedTransactionContext } from "./account-authority";
import {
  enqueuePartnerOutbox,
  encryptOutboxRecipient,
  processPartnerOutboxBatch,
  recoverStalePartnerOutboxRowsInTransaction,
} from "./outbox";
import { hashPartnerToken } from "./account-contracts";

class RecordingSql implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly queries: string[] = [];
  readonly params: unknown[][] = [];

  async all<T extends Record<string, unknown>>(): Promise<T[]> { return []; }
  async get<T extends Record<string, unknown>>(): Promise<T | undefined> {
    return { id: "out_existing" } as unknown as T;
  }
  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.queries.push(query);
    this.params.push(params);
    return { changes: 1 };
  }
  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return work(this);
  }
}

type QueryClient = Pick<PGlite, "query"> | Transaction;

class PGlitePartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(private readonly client: QueryClient, private readonly root: PGlite) {}

  async all<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
    let index = 0;
    const numbered = query.replace(/\?/g, () => `$${++index}`);
    return (await this.client.query<T>(numbered, params)).rows;
  }

  async get<T extends Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    let index = 0;
    const numbered = query.replace(/\?/g, () => `$${++index}`);
    const result = await this.client.query(numbered, params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGlitePartnerSql(tx, this.root)));
  }
}

describe("partner outbox", () => {
  it("stores an encrypted recipient envelope and no plaintext destination", async () => {
    const sql = new RecordingSql();
    const recipient = encryptOutboxRecipient("member@example.com", "workflow-1");
    await withPassedTransactionContext(sql, async (tx) => {
      await enqueuePartnerOutbox(tx, {
        id: "out_test",
        userId: "usr_test",
        event: "password_reset_completed",
        template: "password_reset_completed",
        recipientCiphertext: recipient.ciphertext,
        recipientIv: recipient.iv,
        recipientTag: recipient.tag,
        recipientKeyId: recipient.keyId,
        workflowReference: "workflow-1",
        dedupeHash: hashPartnerToken("dedupe-1"),
        payload: { completedAt: new Date().toISOString() },
      });
    });
    expect(sql.queries[0]).not.toContain("member@example.com");
    const byteaValues = sql.params[0].filter((value): value is Uint8Array => value instanceof Uint8Array);
    expect(byteaValues.length).toBeGreaterThanOrEqual(4);
    expect(byteaValues.every((value) => value.constructor === Uint8Array)).toBe(true);
    expect(byteaValues.every((value) => !Buffer.isBuffer(value))).toBe(true);
    expect(recipient.iv).toHaveLength(12);
    expect(recipient.tag).toHaveLength(16);
  });

  it("rejects plaintext payload keys before the database call", async () => {
    const sql = new RecordingSql();
    const recipient = encryptOutboxRecipient("member@example.com", "workflow-2");
    await expect(withPassedTransactionContext(sql, async (tx) => enqueuePartnerOutbox(tx, {
      id: "out_test_2",
      userId: "usr_test",
      event: "password_reset_completed",
      template: "password_reset_completed",
      recipientCiphertext: recipient.ciphertext,
      recipientIv: recipient.iv,
      recipientTag: recipient.tag,
      recipientKeyId: recipient.keyId,
      workflowReference: "workflow-2",
      dedupeHash: hashPartnerToken("dedupe-2"),
      payload: { email: "member@example.com" } as never,
    }))).rejects.toThrow();
  });
});

describe("partner outbox stale sending lease", () => {
  let database: PGlite;
  let sql: PGlitePartnerSql;

  beforeAll(async () => {
    database = new PGlite();
    await database.exec(`
      CREATE TABLE partner_outbox (
        id TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        sending_at TIMESTAMPTZ,
        last_error_code TEXT,
        sanitized_error TEXT,
        claim_lease_until TIMESTAMPTZ,
        claim_owner TEXT,
        claim_token_hash BYTEA,
        attempts SMALLINT NOT NULL DEFAULT 0,
        available_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        next_attempt_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    sql = new PGlitePartnerSql(database, database);
    setPartnerDbForTests(sql);
  });

  afterAll(async () => {
    setPartnerDbForTests(null);
    await database.close();
  });

  it.each([
    ["2m", "2 minutes", "sending"],
    ["9m59.999s", "9 minutes 59.999 seconds", "sending"],
    ["10m", "10 minutes", "unknown"],
  ] as const)("uses the database clock at the %s boundary", async (label, age, expectedState) => {
    const id = `stale_${label.replace(/[^a-z0-9]/g, "_")}`;
    const recoverInSameTransaction = label === "9m59.999s";
    if (recoverInSameTransaction) {
      await sql.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO partner_outbox (id, state, sending_at)
           VALUES (?, 'sending', CURRENT_TIMESTAMP - ?::INTERVAL)`,
          [id, age],
        );
        await recoverStalePartnerOutboxRowsInTransaction(tx);
      });
    } else {
      await sql.run(
        `INSERT INTO partner_outbox (id, state, sending_at)
         VALUES (?, 'sending', CURRENT_TIMESTAMP - ?::INTERVAL)`,
        [id, age],
      );
      await processPartnerOutboxBatch({ maxRows: 25, timeBudgetMs: 60_000 });
    }
    const row = await sql.get<{ state: string; last_error_code: string | null; sanitized_error: string | null }>(
      "SELECT state, last_error_code, sanitized_error FROM partner_outbox WHERE id = ?",
      [id],
    );
    expect(row?.state).toBe(expectedState);
    if (expectedState === "unknown") {
      expect(row).toMatchObject({
        last_error_code: "stale_sending",
        sanitized_error: "Delivery status could not be confirmed.",
      });
    }
  });
});

describe("partner outbox worker retry timing", () => {
  let database: PGlite;
  let sql: PGlitePartnerSql;

  beforeAll(async () => {
    process.env.BREVO_API_KEY = "worker-test-key";
    process.env.PARTNER_EMAIL_FROM = "no-reply@example.com";
    database = new PGlite();
    await database.exec(`
      CREATE TABLE partner_outbox (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        dedupe_hash BYTEA NOT NULL,
        event_type TEXT NOT NULL,
        template TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued',
        recipient_ciphertext BYTEA,
        recipient_iv BYTEA,
        recipient_tag BYTEA,
        recipient_key_id TEXT,
        workflow_reference TEXT NOT NULL,
        token_reference TEXT,
        token_hash BYTEA,
        token_key_id TEXT,
        token_purpose TEXT,
        payload JSONB NOT NULL DEFAULT '{}'::JSONB,
        attempts SMALLINT NOT NULL DEFAULT 0,
        available_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        next_attempt_at TIMESTAMPTZ,
        claimed_at TIMESTAMPTZ,
        claim_owner TEXT,
        claim_token_hash BYTEA,
        claim_lease_until TIMESTAMPTZ,
        reclaimed_at TIMESTAMPTZ,
        reclaim_count SMALLINT NOT NULL DEFAULT 0,
        sending_at TIMESTAMPTZ,
        last_attempt_at TIMESTAMPTZ,
        last_error_code TEXT,
        sanitized_error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    sql = new PGlitePartnerSql(database, database);
    setPartnerDbForTests(sql);
  });

  afterAll(async () => {
    setPartnerDbForTests(null);
    vi.unstubAllGlobals();
    await database.close();
  });

  async function insertRow(id: string): Promise<void> {
    const recipient = encryptOutboxRecipient("worker@example.com", `worker:${id}`);
    await sql.run(
      `INSERT INTO partner_outbox
        (id, user_id, dedupe_hash, event_type, template,
         recipient_ciphertext, recipient_iv, recipient_tag, recipient_key_id,
         workflow_reference)
       VALUES (?, ?, ?, 'password_reset_completed', 'password_reset_completed', ?, ?, ?, ?, ?)`,
      [id, `usr_${id}`, hashPartnerToken(id), recipient.ciphertext, recipient.iv, recipient.tag, recipient.keyId, `worker:${id}`],
    );
  }

  it("uses persisted last_attempt_at for one, two, five, and ten minute retries and exhausts attempt five", async () => {
    await insertRow("retry_schedule");
    await sql.run(
      `UPDATE partner_outbox
          SET event_type = 'account_recovery', template = 'account_recovery',
              token_reference = ?, token_hash = ?, token_key_id = ?, token_purpose = ?,
              payload = '{"expiresAt":"2099-01-01T00:00:00.000Z"}'::jsonb
        WHERE id = ?`,
      ["retry-token", hashPartnerToken("retry-token"), "email-token-v1", "account_recovery", "retry_schedule"],
    );
    const statuses = [429, 500, 503, 500, 503];
    const statusCount = statuses.length;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: statuses.shift() ?? 400 })));
    const expectedDelays = [60, 120, 300, 600];
    for (let index = 0; index < statusCount; index += 1) {
      await processPartnerOutboxBatch({ maxRows: 1, timeBudgetMs: 60_000 });
      const row = await sql.get<{ state: string; attempts: number; seconds: number | null; recipient_ciphertext: Uint8Array | null; token_reference: string | null; payload: Record<string, unknown> }>(
        `SELECT state, attempts, recipient_ciphertext, token_reference, payload,
                EXTRACT(EPOCH FROM (next_attempt_at - last_attempt_at))::INTEGER AS seconds
           FROM partner_outbox WHERE id = ?`,
        ["retry_schedule"],
      );
      expect(row?.attempts).toBe(index + 1);
      if (index < expectedDelays.length) {
        expect(row?.state).toBe("retry_wait");
        expect(row?.seconds).toBe(expectedDelays[index]);
        await sql.run("UPDATE partner_outbox SET next_attempt_at = CURRENT_TIMESTAMP WHERE id = ?", ["retry_schedule"]);
      } else {
        expect(row?.state).toBe("failed");
        expect(row?.seconds).toBeNull();
        expect(row?.recipient_ciphertext).toBeNull();
        expect(row?.token_reference).toBeNull();
        expect(row?.payload).toEqual({});
      }
    }
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(5);
  });

  it("marks a definitive 4xx response failed without retrying", async () => {
    await insertRow("definitive_rejection");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 400 })));
    await processPartnerOutboxBatch({ maxRows: 1, timeBudgetMs: 60_000 });
    const row = await sql.get<{ state: string; attempts: number; next_attempt_at: string | null; recipient_ciphertext: Uint8Array | null }>(
      "SELECT state, attempts, next_attempt_at, recipient_ciphertext FROM partner_outbox WHERE id = ?",
      ["definitive_rejection"],
    );
    expect(row).toMatchObject({ state: "failed", attempts: 1, next_attempt_at: null, recipient_ciphertext: null });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  it("records a network outcome as unknown without retrying or exposing provider data", async () => {
    await insertRow("network_unknown");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("recipient=worker@example.com"); }));
    await processPartnerOutboxBatch({ maxRows: 1, timeBudgetMs: 60_000 });
    const row = await sql.get<{ state: string; attempts: number; last_error_code: string; sanitized_error: string; next_attempt_at: string | null }>(
      "SELECT state, attempts, last_error_code, sanitized_error, next_attempt_at FROM partner_outbox WHERE id = ?",
      ["network_unknown"],
    );
    expect(row).toMatchObject({
      state: "unknown",
      attempts: 1,
      last_error_code: "provider_network_error",
      sanitized_error: "Delivery status could not be confirmed.",
      next_attempt_at: null,
    });
  });
});
