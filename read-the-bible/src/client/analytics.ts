/**
 * Product analytics on the web surface.
 *
 * The server says who the reader is (a derived id, never the cookie) and which
 * project events belong to; until it has, events wait in memory. The SDK is a
 * separate chunk that only downloads once a key has arrived, so a deployment
 * without one pays nothing, and everything it sends goes through `/ph` on this
 * origin — inside the CSP, past ad blockers.
 */
import type { CaptureResult, PostHog } from "posthog-js";

export type AnalyticsConfig = { id: string; key: string | null; environment: string };
export type Properties = Record<string, string | number | boolean | null | undefined>;

const STORAGE_KEY = "read-the-bible-analytics";
const PROXY_PATH = "/ph";
const UI_HOST = "https://us.posthog.com";
const MAX_PENDING = 50;

let client: PostHog | null = null;
let loading: Promise<PostHog | null> | null = null;
let identity: string | null = null;
let disabled = false;
let pending: Array<{ event: string; properties: Properties }> = [];

const readStored = (): AnalyticsConfig | null => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<AnalyticsConfig>;
    return typeof value.id === "string" && typeof value.environment === "string"
      ? { id: value.id, key: typeof value.key === "string" ? value.key : null, environment: value.environment }
      : null;
  } catch {
    return null;
  }
};

const store = (config: AnalyticsConfig): void => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(config)); } catch { /* private mode */ }
};

const appBuild = (): string =>
  document.querySelector<HTMLMetaElement>('meta[name="read-the-bible-build"]')?.content ?? "unknown";

const installed = (): boolean => {
  try {
    return matchMedia("(display-mode: standalone)").matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
};

const REFERRER_KEYS = ["$referrer", "$referring_domain", "$initial_referrer", "$initial_referring_domain"];
const PROFILE_LINK = /\/r\/[0-9a-f-]{36}/i;
const scrub = (record: Record<string, unknown> | undefined): void => {
  if (!record) return;
  for (const key of REFERRER_KEYS) delete record[key];
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" && PROFILE_LINK.test(value)) record[key] = value.replace(PROFILE_LINK, "/r/[redacted]");
  }
};
const scrubReferrers = (event: CaptureResult | null): CaptureResult | null => {
  if (!event) return event;
  scrub(event.properties);
  scrub(event.$set);
  scrub(event.$set_once);
  scrub(event.properties?.$set as Record<string, unknown> | undefined);
  scrub(event.properties?.$set_once as Record<string, unknown> | undefined);
  return event;
};

const start = (key: string): Promise<PostHog | null> => {
  loading ??= import("posthog-js")
    .then(({ default: posthog }) => posthog.init(key, {
      api_host: PROXY_PATH,
      ui_host: UI_HOST,
      // localStorage only: /reset wipes it with everything else on the device.
      persistence: "localStorage",
      person_profiles: "identified_only",
      // A reader arriving from a /r/<id> profile link has the auth token in
      // document.referrer. It is never stored as a property, and anything
      // that still looks like it is scrubbed before it leaves the page.
      save_referrer: false,
      before_send: scrubReferrers,
      // Explicit events only. Nothing is recorded, replayed, or inferred from
      // the DOM of a page whose whole content is Scripture.
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: true,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_performance: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
    }) ?? null)
    .catch(() => null);
  return loading;
};

const flush = (): void => {
  if (!client) return;
  const queued = pending;
  pending = [];
  for (const { event, properties } of queued) client.capture(event, properties);
};

/**
 * Hand over what the server said. Safe to call repeatedly: the same reader is
 * a no-op, a different reader on the same device (a profile link, a taken
 * address) starts a fresh identity so two people never merge.
 */
export const configureAnalytics = (config: AnalyticsConfig | null | undefined, person?: Properties): void => {
  if (!config) return;
  store(config);
  if (!config.key) {
    disabled = true;
    pending = [];
    return;
  }
  disabled = false;
  void start(config.key).then((instance) => {
    if (!instance) { pending = []; return; }
    client = instance;
    if (identity !== null && identity !== config.id) instance.reset();
    instance.register({
      surface: "web",
      environment: config.environment,
      app_build: appBuild(),
      installed: installed(),
    });
    if (identity !== config.id) {
      identity = config.id;
      instance.identify(config.id, person);
    } else if (person) {
      instance.setPersonProperties(person);
    }
    flush();
  });
};

export const track = (event: string, properties: Properties = {}): void => {
  if (client) { client.capture(event, properties); return; }
  if (disabled) return;
  pending.push({ event, properties });
  if (pending.length > MAX_PENDING) pending.shift();
};

// Preferences and About load no bootstrap of their own. They pick up from what
// the reading page last stored, so their page views and events still count;
// the next bootstrap or profile response replaces it.
const stored = readStored();
if (stored) configureAnalytics(stored);
