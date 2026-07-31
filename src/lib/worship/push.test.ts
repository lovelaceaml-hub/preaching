import { afterEach, describe, expect, it } from "vitest";

import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "@/lib/partner/db";

import {
  genericWorshipPushPayload,
  normalizePushSubscription,
  saveWorshipPushSubscription,
  worshipPushEndpointHash,
  worshipPushFailureDisposition,
  worshipPushRetryDelayMs,
} from "./push";

const VALID_SUBSCRIPTION = {
  endpoint: "https://push.example.test/subscriptions/private-endpoint-token",
  expirationTime: null,
  keys: {
    p256dh: "A".repeat(87),
    auth: "B".repeat(22),
  },
};

class CaptureDb implements PartnerSql {
  readonly dialect = "postgres" as const;
  lastQuery = "";
  lastParams: unknown[] = [];

  async all<T extends Record<string, unknown>>(): Promise<T[]> {
    return [];
  }

  async get<T extends Record<string, unknown>>(): Promise<T | undefined> {
    return undefined;
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.lastQuery = query;
    this.lastParams = params;
    return { changes: 1 };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return work(this);
  }
}

afterEach(() => {
  setPartnerDbForTests(null);
  delete process.env.WORSHIP_ENCRYPTION_KEY_V1;
  delete process.env.WORSHIP_WEB_PUSH_ALLOWED_HOSTS;
});

describe("Worship generic web push", () => {
  it("accepts a secure browser subscription and rejects insecure endpoints", () => {
    process.env.WORSHIP_WEB_PUSH_ALLOWED_HOSTS = "push.example.test";
    expect(normalizePushSubscription(VALID_SUBSCRIPTION)).toEqual(
      VALID_SUBSCRIPTION,
    );
    expect(() =>
      normalizePushSubscription({
        ...VALID_SUBSCRIPTION,
        endpoint: "http://push.example.test/private-token",
      })).toThrow("provider is not allowed");
  });

  it("stores only a SHA-256 endpoint lookup and encrypted subscription", async () => {
    process.env.WORSHIP_WEB_PUSH_ALLOWED_HOSTS = "push.example.test";
    process.env.WORSHIP_ENCRYPTION_KEY_V1 =
      Buffer.alloc(32, 4).toString("base64");
    const db = new CaptureDb();
    setPartnerDbForTests(db);

    await saveWorshipPushSubscription("usr_member", VALID_SUBSCRIPTION);

    expect(db.lastQuery).toContain("worship_push_subscriptions");
    expect(db.lastParams[2]).toEqual(
      worshipPushEndpointHash(VALID_SUBSCRIPTION.endpoint),
    );
    const storedCiphertext = Buffer.from(db.lastParams[3] as Uint8Array);
    expect(storedCiphertext.toString("utf8")).not.toContain(
      "private-endpoint-token",
    );
    expect(db.lastParams).not.toContain(VALID_SUBSCRIPTION.endpoint);
  });

  it("sends a lock-screen payload with no duty or member details", () => {
    const payload = JSON.parse(genericWorshipPushPayload());
    expect(payload).toEqual({ tag: "lv-zion-update" });
    expect(genericWorshipPushPayload()).not.toMatch(
      /assignment|member|department|service|song/i,
    );
  });

  it("revokes gone subscriptions and bounds transient retry delays", () => {
    expect(worshipPushFailureDisposition({ statusCode: 410 })).toEqual({
      revoke: true,
      code: "subscription_410",
    });
    expect(worshipPushFailureDisposition({ statusCode: 429 })).toEqual({
      revoke: false,
      code: "provider_429",
    });
    expect(worshipPushRetryDelayMs(1)).toBe(60_000);
    expect(worshipPushRetryDelayMs(99)).toBe(2 * 60 * 60_000);
  });
});
