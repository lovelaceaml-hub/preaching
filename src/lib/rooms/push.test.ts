import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "@/lib/partner/db";

vi.mock("web-push", () => ({
  default: { sendNotification: vi.fn() },
}));

import webPush from "web-push";

import {
  genericRoomsPushPayload,
  setRoomsPushSenderForTests,
} from "./notifications";
import {
  revokeRoomsPushSubscription,
  saveRoomsPushSubscription,
  sendRoomsPushAttempt,
  roomsPushSubscriptionStatus,
} from "./push";

const SUBSCRIPTION = {
  endpoint: "https://push.example.test/rooms-device-token",
  expirationTime: null,
  keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
};

class PushDb implements PartnerSql {
  readonly dialect = "postgres" as const;
  rows: Array<Record<string, unknown>> = [];
  statusRow: Record<string, unknown> | undefined;
  queries: Array<{ query: string; params: unknown[] }> = [];

  async all<T extends Record<string, unknown>>(query: string): Promise<T[]> {
    if (query.includes("FROM rooms_push_subscriptions")) return this.rows as T[];
    return [];
  }

  async get<T extends Record<string, unknown>>(query: string): Promise<T | undefined> {
    if (query.includes("partner_schema_migrations")) return { version: 1042 } as unknown as T;
    if (query.includes("FROM rooms_push_subscriptions")) return this.statusRow as T | undefined;
    return undefined;
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.queries.push({ query, params });
    return { changes: 1 };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    return work(this);
  }
}

afterEach(() => {
  setPartnerDbForTests(null);
  setRoomsPushSenderForTests(null);
  vi.clearAllMocks();
  delete process.env.WORSHIP_ENCRYPTION_KEY_V1;
  delete process.env.WORSHIP_WEB_PUSH_ALLOWED_HOSTS;
  delete process.env.WORSHIP_WEB_PUSH_VAPID_PUBLIC_KEY;
  delete process.env.WORSHIP_WEB_PUSH_VAPID_PRIVATE_KEY;
  delete process.env.WORSHIP_WEB_PUSH_SUBJECT;
});

function configurePush(): void {
  process.env.WORSHIP_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 8).toString("base64");
  process.env.WORSHIP_WEB_PUSH_ALLOWED_HOSTS = "push.example.test";
  process.env.WORSHIP_WEB_PUSH_VAPID_PUBLIC_KEY = "A".repeat(50);
  process.env.WORSHIP_WEB_PUSH_VAPID_PRIVATE_KEY = "B".repeat(50);
  process.env.WORSHIP_WEB_PUSH_SUBJECT = "mailto:rooms@example.test";
}

describe("Study Rooms push transport", () => {
  it("keeps service-worker notification destinations module-allowlisted", () => {
    const serviceWorker = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");
    expect(serviceWorker).toContain('const SAFE_DESTINATIONS = Object.freeze({ worship: "/worship", rooms: "/rooms" });');
    expect(serviceWorker).toContain('data.module === "rooms"');
    expect(serviceWorker).not.toContain("data.url");
    expect(serviceWorker).not.toContain("data.destination");
    expect(serviceWorker).toMatch(/event\.notification\?\.data\?\.url === SAFE_DESTINATIONS\.rooms/);
    expect(serviceWorker).toMatch(/client\.navigate\(destination\)/);
    expect(serviceWorker).toMatch(/openWindow\(destination\)/);
  });

  it("stores module-scoped consent without exposing endpoint or lock-screen details", async () => {
    configurePush();
    const db = new PushDb();
    setPartnerDbForTests(db);

    await saveRoomsPushSubscription("usr_rooms", SUBSCRIPTION, db);
    const insert = db.queries.find(({ query }) => query.includes("rooms_push_subscriptions"));
    expect(insert).toBeDefined();
    expect(insert!.params).not.toContain(SUBSCRIPTION.endpoint);
    expect(Buffer.from(insert!.params[3] as Uint8Array).toString("utf8")).not.toContain("rooms-device-token");

    await revokeRoomsPushSubscription("usr_rooms", SUBSCRIPTION.endpoint, db);
    const revoke = db.queries.find(({ query }) => query.includes("SET revoked_at"));
    expect(revoke?.query).toContain("rooms_push_subscriptions");
    expect(db.queries.some(({ query }) => query.includes("worship_push_subscriptions"))).toBe(false);

    const payload = JSON.parse(genericRoomsPushPayload());
    expect(payload).toEqual({ tag: "lv-zion-update", module: "rooms" });
    expect(genericRoomsPushPayload()).not.toMatch(/name|email|phone|purpose|room-device-token/i);
  });

  it("revokes only the Rooms subscription after a dead provider response", async () => {
    configurePush();
    const db = new PushDb();
    setPartnerDbForTests(db);
    await saveRoomsPushSubscription("usr_rooms", SUBSCRIPTION, db);
    const insert = db.queries.find(({ query }) => query.includes("rooms_push_subscriptions"));
    db.rows = [{
      id: "rps_test",
      endpoint_hash: insert!.params[2],
      encrypted_subscription: insert!.params[3],
      encryption_iv: insert!.params[4],
      encryption_auth_tag: insert!.params[5],
      encryption_key_version: insert!.params[6],
      revoked_at: null,
    }];
    vi.mocked(webPush.sendNotification).mockRejectedValueOnce({ statusCode: 410 });

    await expect(sendRoomsPushAttempt({
      notificationId: "rntf_test",
      userId: "usr_rooms",
      kind: "waitlist_offer",
      lastMinute: false,
    })).rejects.toMatchObject({ statusCode: 410 });
    expect(db.queries.some(({ query }) => query.includes("UPDATE rooms_push_subscriptions") && query.includes("revoked_at"))).toBe(true);
    expect(db.queries.some(({ query }) => query.includes("worship_push_subscriptions"))).toBe(false);
    expect(webPush.sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: SUBSCRIPTION.endpoint }),
      JSON.stringify({ tag: "lv-zion-update", module: "rooms" }),
      expect.objectContaining({ TTL: 24 * 60 * 60 }),
    );
  });

  it("reports Rooms consent independently from the browser-wide subscription", async () => {
    configurePush();
    const db = new PushDb();
    setPartnerDbForTests(db);
    await saveRoomsPushSubscription("usr_rooms", SUBSCRIPTION, db);
    const insert = db.queries.find(({ query }) => query.includes("rooms_push_subscriptions"));
    db.statusRow = { id: "rps_status" };
    await expect(roomsPushSubscriptionStatus("usr_rooms", SUBSCRIPTION.endpoint, db)).resolves.toEqual({ subscribed: true });
    db.statusRow = undefined;
    await expect(roomsPushSubscriptionStatus("usr_rooms", SUBSCRIPTION.endpoint, db)).resolves.toEqual({ subscribed: false });
    expect(db.queries.some(({ query }) => query.includes("worship_push_subscriptions"))).toBe(false);
    expect(insert?.params).toBeDefined();
  });
});
