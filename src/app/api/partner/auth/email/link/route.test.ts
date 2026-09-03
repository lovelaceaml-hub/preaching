import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("public email-link response timing boundary", () => {
  let holdPublicEmailResponseFloor: ReturnType<typeof vi.fn>;
  let requestEmailAuthLink: ReturnType<typeof vi.fn>;
  let enforceAuthRateLimit: ReturnType<typeof vi.fn>;
  let recordAuthOutcome: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    holdPublicEmailResponseFloor = vi.fn(async () => undefined);
    requestEmailAuthLink = vi.fn(async () => ({ acknowledged: true, message: "Request received." }));
    enforceAuthRateLimit = vi.fn(async () => undefined);
    recordAuthOutcome = vi.fn(async () => undefined);
    vi.doMock("@/lib/partner/email-auth", () => ({ holdPublicEmailResponseFloor, requestEmailAuthLink }));
    vi.doMock("@/lib/partner/rate-limit", () => ({ enforceAuthRateLimit, recordAuthOutcome }));
  });

  afterEach(() => {
    vi.doUnmock("@/lib/partner/email-auth");
    vi.doUnmock("@/lib/partner/rate-limit");
    vi.resetModules();
  });

  it("holds the public floor when body parsing fails", async () => {
    const { POST } = await import("./route");
    const response = await POST(new NextRequest("https://lvzion.example/api/partner/auth/email/link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not-json",
    }));
    expect(response.status).toBe(400);
    expect(holdPublicEmailResponseFloor).toHaveBeenCalledOnce();
    expect(requestEmailAuthLink).not.toHaveBeenCalled();
  });

  it("holds the public floor when rate limiting rejects the request", async () => {
    enforceAuthRateLimit.mockRejectedValueOnce(new Error("rate limited"));
    const { POST } = await import("./route");
    const response = await POST(new NextRequest("https://lvzion.example/api/partner/auth/email/link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "password_reset", email: "member@example.com" }),
    }));
    expect(response.status).toBe(500);
    expect(holdPublicEmailResponseFloor).toHaveBeenCalledOnce();
    expect(requestEmailAuthLink).not.toHaveBeenCalled();
  });
});
