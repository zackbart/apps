// Read the Bible service worker. The installed shell is one atomic build: its
// HTML and hashed assets switch together when a fully precached worker takes
// over. Reader data and fonts have independent schema lifetimes: reading data
// is owned by the page's date- and profile-scoped snapshot store, while fonts
// persist across shell releases by their content-hashed URLs.
// The post-build manifest step replaces this token with a digest of every file
// in the shell precache. A waiting worker therefore installs into its own cache
// and cannot mix a new release into the active worker's shell.
const SHELL_CACHE = "shell-__SHELL_VERSION__";
const READING_CACHE = "reading-data-v1";
const FONT_CACHE = "fonts-v1";
const KNOWN_CACHES = new Set([SHELL_CACHE, READING_CACHE, FONT_CACHE]);
const SHELL_PAGES = new Set(["/", "/about", "/preferences"]);

// A post-build step replaces this array in dist/sw.js with the complete set of
// emitted JS/CSS and metadata needed for first paint. Fonts are deliberately
// separate so a normal shell activation cannot discard a reader's chosen face.
// Keeping valid source fallbacks makes local/static analysis deterministic.
const PRECACHE_URLS = /* __PRECACHE_MANIFEST__ */ [
  "/", "/about", "/preferences", "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-monochrome-512.png",
];
// Lexend supplies the interface and Crimson Pro is the default reading face;
// only those critical fonts block installation. Every emitted font is listed
// in FONT_URLS so optional faces can be cached on demand and bounded later.
const CORE_FONT_URLS = /* __CORE_FONT_MANIFEST__ */ [];
const FONT_URLS = /* __FONT_MANIFEST__ */ [];
const FONT_URL_SET = new Set(FONT_URLS);
const FONT_PREFIXES = {
  "lexend": "/_astro/lexend-",
  "crimson-pro": "/_astro/crimson-pro-",
  "lora": "/_astro/lora-",
  "eb-garamond": "/_astro/eb-garamond-",
  "cardo": "/_astro/cardo-",
};

async function addMissing(cacheName, urls) {
  const cache = await caches.open(cacheName);
  const missing = [];
  for (const url of urls) {
    if (!await cache.match(url)) missing.push(url);
  }
  if (missing.length > 0) await cache.addAll(missing);
}

async function migrateCurrentFontsFromOldShells() {
  const keys = await caches.keys();
  const oldShells = keys.filter((key) => key.startsWith("shell-") && key !== SHELL_CACHE);
  const fontCache = await caches.open(FONT_CACHE);
  for (const url of FONT_URLS) {
    if (await fontCache.match(url)) continue;
    for (const oldShell of oldShells) {
      const response = await (await caches.open(oldShell)).match(url);
      if (!response) continue;
      await fontCache.put(url, response);
      break;
    }
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)),
      (async () => {
        // Run the one-time old-shell migration while this worker is still
        // installing. Quota/copy failure therefore rejects installation and
        // leaves the prior active worker and its shell cache authoritative.
        await migrateCurrentFontsFromOldShells();
        await addMissing(FONT_CACHE, CORE_FONT_URLS);
      })(),
    ]),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const fontCache = await caches.open(FONT_CACHE);
    const currentFonts = new Set(FONT_URLS.map((url) => new URL(url, self.location.origin).href));
    const cachedFonts = await fontCache.keys();
    await Promise.all(cachedFonts
      .filter((request) => !currentFonts.has(request.url))
      .map((request) => fontCache.delete(request)));

    await Promise.all(keys.filter((key) => !KNOWN_CACHES.has(key)).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-font") return;
  const prefix = FONT_PREFIXES[event.data.font];
  if (typeof prefix !== "string") return;
  const urls = FONT_URLS.filter((url) => url.startsWith(prefix));
  // A first-visit font preview can beat service-worker control and land only
  // in the HTTP cache. Persist the applied preference once registration is
  // ready; a failed optional fetch affects this message event, never install.
  event.waitUntil(addMissing(FONT_CACHE, urls));
});

async function cacheFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    try { await cache.put(request, response.clone()); } catch { /* storage is best effort */ }
  }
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
      event.respondWith(cacheFirst(SHELL_CACHE, new Request(new URL(url.pathname, self.location.origin))));
    }
  } else if (FONT_URL_SET.has(url.pathname)) {
    // Canonicalize the key so query strings cannot create entries that evade
    // the next activation's complete-manifest garbage collection.
    event.respondWith(cacheFirst(FONT_CACHE, new Request(new URL(url.pathname, self.location.origin))));
  } else if (
    url.pathname.startsWith("/_astro/")
    || url.pathname.startsWith("/icons/")
    || url.pathname === "/manifest.webmanifest"
    || url.pathname === "/favicon.svg"
  ) {
    event.respondWith(cacheFirst(SHELL_CACHE, request));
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
