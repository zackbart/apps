// Release: 2026-08-07-delivery-downloads
// Read the Bible service worker. The installed shell is one atomic build: its
// HTML and hashed assets switch together when a fully precached worker takes
// over. Reader data and fonts have independent schema lifetimes: reading data
// is owned by the page's date- and profile-scoped snapshot store, while fonts
// persist across shell releases by their content-hashed URLs.
// The post-build manifest step replaces this token with a digest of every file
// in the shell precache. A waiting worker therefore installs into its own cache
// and cannot mix a new release into the active worker's shell.
const SHELL_CACHE = "shell-__SHELL_VERSION__";
const SHELL_VERSION = SHELL_CACHE.slice("shell-".length);
const READING_CACHE = "reading-data-v2";
const FONT_CACHE = "fonts-v1";
const OFFLINE_AUDIO_CACHE = "audio-offline-v1";
const OFFLINE_AUDIO_ASSET_VERSION = "__AUDIO_ASSET_VERSION__";
const KNOWN_CACHES = new Set([SHELL_CACHE, READING_CACHE, FONT_CACHE, OFFLINE_AUDIO_CACHE]);
const SHELL_PAGES = new Set(["/", "/about", "/preferences"]);
const LEGACY_PAGE_REDIRECTS = new Map([["/plan", "/about"]]);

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

function cachedPageBuildVersion(html) {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const name = tag.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if ((name?.[1] ?? name?.[2]) !== "read-the-bible-build") continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    return content?.[1] ?? content?.[2] ?? null;
  }
  return null;
}

async function installShell() {
  try {
    const cache = await caches.open(SHELL_CACHE);
    // A browser HTTP-cache entry can outlive a transient split deploy. Force
    // revalidation, then use each shell page's injected build marker to prove
    // that all cached HTML came from the same release as this worker.
    const requests = PRECACHE_URLS.map((url) => new Request(
      new URL(url, self.location.origin),
      { cache: "reload" },
    ));
    await cache.addAll(requests);

    for (const pathname of SHELL_PAGES) {
      const page = await cache.match(new Request(new URL(pathname, self.location.origin)));
      const foundVersion = page ? cachedPageBuildVersion(await page.text()) : null;
      if (foundVersion !== SHELL_VERSION) {
        throw new Error(
          `Shell build mismatch for ${pathname}: expected ${SHELL_VERSION}, found ${foundVersion ?? "missing"}`,
        );
      }
    }

    // Run the one-time old-shell migration while this worker is still
    // installing. Quota/copy failure therefore rejects installation and
    // leaves the prior active worker and its shell cache authoritative.
    await migrateCurrentFontsFromOldShells();
    await addMissing(FONT_CACHE, CORE_FONT_URLS);
  } catch (error) {
    // Never leave an incomplete or cross-release cache under this worker's
    // cache name. A later browser retry starts from a clean shell.
    await caches.delete(SHELL_CACHE);
    throw error;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(installShell());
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
  if (event.data?.type === "offline-audio-capability") {
    event.ports?.[0]?.postMessage({
      type: "offline-audio-capability",
      schema: 1,
      assetVersion: OFFLINE_AUDIO_ASSET_VERSION,
    });
    return;
  }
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

function offlineAudioPath(pathname) {
  const escapedVersion = OFFLINE_AUDIO_ASSET_VERSION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^/api/audio/${escapedVersion}/(?:bsb|csb|esv|nasb|niv)/[0-9A-Z]{3}/\\d{3}\\.mp3$`).test(pathname);
}

function offlineByteRange(value, size) {
  const match = value.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2]) || size <= 0) return null;
  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  const requestedEnd = rawEnd ? Number(rawEnd) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd)
    || start >= size || requestedEnd < start) return null;
  return { start, end: Math.min(requestedEnd, size - 1) };
}

function offlineRangeFailure(headers, size) {
  headers.set("content-range", `bytes */${size}`);
  headers.set("content-length", "0");
  return new Response(null, { status: 416, headers });
}

async function offlineAudioResponse(request) {
  const key = new Request(request.url, { method: "GET" });
  // CacheStorage.match can name a cache without creating it. A normal online
  // play or a size-only HEAD probe must not manufacture an empty "download".
  const cached = await caches.match(key, { cacheName: OFFLINE_AUDIO_CACHE });
  if (!cached) return null;

  const headers = new Headers(cached.headers);
  headers.set("accept-ranges", "bytes");
  headers.delete("content-range");
  const declaredSize = Number(headers.get("content-length"));
  if (!Number.isSafeInteger(declaredSize) || declaredSize <= 0) return null;
  headers.set("content-length", String(declaredSize));

  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  const rangeHeader = request.headers.get("range");
  if (!rangeHeader || rangeHeader.includes(",")) {
    // This cache synthesizes one range. A valid multi-range would require a
    // multipart body, so ignore it and return the full representation just as
    // the Worker/R2 fallback does.
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
  }

  const ifRange = request.headers.get("if-range");
  if (ifRange) {
    const etag = headers.get("etag");
    const modified = headers.get("last-modified");
    if (ifRange !== etag && ifRange !== modified) {
      return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
    }
  }

  const range = offlineByteRange(rangeHeader, declaredSize);
  if (!range) return offlineRangeFailure(headers, declaredSize);
  const bytes = await cached.arrayBuffer();
  // A truncated or externally modified Cache entry is not a representation we
  // can safely range. Fall through to the network while one still exists.
  if (bytes.byteLength !== declaredSize) return null;
  const body = bytes.slice(range.start, range.end + 1);
  headers.set("content-range", `bytes ${range.start}-${range.end}/${declaredSize}`);
  headers.set("content-length", String(body.byteLength));
  return new Response(body, { status: 206, headers });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" && request.method !== "HEAD") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (offlineAudioPath(url.pathname)) {
    event.respondWith((async () => await offlineAudioResponse(request) ?? fetch(request))());
  } else if (request.method === "GET" && request.mode === "navigate") {
    const redirect = LEGACY_PAGE_REDIRECTS.get(url.pathname);
    if (redirect) {
      event.respondWith(Promise.resolve(Response.redirect(new URL(redirect, self.location.origin), 302)));
      return;
    }
    // Only static application pages are shell routes. Identity, reset, preview,
    // and unknown navigations must reach the Worker and must never fall back to
    // a cached page carrying the previous reader's local state.
    if (SHELL_PAGES.has(url.pathname)) {
      event.respondWith(cacheFirst(SHELL_CACHE, new Request(new URL(url.pathname, self.location.origin))));
    }
  } else if (request.method === "GET" && FONT_URL_SET.has(url.pathname)) {
    // Canonicalize the key so query strings cannot create entries that evade
    // the next activation's complete-manifest garbage collection.
    event.respondWith(cacheFirst(FONT_CACHE, new Request(new URL(url.pathname, self.location.origin))));
  } else if (request.method === "GET" && (
    url.pathname.startsWith("/_astro/")
    || url.pathname.startsWith("/icons/")
    || url.pathname === "/manifest.webmanifest"
    || url.pathname === "/favicon.svg"
  )) {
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
    body: payload.body || "Today’s reading is waiting.",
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
