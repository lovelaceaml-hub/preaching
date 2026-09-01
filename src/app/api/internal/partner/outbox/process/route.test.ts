import { NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("partner outbox processor route", () => {
  let processPartnerOutboxBatch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    process.env.CRON_SECRET = "route-cron-secret";
    processPartnerOutboxBatch = vi.fn(async () => ({ claimed: 1, processed: 1 }));
    vi.doMock("@/lib/partner/outbox", () => ({ processPartnerOutboxBatch }));
  });

  afterEach(() => {
    vi.doUnmock("@/lib/partner/outbox");
    delete process.env.CRON_SECRET;
    vi.resetModules();
  });

  it.each([
    ["missing", undefined],
    ["wrong", "Bearer wrong-secret"],
  ])("returns 404 for a %s secret without running the processor", async (_label, authorization) => {
    const { POST } = await import("./route");
    const headers = authorization ? { authorization } : undefined;
    const response = await POST(new NextRequest("https://lvzion.example/api/internal/partner/outbox/process", {
      method: "POST",
      headers,
    }));
    expect(response.status).toBe(404);
    expect(processPartnerOutboxBatch).not.toHaveBeenCalled();
  });

  it("runs the bounded processor only for the matching bearer secret", async () => {
    const { POST } = await import("./route");
    const response = await POST(new NextRequest("https://lvzion.example/api/internal/partner/outbox/process", {
      method: "POST",
      headers: { authorization: "Bearer route-cron-secret" },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, claimed: 1, processed: 1 });
    expect(processPartnerOutboxBatch).toHaveBeenCalledWith({ maxRows: 25, timeBudgetMs: 60_000 });
  });

  it("keeps the checked-in Vercel fallback Hobby-valid and daily", async () => {
    const config = JSON.parse(await readFile(`${process.cwd()}/vercel.json`, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };
    const cron = config.crons?.find((item) => item.path === "/api/internal/partner/outbox/process");
    expect(cron?.schedule).toBe("0 13 * * *");
    expect(cron?.schedule).not.toBe("* * * * *");
  });
});
