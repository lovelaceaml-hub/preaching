import { PGlite, type Transaction } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "./db";
import { enforceAuthRateLimit } from "./rate-limit";
import { AUTH_RATE_LIMITS } from "./auth-policy";
import { assertNonProductionTestDatabase } from "./test-database-guard";

type Row = Record<string, unknown>;
type QueryClient = Pick<PGlite, "query"> | Transaction;
const originalRateLimitKey = process.env.PARTNER_RATE_LIMIT_KEY;

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class PGliteRateLimitSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly client: QueryClient,
    private readonly root: PGlite,
    readonly queries: string[] = [],
  ) {}

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    this.queries.push(query);
    return (await this.client.query<T>(numbered(query), params)).rows.map((row) => {
      const expires = row.window_expires_at;
      const started = row.window_started_at;
      const blocked = row.blocked_until;
      return {
        ...row,
        ...(expires instanceof Date ? { window_expires_at: expires.toISOString() } : {}),
        ...(started instanceof Date ? { window_started_at: started.toISOString() } : {}),
        ...(blocked instanceof Date ? { blocked_until: blocked.toISOString() } : {}),
      } as T;
    });
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.queries.push(query);
    const result = await this.client.query(numbered(query), params);
    return { changes: Number(result.affectedRows ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (this.client !== this.root) throw new Error("Nested test transactions are unsupported.");
    return this.root.transaction((tx) => work(new PGliteRateLimitSql(tx, this.root, this.queries)));
  }
}

function requestFrom(address?: string, vercelAddress?: string): NextRequest {
  const headers = new Headers({
    "user-agent": "lv-zion-rate-limit-test",
  });
  if (address !== undefined) headers.set("x-forwarded-for", address);
  if (vercelAddress !== undefined) headers.set("x-vercel-forwarded-for", vercelAddress);
  return new NextRequest("https://lvzion.example/api/partner/auth/signup", {
    method: "POST",
    headers,
  });
}

const RATE_LIMIT_TEST_TIMEOUT_MS = 10_000;

describe.sequential("open signup rate limit", () => {
  let database: PGlite;
  let sql: PGliteRateLimitSql;

  beforeAll(async () => {
    assertNonProductionTestDatabase();
    process.env.PARTNER_RATE_LIMIT_KEY = "lv-zion-signup-rate-limit-test-key";
    database = new PGlite();
    await database.exec(`
      CREATE TABLE partner_auth_rate_buckets (
        bucket_key BYTEA PRIMARY KEY,
        operation TEXT NOT NULL,
        window_started_at TIMESTAMPTZ NOT NULL,
        window_expires_at TIMESTAMPTZ NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        blocked_until TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    sql = new PGliteRateLimitSql(database, database);
    setPartnerDbForTests(sql);
  }, RATE_LIMIT_TEST_TIMEOUT_MS);

  afterAll(async () => {
    setPartnerDbForTests(null);
    await database.close();
    if (originalRateLimitKey === undefined) {
      delete process.env.PARTNER_RATE_LIMIT_KEY;
    } else {
      process.env.PARTNER_RATE_LIMIT_KEY = originalRateLimitKey;
    }
    expect(process.env.PARTNER_RATE_LIMIT_KEY).toBe(originalRateLimitKey);
  }, RATE_LIMIT_TEST_TIMEOUT_MS);

  it("keeps the separate five-per-subject layer and blocks the sixth IP attempt", { timeout: RATE_LIMIT_TEST_TIMEOUT_MS }, async () => {
    expect(AUTH_RATE_LIMITS.find(
      (rule) => rule.operation === "signup" && rule.dimension === "ip",
    )).toMatchObject({ maxAttempts: 5, windowMs: 60 * 60_000 });
    expect(AUTH_RATE_LIMITS.find(
      (rule) => rule.operation === "signup" && rule.dimension === "subject",
    )).toMatchObject({ maxAttempts: 5, windowMs: 60 * 60_000 });

    const request = requestFrom("192.0.2.55");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(enforceAuthRateLimit(request, "signup", {
        subject: `unique-subject-${attempt}`,
      })).resolves.toBeUndefined();
    }
    await expect(enforceAuthRateLimit(request, "signup", {
      subject: "unique-subject-six",
    })).rejects.toMatchObject({
      code: "rate_limited",
      status: 429,
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(enforceAuthRateLimit(
        requestFrom(`192.0.2.${60 + attempt}`),
        "signup",
        { subject: "same-subject" },
      )).resolves.toBeUndefined();
    }
    await expect(enforceAuthRateLimit(
      requestFrom("192.0.2.65"),
      "signup",
      { subject: "same-subject" },
    )).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  });

  it("serializes eight logical first-window callers with stable 429 errors", { timeout: RATE_LIMIT_TEST_TIMEOUT_MS }, async () => {
    const queryStart = sql.queries.length;
    const outcomes: Array<"success" | { code: unknown; status: unknown; message: unknown }> = [];
    for (let index = 0; index < 8; index += 1) {
      try {
        await enforceAuthRateLimit(
          requestFrom("198.51.100.77"),
          "signup",
          { subject: `serialized-subject-${index}` },
        );
        outcomes.push("success");
      } catch (error) {
        const failure = error as { code?: unknown; status?: unknown; message?: unknown };
        outcomes.push({
          code: failure.code,
          status: failure.status,
          message: failure.message,
        });
      }
    }
    expect(outcomes.slice(0, 5)).toEqual([
      "success",
      "success",
      "success",
      "success",
      "success",
    ]);
    expect(outcomes.slice(5)).toEqual([
      {
        code: "rate_limited",
        status: 429,
        message: "Too many attempts. Wait a few minutes and try again.",
      },
      {
        code: "rate_limited",
        status: 429,
        message: "Too many attempts. Wait a few minutes and try again.",
      },
      {
        code: "rate_limited",
        status: 429,
        message: "Too many attempts. Wait a few minutes and try again.",
      },
    ]);
    expect(outcomes.filter((outcome) => outcome === "success")).toHaveLength(5);
    expect(outcomes.filter((outcome) => outcome !== "success")).toHaveLength(3);

    const queries = sql.queries.slice(queryStart);
    const initializations = queries.filter((query) => /INSERT INTO partner_auth_rate_buckets/i.test(query));
    expect(initializations.length).toBeGreaterThan(0);
    expect(initializations.every((query) => /ON CONFLICT\s*\(bucket_key\)\s+DO NOTHING/i.test(query))).toBe(true);
    const firstInitialization = queries.findIndex((query) => /INSERT INTO partner_auth_rate_buckets/i.test(query));
    const firstLockedSelect = queries.findIndex((query) => /SELECT \* FROM partner_auth_rate_buckets[\s\S]*FOR UPDATE/i.test(query));
    expect(firstInitialization).toBeGreaterThanOrEqual(0);
    expect(firstLockedSelect).toBeGreaterThan(firstInitialization);
  });

  it("canonicalizes equivalent IPv6 forms into one bucket", { timeout: RATE_LIMIT_TEST_TIMEOUT_MS }, async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await enforceAuthRateLimit(
        requestFrom("2001:0db8:0:0:0:0:0:1"),
        "signup",
        { subject: `ipv6-subject-${attempt}` },
      );
    }
    await expect(enforceAuthRateLimit(
      requestFrom("2001:db8::1"),
      "signup",
      { subject: "ipv6-subject-six" },
    )).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  });

  it("uses the Vercel address before spoofed forwarded values", { timeout: RATE_LIMIT_TEST_TIMEOUT_MS }, async () => {
    const trustedAddress = "203.0.113.77";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await enforceAuthRateLimit(
        requestFrom(`198.51.100.${10 + attempt}`, trustedAddress),
        "signup",
        { subject: `trusted-ip-subject-${attempt}` },
      );
    }
    await expect(enforceAuthRateLimit(
      requestFrom("198.51.100.99", trustedAddress),
      "signup",
      { subject: "trusted-ip-subject-six" },
    )).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  });

  it("collapses invalid addresses into one unknown bucket", { timeout: RATE_LIMIT_TEST_TIMEOUT_MS }, async () => {
    const addresses: Array<string | undefined> = [
      "not-an-ip",
      undefined,
      "also-not-an-ip",
      "203.0.113.999",
      " [invalid] ",
    ];
    for (const address of addresses) {
      await enforceAuthRateLimit(
        requestFrom(address),
        "signup",
        { subject: `invalid-ip-subject-${addresses.indexOf(address)}` },
      );
    }
    await expect(enforceAuthRateLimit(
      requestFrom("also-not-an-ip"),
      "signup",
      { subject: "invalid-ip-subject-six" },
    )).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  });

  it("uses one unknown bucket for an invalid Vercel address", { timeout: RATE_LIMIT_TEST_TIMEOUT_MS }, async () => {
    await database.exec("DELETE FROM partner_auth_rate_buckets;");
    const invalidTrustedAddress = "not-an-ip";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await enforceAuthRateLimit(
        requestFrom(`192.0.2.${70 + attempt}`, invalidTrustedAddress),
        "signup",
        { subject: `invalid-trusted-ip-subject-${attempt}` },
      );
    }
    await expect(enforceAuthRateLimit(
      requestFrom("192.0.2.99", invalidTrustedAddress),
      "signup",
      { subject: "invalid-trusted-ip-subject-six" },
    )).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  });
});
