import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertServerlessDatabaseUrl,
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
});
