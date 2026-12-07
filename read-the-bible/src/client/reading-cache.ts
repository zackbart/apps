import {
  FALLBACK_TIME_ZONE,
  type Bootstrap,
  type BootstrapProfile,
  type ReadingsPayload,
} from "./shared";
import { sendReadingReadyTelemetry, type ReadingSource } from "./rum";
import { planById } from "../plan";

const CACHE_NAME = "reading-data-v2";
const TIME_ZONE_KEY = "read-the-bible-time-zone";
const LEGACY_PLAN_STATE_KEY = "read-the-bible-plan-state";
const PLAN_STATE_PREFIX = "read-the-bible-plan-state-v2/";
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

type PlanState = { planId: string | null; revision: number };
const CONFLICT_PLAN_ID = "__revision_conflict__";

const stateFor = (data: Pick<Bootstrap, "plan" | "planRevision">): PlanState => ({
  planId: data.plan?.id ?? null,
  revision: data.planRevision,
});

const stateToken = ({ planId, revision }: PlanState): string =>
  encodeURIComponent(`${revision}:${planId ?? ""}`);

const snapshotUrl = (scope: string, data: Pick<Bootstrap, "plan" | "planRevision">, date: string): string =>
  `${location.origin}${SNAPSHOT_PREFIX}${encodeURIComponent(scope)}/${stateToken(stateFor(data))}/${date}`;

type SnapshotAddress = PlanState & { scope: string; date: string };
const snapshotAddress = (url: string): SnapshotAddress | null => {
  const path = new URL(url).pathname;
  if (!path.startsWith(SNAPSHOT_PREFIX)) return null;
  const [scopeToken, encodedState, date, ...rest] = path.slice(SNAPSHOT_PREFIX.length).split("/");
  if (!scopeToken || !encodedState || !date || rest.length > 0) return null;
  const [revisionText, ...planParts] = decodeURIComponent(encodedState).split(":");
  const revision = Number(revisionText);
  if (!Number.isInteger(revision) || revision < 0) return null;
  const planId = planParts.join(":") || null;
  return { scope: decodeURIComponent(scopeToken), planId, revision, date };
};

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

const planStateKey = (scope: string, state: PlanState): string =>
  `${PLAN_STATE_PREFIX}${encodeURIComponent(scope)}/${stateToken(state)}`;

const storedPlanStates = (scope: string): Array<{ key: string; state: PlanState }> => {
  try {
    const prefix = `${PLAN_STATE_PREFIX}${encodeURIComponent(scope)}/`;
    const states: Array<{ key: string; state: PlanState }> = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const [revisionText, ...planParts] = decodeURIComponent(key.slice(prefix.length)).split(":");
      const revision = Number(revisionText);
      if (!Number.isInteger(revision) || revision < 0) continue;
      states.push({ key, state: { revision, planId: planParts.join(":") || null } });
    }
    return states;
  } catch { return []; }
};

const savedPlanState = (scope: string): PlanState | null => {
  const states = storedPlanStates(scope);
  if (states.length === 0) return null;
  const revision = Math.max(...states.map(({ state }) => state.revision));
  const planIds = new Set(states.filter(({ state }) => state.revision === revision).map(({ state }) => state.planId));
  return { revision, planId: planIds.size === 1 ? [...planIds][0] : CONFLICT_PLAN_ID };
};

// Immutable scope/revision markers avoid a mutable localStorage pointer: a
// late old tab can add its lower marker but cannot overwrite the newer one.
// Plan revision is reader-global, so switches, ABA, and no-active state share
// one order. Equal-revision plan conflicts fail closed.
const advancePlanState = (scope: string, incoming: PlanState): boolean => {
  try {
    localStorage.setItem(planStateKey(scope, incoming), "1");
    localStorage.removeItem(LEGACY_PLAN_STATE_KEY);
    const current = savedPlanState(scope)!;
    for (const { key, state } of storedPlanStates(scope)) {
      if (state.revision < current.revision) localStorage.removeItem(key);
    }
    return current.revision === incoming.revision && current.planId === incoming.planId;
  } catch { return true; }
};

const validSnapshot = (value: unknown, expectedDate: string): value is Bootstrap => {
  const data = value as Partial<Bootstrap> | null;
  const plan = data?.plan;
  return Boolean(
    data
    && data.date === expectedDate
    && Array.isArray(data.readings)
    && data.profile
    && (plan === null || (
      typeof plan === "object"
      && typeof plan.id === "string"
      && planById(plan.id) !== undefined
    ))
    && typeof data.planRevision === "number"
    && Number.isInteger(data.planRevision)
    && data.planRevision >= 0
    && (plan === null ? data.readings.length === 0 : (
      plan?.status === "complete" || data.readings.length > 0
    ))
    && data.readings.every((reading) => plan != null
      && reading.planId === plan.id
      && typeof reading.trackId === "string"
      && Number.isInteger(reading.position))
    && typeof data.profile.timeZone === "string"
    && typeof data.profile.translationPreference === "string"
    && data.profile.translationPreference === data.translation?.id,
  );
};

const readSnapshot = async (
  scope: string,
  date: string | null,
  pacing?: "manual",
): Promise<Bootstrap | null> => {
  if (!("caches" in globalThis)) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const matches = (await cache.keys()).map((request) => ({ request, address: snapshotAddress(request.url) }))
      .filter(({ address }) => address?.scope === scope && (date === null || address.date === date))
      .sort((a, b) => b.address!.revision - a.address!.revision || b.address!.date.localeCompare(a.address!.date));
    const candidates: Bootstrap[] = [];
    for (const { request, address } of matches) {
      const response = await cache.match(request);
      if (!response) continue;
      const value: unknown = await response.json();
      if (!validSnapshot(value, address!.date)) continue;
      if (pacing && value.plan?.pacing !== pacing) continue;
      const dataState = stateFor(value);
      if (dataState.revision !== address!.revision || dataState.planId !== address!.planId) continue;
      candidates.push(value);
    }
    if (candidates.length === 0) return null;
    const revision = Math.max(...candidates.map(({ planRevision }) => planRevision));
    const newest = candidates.filter(({ planRevision }) => planRevision === revision);
    const planIds = new Set(newest.map(({ plan }) => plan?.id ?? null));
    if (planIds.size !== 1) {
      advancePlanState(scope, { planId: CONFLICT_PLAN_ID, revision });
      return null;
    }
    const selected = newest[0];
    const selectedState = stateFor(selected);
    const floor = savedPlanState(scope);
    if (floor && (floor.revision > revision
      || (floor.revision === revision && floor.planId !== selectedState.planId))) return null;
    advancePlanState(scope, selectedState);
    return selected;
  } catch {
    return null;
  }
};

export const readCachedToday = async (): Promise<Bootstrap | null> => {
  const scope = readingCacheScope();
  const date = dateInTimeZone(savedTimeZone());
  const data = await readSnapshot(scope, date) ?? await readSnapshot(scope, null, "manual");
  // A profile restored in another tab retires this generation. Do not render
  // a snapshot that happened to finish opening after that rotation.
  if (readingCacheScope() !== scope) return null;
  return data && (data.plan?.pacing === "manual" || dateInTimeZone(data.profile.timeZone) === date) ? data : null;
};

const pruneSnapshots = async (cache: Cache): Promise<void> => {
  const grouped = new Map<string, Array<{ request: Request; address: SnapshotAddress }>>();
  for (const request of await cache.keys()) {
    const address = snapshotAddress(request.url);
    if (!address) continue;
    const entries = grouped.get(address.scope) ?? [];
    entries.push({ request, address });
    grouped.set(address.scope, entries);
  }
  await Promise.all([...grouped.values()].flatMap((entries) => entries
    .sort((a, b) => b.address.revision - a.address.revision || b.address.date.localeCompare(a.address.date))
    .slice(MAX_SNAPSHOTS)
    .map(({ request }) => cache.delete(request))));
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
  if (!advancePlanState(expectedScope, stateFor(data))) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    if (readingCacheScope() !== expectedScope) return;
    // The revision-qualified key is immutable across plan generations. Even if
    // this old operation resumes after a newer put, it cannot replace it.
    await cache.put(snapshotUrl(expectedScope, data, data.date), new Response(JSON.stringify(data), {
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

const forgetPlanState = (scope: string): void => {
  try {
    for (const { key } of storedPlanStates(scope)) localStorage.removeItem(key);
    localStorage.removeItem(LEGACY_PLAN_STATE_KEY);
  } catch { /* private mode */ }
};

export const clearReadingSnapshots = async (keepTimeZone = false): Promise<void> => {
  const scope = readingCacheScope();
  await clearScopeSnapshots(scope);
  if (!keepTimeZone) {
    forgetTimeZone();
  }
  forgetPlanState(scope);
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
  forgetPlanState(previousScope);
  return scope;
};

export const rotateReadingCacheScope = (): Promise<string> => invalidateReadingSnapshots(false);

export const snapshotWithProfile = (
  readings: ReadingsPayload,
  profile: BootstrapProfile,
): Bootstrap => ({ ...readings, profile });

export const prefetchTomorrow = (current: Bootstrap): void => {
  if (current.plan?.pacing === "manual") return;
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
          && cached.planRevision === current.planRevision
          && (cached.plan?.id ?? null) === (current.plan?.id ?? null)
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
