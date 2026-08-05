// Read the Bible service worker. The installed shell is one atomic build: its
// HTML and hashed assets switch together when a fully precached worker takes
// over. Reader data has an independent schema/lifetime and is owned by the
// page's date- and profile-scoped snapshot store.
// The post-build manifest step replaces this token with a digest of every
// precached file. A waiting worker therefore installs into its own cache and
// cannot mix a new release into the active worker's shell.
const SHELL_CACHE = "shell-__SHELL_VERSION__";
const READING_CACHE = "reading-data-v1";
const KNOWN_CACHES = new Set([SHELL_CACHE, READING_CACHE]);
const SHELL_PAGES = new Set(["/", "/about", "/preferences"]);

// A post-build step replaces this array in dist/sw.js with the complete set of
// emitted JS/CSS plus the fonts and metadata needed for first paint. Keeping a
// valid source fallback makes local/static analysis deterministic.
const PRECACHE_URLS = /* __PRECACHE_MANIFEST__ */ [
  "/", "/about", "/preferences", "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-monochrome-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !KNOWN_CACHES.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // Only static application pages are shell routes. Identity, reset, preview,
    // and unknown navigations must reach the Worker and must never fall back to
    // a cached page carrying the previous reader's local state.
    if (SHELL_PAGES.has(url.pathname)) {
      event.respondWith(cacheFirst(new Request(new URL(url.pathname, self.location.origin))));
    }
  } else if (
    url.pathname.startsWith("/_astro/")
    || url.pathname.startsWith("/icons/")
    || url.pathname === "/manifest.webmanifest"
    || url.pathname === "/favicon.svg"
  ) {
    event.respondWith(cacheFirst(request));
  }
  // Personalized APIs and every mutation always go to the network. Their
  // explicit on-device snapshots are namespaced and validated in page code.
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
