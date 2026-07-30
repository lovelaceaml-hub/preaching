const SAFE_DESTINATION = "/worship";
const OFFLINE_CACHE = "lv-zion-offline-v1";
const OFFLINE_URL = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(OFFLINE_CACHE).then((cache) =>
      cache.addAll([OFFLINE_URL, "/icon-192.png"]),
    ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("lv-zion-offline-") && name !== OFFLINE_CACHE)
            .map((name) => caches.delete(name)),
        ),
      ),
    ]),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(async () =>
      (await caches.match(OFFLINE_URL)) || Response.error(),
    ),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const tag =
    typeof data.tag === "string" && /^[a-z0-9:_-]{1,100}$/i.test(data.tag)
      ? data.tag
      : "lv-zion-update";
  event.waitUntil(
    self.registration.showNotification("LV Zion update", {
      body: "Open LV Zion to see the latest details.",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag,
      renotify: false,
      data: { url: SAFE_DESTINATION },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        for (const client of windows) {
          if (new URL(client.url).origin === self.location.origin) {
            client.navigate(SAFE_DESTINATION);
            return client.focus();
          }
        }
        return self.clients.openWindow(SAFE_DESTINATION);
      }),
  );
});
