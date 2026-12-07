import { AUDIO_ASSET_VERSION, audioObjectKey, type AudioTranslation } from "./audio.ts";

// This is deliberately separate from AUDIO_TRANSLATIONS. Adding playback for a
// new edition must not accidentally make its bytes public-cacheable before its
// license and rollout policy have been reviewed.
export const EDGE_CACHE_AUDIO_TRANSLATIONS = ["bsb", "csb", "esv", "nasb", "niv"] as const satisfies readonly AudioTranslation[];

// Keep the immediately previous preview namespace readable while installed
// shells update. Its bytes are identical to the promoted canonical corpus;
// new shells use AUDIO_ASSET_VERSION so stale staging-era edge metadata cannot
// follow them. The original unversioned route remains the older compatibility
// path. No arbitrary version is accepted.
const AUDIO_ASSET_VERSION_ALIASES = [AUDIO_ASSET_VERSION, "2026-08-32k"] as const;
const ESCAPED_AUDIO_ASSET_VERSIONS = AUDIO_ASSET_VERSION_ALIASES
  .map((version) => version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");
const AUDIO_ROUTE = new RegExp(`^/api/audio/(?:(?:${ESCAPED_AUDIO_ASSET_VERSIONS})/)?(${EDGE_CACHE_AUDIO_TRANSLATIONS.join("|")})/([0-9A-Z]{3})/(\\d{3})\\.mp3$`);

// Transition policy for #43: Cloudflare may retain complete objects for a day,
// while browsers must revalidate. Do not add a long browser TTL or `immutable`
// until the BSB replacement is promoted and the audio-bsb cache tag is purged.
const AUDIO_CACHE_CONTROL = "public, max-age=0, must-revalidate, s-maxage=86400";
const AUDIO_CDN_CACHE_CONTROL = "public, max-age=86400";
const NO_STORE = "private, no-store";

type AudioRequest = {
  key: string;
};

type AudioRoute = AudioRequest & {
  translation: AudioTranslation;
};

type AudioCorpusSource = "canonical" | `staged:${string}`;

type StoredAudioRoute = AudioRoute & {
  storageKey: string;
  corpusSource: AudioCorpusSource;
};

export type AudioCorpusStatus =
  | { bsb: "canonical" }
  | { bsb: "staged"; id: string }
  | { bsb: "invalid" };

type BsbAudioLocation =
  | { valid: true; prefix: "bsb/"; source: "canonical"; status: { bsb: "canonical" } }
  | { valid: true; prefix: string; source: `staged:${string}`; status: { bsb: "staged"; id: string } }
  | { valid: false; status: { bsb: "invalid" } };

// This var is infrastructure configuration, never request input. Keep its
// grammar intentionally smaller than R2's: a bounded lowercase namespace,
// followed by exactly `bsb/`. That rules out roots, traversal, empty segments,
// backslashes, and prefixes that could be mistaken for another edition.
function bsbAudioLocation(configuredPrefix: string | undefined): BsbAudioLocation {
  if (configuredPrefix === undefined) {
    return { valid: true, prefix: "bsb/", source: "canonical", status: { bsb: "canonical" } };
  }
  if (configuredPrefix.length > 128) return { valid: false, status: { bsb: "invalid" } };
  const match = configuredPrefix.match(/^([a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*)\/bsb\/$/);
  if (!match) return { valid: false, status: { bsb: "invalid" } };
  const namespace = match[1];
  const segments = namespace.split("/");
  if (segments.some((segment) => (EDGE_CACHE_AUDIO_TRANSLATIONS as readonly string[]).includes(segment))) {
    return { valid: false, status: { bsb: "invalid" } };
  }
  const id = namespace.replaceAll("/", "-");
  return {
    valid: true,
    prefix: configuredPrefix,
    source: `staged:${id}`,
    status: { bsb: "staged", id },
  };
}

export function audioCorpusStatus(configuredBsbPrefix: string | undefined): AudioCorpusStatus {
  return bsbAudioLocation(configuredBsbPrefix).status;
}

function audioRouteFromPath(pathname: string): AudioRoute | null {
  const match = pathname.match(AUDIO_ROUTE);
  if (!match) return null;
  const [, translation, bookCode, paddedChapter] = match as RegExpMatchArray & { 1: AudioTranslation };
  const chapter = Number(paddedChapter);
  const key = audioObjectKey(translation, bookCode, chapter);
  return key === `${translation}/${bookCode}/${paddedChapter}.mp3` ? { key, translation } : null;
}

export function audioRequestFromPath(pathname: string): AudioRequest | null {
  const audio = audioRouteFromPath(pathname);
  return audio ? { key: audio.key } : null;
}

function unavailable(status: 404 | 405 | 503, message: string, corpusSource?: string): Response {
  const headers = new Headers({ "cache-control": NO_STORE });
  if (status === 405) headers.set("allow", "GET, HEAD");
  if (corpusSource) headers.set("x-audio-corpus-source", corpusSource);
  return new Response(message, { status, headers });
}

function representationHeaders(object: R2Object, audio: StoredAudioRoute): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("content-type")) headers.set("content-type", "audio/mpeg");
  headers.set("etag", object.httpEtag);
  headers.set("last-modified", object.uploaded.toUTCString());
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", AUDIO_CACHE_CONTROL);
  headers.set("cdn-cache-control", AUDIO_CDN_CACHE_CONTROL);
  headers.set("cache-tag", `audio,audio-${audio.translation}`);
  headers.set("x-audio-corpus-source", audio.corpusSource);
  headers.set("x-content-type-options", "nosniff");
  return headers;
}

function entityTags(value: string): string[] {
  return value.match(/\*|(?:W\/)?"[^"]*"/g) ?? [];
}

function strongEtagMatches(value: string, etag: string): boolean {
  return entityTags(value).some((candidate) => candidate === "*" || (!candidate.startsWith("W/") && candidate === etag));
}

function weakEtagMatches(value: string, etag: string): boolean {
  const opaque = (candidate: string): string => candidate.replace(/^W\//, "");
  return entityTags(value).some((candidate) => candidate === "*" || opaque(candidate) === opaque(etag));
}

const HTTP_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const HTTP_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

// Date.parse accepts non-HTTP inputs such as "0" and "9999". Conditional
// request dates use the fixed IMF-fixdate grammar, so validate every component
// before comparing it with an object's Last-Modified timestamp.
function parseHttpDate(value: string): number | null {
  const match = value.match(/^([A-Z]{3}), (\d{2}) ([A-Z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/i);
  if (!match) return null;

  const [, rawWeekday, rawDay, rawMonth, rawYear, rawHour, rawMinute, rawSecond] = match;
  const weekday = HTTP_WEEKDAYS.findIndex((candidate) => candidate.toLowerCase() === rawWeekday.toLowerCase());
  const month = HTTP_MONTHS.findIndex((candidate) => candidate.toLowerCase() === rawMonth.toLowerCase());
  if (weekday === -1 || month === -1) return null;

  const year = Number(rawYear);
  const day = Number(rawDay);
  const hour = Number(rawHour);
  const minute = Number(rawMinute);
  const second = Number(rawSecond);
  const parsed = new Date(0);
  parsed.setUTCFullYear(year, month, day);
  parsed.setUTCHours(hour, minute, second, 0);

  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month
    || parsed.getUTCDate() !== day
    || parsed.getUTCHours() !== hour
    || parsed.getUTCMinutes() !== minute
    || parsed.getUTCSeconds() !== second
    || parsed.getUTCDay() !== weekday
  ) return null;
  return parsed.getTime();
}

function uploadedAfter(value: string, object: R2Object): boolean | null {
  const date = parseHttpDate(value);
  if (date === null) return null;
  return Math.floor(object.uploaded.getTime() / 1000) * 1000 > date;
}

export function preconditionStatus(request: Request, object: R2Object): 304 | 412 | null {
  const ifMatch = request.headers.get("if-match");
  if (ifMatch !== null) {
    if (!strongEtagMatches(ifMatch, object.httpEtag)) return 412;
  } else {
    const ifUnmodifiedSince = request.headers.get("if-unmodified-since");
    if (ifUnmodifiedSince && uploadedAfter(ifUnmodifiedSince, object) === true) return 412;
  }

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch) return weakEtagMatches(ifNoneMatch, object.httpEtag) ? 304 : null;
  const ifModifiedSince = request.headers.get("if-modified-since");
  if (!ifModifiedSince) return null;
  return uploadedAfter(ifModifiedSince, object) === false ? 304 : null;
}

function ifRangeMatches(value: string, object: R2Object): boolean {
  if (value.startsWith('"') || value.startsWith("W/")) {
    // If-Range requires a strong validator; weak ETags never match.
    return !value.startsWith("W/") && value.trim() === object.httpEtag;
  }
  const date = parseHttpDate(value);
  return date !== null && Math.floor(object.uploaded.getTime() / 1000) * 1000 <= date;
}

function notModified(object: R2Object, audio: StoredAudioRoute): Response {
  const headers = representationHeaders(object, audio);
  headers.delete("content-length");
  headers.delete("content-range");
  return new Response(null, { status: 304, headers });
}

function preconditionFailed(object: R2Object, audio: StoredAudioRoute): Response {
  const headers = representationHeaders(object, audio);
  headers.set("cache-control", NO_STORE);
  headers.delete("cdn-cache-control");
  headers.delete("cache-tag");
  headers.delete("content-length");
  headers.delete("content-range");
  return new Response(null, { status: 412, headers });
}

function missingPreconditionFailed(audio: StoredAudioRoute): Response {
  return new Response(null, {
    status: 412,
    headers: { "cache-control": NO_STORE, "x-audio-corpus-source": audio.corpusSource },
  });
}

function completeHead(object: R2Object, audio: StoredAudioRoute): Response {
  const headers = representationHeaders(object, audio);
  headers.set("content-length", String(object.size));
  return new Response(null, { status: 200, headers });
}

function rangeCanBeSatisfied(value: string, size: number): boolean {
  const match = value.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return false;
  const [, rawStart, rawEnd] = match;
  if (!rawStart) return Number(rawEnd) > 0 && size > 0;
  const start = Number(rawStart);
  const end = rawEnd ? Number(rawEnd) : null;
  return Number.isSafeInteger(start)
    && start < size
    && (end === null || (Number.isSafeInteger(end) && end >= start));
}

async function rangeFailure(bucket: R2Bucket, audio: StoredAudioRoute, requested: string): Promise<Response> {
  let existing: R2Object | null;
  try {
    existing = await bucket.head(audio.storageKey);
  } catch {
    return unavailable(503, "Audio storage unavailable", audio.corpusSource);
  }
  if (!existing) return unavailable(404, "Audio not found", audio.corpusSource);
  // R2 rejects malformed/unsatisfiable ranges, but it can also throw for an
  // origin failure. Do not turn a valid seek's storage outage into a false 416.
  if (rangeCanBeSatisfied(requested, existing.size)) return unavailable(503, "Audio storage unavailable", audio.corpusSource);

  const headers = representationHeaders(existing, audio);
  headers.set("cache-control", NO_STORE);
  headers.delete("cdn-cache-control");
  headers.delete("cache-tag");
  headers.set("content-range", `bytes */${existing.size}`);
  headers.set("content-length", "0");
  return new Response(null, { status: 416, headers });
}

async function fromR2(request: Request, bucket: R2Bucket, audio: StoredAudioRoute): Promise<Response> {
  let metadata: R2Object | null = null;
  let range = request.method === "GET" ? request.headers.get("range") : null;
  // R2's binding accepts one byte range. A syntactically valid multi-range is
  // not unsatisfiable merely because this fallback cannot emit multipart
  // bodies, so ignore it and return the complete representation per RFC 9110.
  if (range?.includes(",")) range = null;
  const needsMetadata = request.method === "HEAD"
    || request.headers.has("if-match")
    || request.headers.has("if-unmodified-since")
    || request.headers.has("if-none-match")
    || request.headers.has("if-modified-since")
    || (range !== null && request.headers.has("if-range"));

  if (needsMetadata) {
    try {
      metadata = await bucket.head(audio.storageKey);
    } catch {
      return unavailable(503, "Audio storage unavailable", audio.corpusSource);
    }
    if (!metadata) {
      // If-Match is false when the selected representation does not exist,
      // including for "*". Do not disclose or cache an origin-generated body.
      if (request.headers.has("if-match")) return missingPreconditionFailed(audio);
      return unavailable(404, "Audio not found", audio.corpusSource);
    }
    const condition = preconditionStatus(request, metadata);
    if (condition === 304) return notModified(metadata, audio);
    if (condition === 412) return preconditionFailed(metadata, audio);
    if (request.method === "HEAD") return completeHead(metadata, audio);

    const ifRange = request.headers.get("if-range");
    if (range && ifRange && !ifRangeMatches(ifRange, metadata)) range = null;
  }

  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(audio.storageKey, range ? { range: request.headers } : undefined);
  } catch {
    return range
      ? rangeFailure(bucket, audio, range)
      : unavailable(503, "Audio storage unavailable", audio.corpusSource);
  }
  if (!object) return unavailable(404, "Audio not found", audio.corpusSource);

  const headers = representationHeaders(object, audio);
  let status = 200;
  if (range && object.range) {
    // Miniflare exposes all optional R2Range properties through its prototype,
    // so an `in` check sees undefined properties. Narrow on their values.
    const returnedRange = object.range as { offset?: number; length?: number; suffix?: number };
    const suffix = typeof returnedRange.suffix === "number" ? Math.min(returnedRange.suffix, object.size) : null;
    const offset = suffix === null ? returnedRange.offset ?? 0 : object.size - suffix;
    const length = suffix ?? returnedRange.length ?? object.size - offset;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    status = 206;
  } else {
    headers.set("content-length", String(object.size));
  }

  // Passing the R2 stream directly is intentional. On a Workers Caching miss,
  // Cloudflare removes Range before this code and slices the streamed 200 at
  // the edge; when local dev sees Range, this remains a non-buffering fallback.
  return new Response(object.body, { status, headers });
}

export async function serveAudio(
  request: Request,
  bucket: R2Bucket,
  configuredBsbPrefix?: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return unavailable(405, "Method not allowed");
  const url = new URL(request.url);
  // Workers Caching includes the query in its cache key. Accepting arbitrary
  // queries would let a client force unbounded cold keys and full R2 reads.
  if (url.search) return unavailable(404, "Audio not found");
  const audio = audioRouteFromPath(url.pathname);
  if (!audio) return unavailable(404, "Audio not found");
  if (audio.translation !== "bsb") {
    return fromR2(request, bucket, { ...audio, storageKey: audio.key, corpusSource: "canonical" });
  }

  // Resolve this once before any HEAD/GET fallback can touch R2. An invalid
  // preview var fails only BSB closed; it can never rewrite another edition.
  const location = bsbAudioLocation(configuredBsbPrefix);
  if (!location.valid) return unavailable(503, "Audio storage configuration invalid", "invalid-configuration");
  const chapterKey = audio.key.slice("bsb/".length);
  return fromR2(request, bucket, {
    ...audio,
    storageKey: `${location.prefix}${chapterKey}`,
    corpusSource: location.source,
  });
}
