// Read the Bible service worker.
// Strategy: hashed assets are cache-first (immutable), pages and API are
// network-first with cache fallback so the last loaded reading works offline.
const VERSION = "v18";
const STATIC_CACHE = `static-${VERSION}`;
const PAGE_CACHE = `pages-${VERSION}`;
const API_CACHE = `api-${VERSION}`;
const KNOWN_CACHES = new Set([STATIC_CACHE, PAGE_CACHE, API_CACHE]);

const OFFLINE_APIS = new Set(["/api/bootstrap", "/api/readings", "/api/profile"]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(PAGE_CACHE)
      .then((cache) => cache.addAll(["/", "/about", "/preferences"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !KNOWN_CACHES.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request) || (fallbackUrl && await cache.match(fallbackUrl));
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_astro/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
  } else if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, PAGE_CACHE, "/"));
  } else if (OFFLINE_APIS.has(url.pathname) && !url.search) {
    // Only the reader's own reading is kept for offline. The walkthrough asks
    // for a named translation to preview it (/api/readings?translation=…), and
    // eight of those in the cache would be eight copies of a day nobody chose.
    event.respondWith(networkFirst(request, API_CACHE));
  }
  // Everything else (previews, /r/ links, POST/PUT) goes straight to the network.
});

// The daily reminder. The payload is written by the Worker's cron, but a push
// service is allowed to wake us with nothing at all, so every field falls back
// and a notification is always shown — browsers revoke permission from a
// service worker that takes a push silently.
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  event.waitUntil(self.registration.showNotification(payload.title || "Today’s reading is ready", {
    body: payload.body || "Ten chapters are waiting.",
    icon: "/icons/icon-192.png",
    // Android alpha-masks the badge — it keeps the shape and throws the color
    // away — so the badge has to be the transparent-ground monochrome mark.
    // The opaque 192 would mask to a solid blob.
    badge: "/icons/icon-monochrome-512.png",
    // One tag for the daily reminder, so a day that fires twice replaces
    // itself rather than stacking up on the lock screen.
    tag: payload.tag || "daily-reading",
    renotify: true,
    data: { url: payload.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  event.waitUntil((async () => {
    // Prefer the window the reader already has open — on iOS the home-screen
    // app is a single window, and opening a second one loses their place.
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== target.origin) continue;
      await client.focus();
      if (client.url !== target.href && "navigate" in client) await client.navigate(target.href);
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});
