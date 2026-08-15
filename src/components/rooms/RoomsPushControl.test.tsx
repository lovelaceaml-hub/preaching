// @vitest-environment jsdom
import { webcrypto } from "node:crypto";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { RoomsPushControl } from "./RoomsPushControl";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
}
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const endpoint = "https://push.example.test/device-token";
const subscription = {
  endpoint,
  toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) } }),
};

let root: Root | null = null;
let container: HTMLDivElement;

async function settle(): Promise<void> {
  await act(async () => {
    for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  window.localStorage.clear();
  Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
  Object.defineProperty(window, "Notification", { configurable: true, value: { permission: "granted", requestPermission: vi.fn(async () => "granted") } });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn(async () => ({ pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(async () => subscription),
      } })),
      register: vi.fn(async () => ({ pushManager: {
        getSubscription: vi.fn(async () => subscription),
        subscribe: vi.fn(async () => subscription),
      } })),
    },
  });
});

afterEach(async () => {
  if (root) {
    const current = root;
    await act(async () => current.unmount());
    root = null;
  }
  container.remove();
  vi.restoreAllMocks();
});

test("push consent uses authenticated idempotent body calls and revokes Rooms only", async () => {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  let subscribed = false;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    calls.push({ path, init });
    const body = init.body ? JSON.parse(String(init.body)) as { action?: string } : {};
    if (path === "/api/rooms/push/config") return new Response(JSON.stringify({ publicKey: "A".repeat(50) }), { status: 200 });
    if (body.action === "status") return new Response(JSON.stringify({ subscribed }), { status: 200 });
    if (init.method === "POST") { subscribed = true; return new Response(JSON.stringify({ subscribed: true }), { status: 200 }); }
    subscribed = false;
    return new Response(JSON.stringify({ unsubscribed: true }), { status: 200 });
  }));

  await act(async () => {
    root = createRoot(container);
    root.render(<RoomsPushControl />);
  });
  await settle();
  const enable = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Turn on Rooms alerts"));
  expect(enable).toBeDefined();
  await act(async () => enable!.click());
  await settle();
  await act(async () => {
    await vi.waitFor(() => {
      expect(calls.some((call) => call.path === "/api/rooms/push/subscriptions" && call.init.method === "POST" && !String(call.init.body).includes('"action":"status"'))).toBe(true);
    }, { timeout: 5_000 });
  });
  const save = calls.find((call) => call.path === "/api/rooms/push/subscriptions" && call.init.method === "POST" && !String(call.init.body).includes('"action":"status"'));
  expect(save).toBeDefined();
  expect(new Headers(save!.init.headers).get("Idempotency-Key")).toBeTruthy();

  vi.mocked(navigator.serviceWorker.getRegistration).mockResolvedValue({ pushManager: {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async () => subscription),
  } } as unknown as ServiceWorkerRegistration);
  const disable = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes("Turn off Rooms alerts"));
  expect(disable).toBeDefined();
  await act(async () => disable!.click());
  await settle();
  await act(async () => {
    await vi.waitFor(() => {
      expect(calls.some((call) => call.path === "/api/rooms/push/subscriptions" && call.init.method === "DELETE")).toBe(true);
    }, { timeout: 5_000 });
  });
  const revoke = calls.find((call) => call.path === "/api/rooms/push/subscriptions" && call.init.method === "DELETE");
  expect(revoke).toBeDefined();
  expect(new Headers(revoke!.init.headers).get("Idempotency-Key")).toBeTruthy();
  expect(String(revoke!.init.body)).toContain(endpoint);
  expect(String(revoke!.init.body)).not.toContain("purpose");
});
