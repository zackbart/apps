/**
 * Product analytics (PostHog), reached through this Worker.
 *
 * Two jobs live here. The first is identity: the reader id is the auth token,
 * so it never leaves for a third party. Both clients identify with a one-way
 * derivation of it instead — the same value from the PWA and the iOS app, so a
 * reader who uses both is one person in the dashboard, and neither value can
 * open an account. A v4 UUID carries 122 random bits, so the digest cannot be
 * brute-forced back to the cookie.
 *
 * The second is the proxy. The site's CSP allows connections to its own origin
 * only, and ad blockers eat the PostHog hosts; every SDK request from either
 * client goes to `/ph/*` here and is forwarded. Cookies never cross.
 */

export interface AnalyticsEnv {
  /** PostHog project token. Empty or unset turns analytics off everywhere. */
  POSTHOG_KEY?: string;
  /** PostHog ingest host; defaults to US Cloud. */
  POSTHOG_HOST?: string;
  RUM_ENV?: string;
}

export type AnalyticsConfig = {
  /** Stable, non-reversible analytics identity for this reader. */
  id: string;
  /** Project token, or null when analytics is off. */
  key: string | null;
  environment: string;
};

export const ANALYTICS_PROXY_PREFIX = "/ph";
const DEFAULT_HOST = "https://us.i.posthog.com";
const MAX_BODY_SIZE = 1_048_576;

const hex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

export async function analyticsIdFor(readerId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`read-the-bible/analytics:${readerId}`));
  return hex(digest).slice(0, 32);
}

export async function analyticsConfig(env: AnalyticsEnv, readerId: string): Promise<AnalyticsConfig> {
  return {
    id: await analyticsIdFor(readerId),
    key: env.POSTHOG_KEY?.trim() || null,
    environment: env.RUM_ENV || "development",
  };
}

export const isAnalyticsProxyPath = (pathname: string): boolean =>
  pathname === ANALYTICS_PROXY_PREFIX || pathname.startsWith(`${ANALYTICS_PROXY_PREFIX}/`);

const apiHostFor = (env: AnalyticsEnv): string => (env.POSTHOG_HOST?.trim() || DEFAULT_HOST).replace(/\/+$/, "");

// us.i.posthog.com serves ingest; us-assets.i.posthog.com serves the SDK's
// static files. The pairing holds for every region PostHog runs.
const assetHostFor = (apiHost: string): string => {
  const url = new URL(apiHost);
  url.hostname = url.hostname.replace(/^([a-z0-9-]+)\.i\.posthog\.com$/i, "$1-assets.i.posthog.com");
  return url.origin;
};

const empty = (status: number): Response => new Response(null, { status, headers: { "cache-control": "private, no-store" } });

export async function proxyAnalytics(
  request: Request,
  env: AnalyticsEnv,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (!env.POSTHOG_KEY?.trim()) return empty(404);
  const url = new URL(request.url);
  // Browsers send Origin on the SDK's POSTs; the iOS app sends none.
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return empty(403);
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY_SIZE)) return empty(413);

  const path = url.pathname.slice(ANALYTICS_PROXY_PREFIX.length) || "/";
  const apiHost = apiHostFor(env);
  const isAsset = path.startsWith("/static/") || path.startsWith("/array/");
  const target = `${isAsset ? assetHostFor(apiHost) : apiHost}${path}${url.search}`;

  const headers = new Headers(request.headers);
  headers.delete("cookie");
  headers.delete("host");
  headers.set("x-forwarded-for", request.headers.get("cf-connecting-ip") ?? "");

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const upstream = await fetcher(target, {
    method: request.method,
    headers,
    body: hasBody ? await request.arrayBuffer() : null,
    redirect: "follow",
  });
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete("set-cookie");
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
