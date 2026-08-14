import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DATABASE_DEADLINE_CODE,
  assertServerlessDatabaseUrl,
  createServerlessPostgresClient,
  isDatabaseUnavailable,
} from "./connection";

afterEach(() => {
  vi.unstubAllEnvs();
});
describe("serverless database connection safety", () => {
  it("requires the Supabase transaction pooler in production", () => {
    vi.stubEnv("VERCEL_ENV", "production");

    expect(() =>
      assertServerlessDatabaseUrl(
        "postgresql://postgres.example:secret@aws-0-us-west-1.pooler.supabase.com:6543/postgres",
      ),
    ).not.toThrow();
    expect(() =>
      assertServerlessDatabaseUrl(
        "postgresql://postgres:secret@db.example.supabase.co:5432/postgres",
      ),
    ).toThrow(/transaction pooler/i);
  });

  it("allows local and migration connections outside production", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(() =>
      assertServerlessDatabaseUrl(
        "postgresql://postgres:secret@db.example.supabase.co:5432/postgres",
      ),
    ).not.toThrow();
  });

  it("recognizes connection and query timeout failures", () => {
    expect(isDatabaseUnavailable({ code: "ETIMEDOUT" })).toBe(true);
    expect(isDatabaseUnavailable({ code: "57014" })).toBe(true);
    expect(isDatabaseUnavailable(new Error("ordinary validation problem"))).toBe(false);
  });

  it("recognizes a tripped deadline and a torn-down client as an outage", () => {
    expect(isDatabaseUnavailable({ code: DATABASE_DEADLINE_CODE })).toBe(true);
    expect(isDatabaseUnavailable({ code: "CONNECTION_ENDED" })).toBe(true);
    expect(isDatabaseUnavailable({ code: "CONNECTION_DESTROYED" })).toBe(true);
  });

  it("does not send startup timeouts the transaction pooler ignores", async () => {
    const sql = createServerlessPostgresClient(
      "postgresql://postgres.example:secret@aws-0-us-west-1.pooler.supabase.com:6543/postgres",
    );
    try {
      expect(sql.options.connection).toEqual({ application_name: "lv-preaching-vercel" });
      expect(sql.options.keep_alive).toBe(20);
      expect(sql.options.max).toBe(1);
      expect(sql.options.prepare).toBe(false);
    } finally {
      await sql.end({ timeout: 0 });
    }
  });
});
