import { describe, expect, it } from "vitest";
import { assertNonProductionTestDatabase } from "./test-database-guard";

describe("integration test database guard", () => {
  it("allows an isolated test environment", () => {
    expect(() => assertNonProductionTestDatabase({
      LV_ZION_TEST_MODE: "true",
      SQLITE_PATH: "/private/tmp/lv-zion-test.sqlite",
    })).not.toThrow();
  });

  it("rejects a configured database URL", () => {
    expect(() => assertNonProductionTestDatabase({ DATABASE_URL: "postgres://example.invalid/db" }))
      .toThrow("DATABASE_URL");
  });

  it("rejects the production host in URL and host forms", () => {
    expect(() => assertNonProductionTestDatabase({
      LV_ZION_TEST_TARGET_HOST: "https://lvzion.vercel.app/path",
    })).toThrow("production host");
    expect(() => assertNonProductionTestDatabase({
      TARGET_HOST: "www.lvzion.vercel.app:443",
    })).toThrow("production host");
  });

  it("rejects Vercel production markers", () => {
    expect(() => assertNonProductionTestDatabase({ VERCEL_ENV: "production" }))
      .toThrow("Vercel production");
    expect(() => assertNonProductionTestDatabase({
      VERCEL: "1",
      NODE_ENV: "production",
    })).toThrow("Vercel production");
  });
});
