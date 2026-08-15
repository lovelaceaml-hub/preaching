const SAFE_DESTINATIONS = Object.freeze({ worship: "/worship", rooms: "/rooms" });
// Bump this whenever the cached assets or offline page change.
const VERSION = "2026-08-10-worship-a";
const OFFLINE_CACHE_PREFIX = "lv-zion-offline-";
const OFFLINE_CACHE = `${OFFLINE_CACHE_PREFIX}${VERSION}`;
const OFFLINE_URL = "/offline";

const STATIC_CACHE_PREFIX = "preaching-companion-public-static-";
const STATIC_CACHE = `${STATIC_CACHE_PREFIX}${VERSION}`;
const PUBLIC_ICON_PATHS = [
  "/app-icon.svg",
  "/app-icon-maskable.svg",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
];
const PUBLIC_ICON_SET = new Set(PUBLIC_ICON_PATHS);

function isPublicStaticRequest(request) {
  if (request.method !== "GET") return false;
  // Navigations belong to the offline handler below; keep the two predicates disjoint.
  if (request.mode === "navigate") return false;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;

  return (
    PUBLIC_ICON_SET.has(url.pathname) ||
    url.pathname.startsWith("/_next/static/")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .open(OFFLINE_CACHE)
        .then((cache) => cache.addAll([OFFLINE_URL, "/icon-192.png"])),
      caches
        .open(STATIC_CACHE)
        .then((cache) => cache.addAll(PUBLIC_ICON_PATHS)),
    ]).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter(
              (name) =>
                (name.startsWith(OFFLINE_CACHE_PREFIX) &&
                  name !== OFFLINE_CACHE) ||
                (name.startsWith(STATIC_CACHE_PREFIX) &&
                  name !== STATIC_CACHE),
            )
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// Offline fallback for page navigations.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(async () =>
      (await caches.match(OFFLINE_URL)) ||
      new Response(
        `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>You're offline</title>
  </head>
  <body>
    <main>
      <h1>You're offline</h1>
      <p>Reconnect to the internet and try again.</p>
    </main>
  </body>
</html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      ),
    ),
  );
});

// Cache-first for public static assets only (never navigations, never private data).
self.addEventListener("fetch", (event) => {
  if (!isPublicStaticRequest(event.request)) return;

  event.respondWith(
    caches.open(STATIC_CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) return cached;

      const response = await fetch(event.request);
      if (response.ok) {
        await cache.put(event.request, response.clone());
      }
      return response;
    }),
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
  const destination = data.module === "rooms"
    ? SAFE_DESTINATIONS.rooms
    : SAFE_DESTINATIONS.worship;
  event.waitUntil(
    self.registration.showNotification("LV Zion update", {
      body: "Open LV Zion to see the latest details.",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag,
      renotify: false,
      data: { url: destination },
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
            const destination = event.notification?.data?.url === SAFE_DESTINATIONS.rooms
              ? SAFE_DESTINATIONS.rooms
              : SAFE_DESTINATIONS.worship;
            client.navigate(destination);
            return client.focus();
          }
        }
        const destination = event.notification?.data?.url === SAFE_DESTINATIONS.rooms
          ? SAFE_DESTINATIONS.rooms
          : SAFE_DESTINATIONS.worship;
        return self.clients.openWindow(destination);
      }),
  );
});
