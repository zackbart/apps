import {
  FALLBACK_TIME_ZONE,
  type Bootstrap,
  type BootstrapProfile,
  type ReadingsPayload,
} from "./shared";
import { sendReadingReadyTelemetry, type ReadingSource } from "./rum";

const CACHE_NAME = "reading-data-v1";
const TIME_ZONE_KEY = "read-the-bible-time-zone";
export const CACHE_SCOPE_KEY = "read-the-bible-cache-scope";
const SNAPSHOT_PREFIX = "/__read-the-bible/reading/";
const MAX_SNAPSHOTS = 3;

const newScope = (): string => {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random()}`; }
};
let ephemeralScope = newScope();

export const readingCacheScope = (): string => {
  try {
    const existing = localStorage.getItem(CACHE_SCOPE_KEY);
    if (existing) return existing;
    const created = newScope();
    localStorage.setItem(CACHE_SCOPE_KEY, created);
    return created;
  } catch {
    // Private modes that deny localStorage also tend to deny Cache Storage.
    // A stable in-page fallback still prevents unrelated URL collisions.
    return ephemeralScope;
  }
};

const snapshotUrl = (scope: string, date: string): string =>
  `${location.origin}${SNAPSHOT_PREFIX}${encodeURIComponent(scope)}/${date}`;

export const dateInTimeZone = (timeZone: string, value = new Date()): string => {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return dateInTimeZone(FALLBACK_TIME_ZONE, value);
  }
};

export const addDays = (date: string, amount: number): string => {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10);
};

const savedTimeZone = (): string => {
  try {
    return localStorage.getItem(TIME_ZONE_KEY) || FALLBACK_TIME_ZONE;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
};

const rememberTimeZone = (timeZone: string): void => {
  try { localStorage.setItem(TIME_ZONE_KEY, timeZone); } catch { /* private mode */ }
};

const validSnapshot = (value: unknown, expectedDate: string): value is Bootstrap => {
  const data = value as Partial<Bootstrap> | null;
  return Boolean(
    data
    && data.date === expectedDate
    && Array.isArray(data.readings)
    && data.readings.length === 10
    && data.profile
    && typeof data.profile.timeZone === "string"
    && typeof data.profile.translationPreference === "string"
    && data.profile.translationPreference === data.translation?.id,
  );
};

const readSnapshot = async (scope: string, date: string): Promise<Bootstrap | null> => {
  if (!("caches" in globalThis)) return null;
  try {
    const response = await (await caches.open(CACHE_NAME)).match(snapshotUrl(scope, date));
    if (!response) return null;
    const data: unknown = await response.json();
    return validSnapshot(data, date) ? data : null;
  } catch {
    return null;
  }
};

export const readCachedToday = async (): Promise<Bootstrap | null> => {
  const scope = readingCacheScope();
  const date = dateInTimeZone(savedTimeZone());
  const data = await readSnapshot(scope, date);
  // A profile restored in another tab retires this generation. Do not render
  // a snapshot that happened to finish opening after that rotation.
  if (readingCacheScope() !== scope) return null;
  return data && dateInTimeZone(data.profile.timeZone) === date ? data : null;
};

const pruneSnapshots = async (cache: Cache): Promise<void> => {
  const entries = (await cache.keys())
    .filter((request) => new URL(request.url).pathname.startsWith(SNAPSHOT_PREFIX))
    .sort((a, b) => b.url.localeCompare(a.url));
  await Promise.all(entries.slice(MAX_SNAPSHOTS).map((request) => cache.delete(request)));
};

export const writeReadingSnapshot = async (
  data: Bootstrap,
  expectedScope = readingCacheScope(),
): Promise<void> => {
  if (!("caches" in globalThis) || !validSnapshot(data, data.date)) return;
  // A profile restore in another tab can rotate the scope while this request
  // is in flight. Never let the old reader win that race and repopulate data.
  if (readingCacheScope() !== expectedScope) return;
  rememberTimeZone(data.profile.timeZone);
  try {
    const cache = await caches.open(CACHE_NAME);
    if (readingCacheScope() !== expectedScope) return;
    await cache.put(snapshotUrl(expectedScope, data.date), new Response(JSON.stringify(data), {
      headers: { "content-type": "application/json; charset=utf-8" },
    }));
    await pruneSnapshots(cache);
  } catch {
    // Storage can be unavailable or evicted. The online path remains complete.
  }
};

const clearScopeSnapshots = async (scope: string): Promise<void> => {
  if (!("caches" in globalThis)) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const prefix = `${SNAPSHOT_PREFIX}${encodeURIComponent(scope)}/`;
    const entries = (await cache.keys()).filter((request) => new URL(request.url).pathname.startsWith(prefix));
    await Promise.all(entries.map((request) => cache.delete(request)));
  } catch { /* best effort */ }
};

const forgetTimeZone = (): void => {
  try { localStorage.removeItem(TIME_ZONE_KEY); } catch { /* private mode */ }
};

export const clearReadingSnapshots = async (keepTimeZone = false): Promise<void> => {
  await clearScopeSnapshots(readingCacheScope());
  if (!keepTimeZone) {
    forgetTimeZone();
  }
};

export const invalidateReadingSnapshots = async (keepTimeZone = false): Promise<string> => {
  const previousScope = readingCacheScope();
  const scope = newScope();
  ephemeralScope = scope;
  try { localStorage.setItem(CACHE_SCOPE_KEY, scope); } catch { /* private mode */ }
  // Only retire the previous generation. Deleting the shared cache after
  // publishing the new scope could erase a fresh snapshot written by a tab
  // that observed the storage event and reloaded quickly.
  await clearScopeSnapshots(previousScope);
  if (!keepTimeZone) forgetTimeZone();
  return scope;
};

export const rotateReadingCacheScope = (): Promise<string> => invalidateReadingSnapshots(false);

export const snapshotWithProfile = (
  readings: ReadingsPayload,
  profile: BootstrapProfile,
): Bootstrap => ({ ...readings, profile });

export const prefetchTomorrow = (current: Bootstrap): void => {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (!navigator.onLine || connection?.saveData) return;
  const scope = readingCacheScope();
  const tomorrow = addDays(current.date, 1);
  setTimeout(() => {
    void (async () => {
      try {
        // A preference or identity change may rotate the generation between
        // scheduling this background work and running it.
        if (readingCacheScope() !== scope) return;
        const cached = await readSnapshot(scope, tomorrow);
        if (readingCacheScope() !== scope) return;
        if (
          cached?.profile.translationPreference === current.profile.translationPreference
          && cached.translation.id === current.translation.id
        ) return;
        const response = await fetch(`/api/readings?date=${encodeURIComponent(tomorrow)}`);
        if (!response.ok) return;
        const readings = await response.json() as ReadingsPayload;
        if (readings.date !== tomorrow) return;
        await writeReadingSnapshot(snapshotWithProfile(readings, current.profile), scope);
      } catch {
        // Tomorrow is an optimization; today's reading is already complete.
      }
    })();
  }, 0);
};

export const markReadingReady = (source: ReadingSource): void => {
  document.documentElement.dataset.readingSource = source;
  let durationMs = performance.now();
  try {
    performance.mark("reading-ready");
    const measurement = performance.measure("navigation-to-reading", { start: 0, end: "reading-ready" });
    durationMs = measurement.duration;
  } catch { /* older engines */ }
  sendReadingReadyTelemetry(source, durationMs);
};
