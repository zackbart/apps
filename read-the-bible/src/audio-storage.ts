import { AUDIO_TRANSLATIONS, audioObjectKey, type AudioTranslation } from "./audio.ts";

// This is deliberately separate from AUDIO_TRANSLATIONS. Adding playback for a
// new edition must not accidentally make its bytes public-cacheable before its
// license and rollout policy have been reviewed.
export const EDGE_CACHE_AUDIO_TRANSLATIONS = ["bsb", "csb", "esv", "nasb", "niv"] as const satisfies readonly AudioTranslation[];

const AUDIO_ROUTE = new RegExp(`^/api/audio/(${EDGE_CACHE_AUDIO_TRANSLATIONS.join("|")})/([0-9A-Z]{3})/(\\d{3})\\.mp3$`);

// Transition policy for #43: Cloudflare may retain complete objects for a day,
// while browsers must revalidate. Do not add a long browser TTL or `immutable`
// until the BSB replacement is promoted and the audio-bsb cache tag is purged.
const AUDIO_CACHE_CONTROL = "public, max-age=0, must-revalidate, s-maxage=86400";
const AUDIO_CDN_CACHE_CONTROL = "public, max-age=86400";
const NO_STORE = "private, no-store";

type AudioRequest = {
  key: string;
  translation: AudioTranslation;
};

export function audioRequestFromPath(pathname: string): AudioRequest | null {
  const match = pathname.match(AUDIO_ROUTE);
  if (!match) return null;
  const [, translation, bookCode, paddedChapter] = match as RegExpMatchArray & { 1: AudioTranslation };
  const chapter = Number(paddedChapter);
  const key = audioObjectKey(translation, bookCode, chapter);
  return key === `${translation}/${bookCode}/${paddedChapter}.mp3` ? { key, translation } : null;
}

function unavailable(status: 404 | 405 | 503, message: string): Response {
  const headers = new Headers({ "cache-control": NO_STORE });
  if (status === 405) headers.set("allow", "GET, HEAD");
  return new Response(message, { status, headers });
}

function representationHeaders(object: R2Object, translation: AudioTranslation): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("content-type")) headers.set("content-type", "audio/mpeg");
  headers.set("etag", object.httpEtag);
  headers.set("last-modified", object.uploaded.toUTCString());
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", AUDIO_CACHE_CONTROL);
  headers.set("cdn-cache-control", AUDIO_CDN_CACHE_CONTROL);
  headers.set("cache-tag", `audio,audio-${translation}`);
  headers.set("x-content-type-options", "nosniff");
  return headers;
}

function etagMatches(ifNoneMatch: string, etag: string): boolean {
  const opaque = (value: string): string => value.trim().replace(/^W\//, "");
  return ifNoneMatch.split(",").some((candidate) => candidate.trim() === "*" || opaque(candidate) === opaque(etag));
}

function isNotModified(request: Request, object: R2Object): boolean {
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch) return etagMatches(ifNoneMatch, object.httpEtag);

  const ifModifiedSince = request.headers.get("if-modified-since");
  if (!ifModifiedSince) return false;
  const since = Date.parse(ifModifiedSince);
  return Number.isFinite(since) && Math.floor(object.uploaded.getTime() / 1000) * 1000 <= since;
}

function ifRangeMatches(value: string, object: R2Object): boolean {
  if (value.startsWith('"') || value.startsWith("W/")) {
    // If-Range requires a strong validator; weak ETags never match.
    return !value.startsWith("W/") && value.trim() === object.httpEtag;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) && Math.floor(object.uploaded.getTime() / 1000) * 1000 <= date;
}

function notModified(object: R2Object, translation: AudioTranslation): Response {
  const headers = representationHeaders(object, translation);
  headers.delete("content-length");
  headers.delete("content-range");
  return new Response(null, { status: 304, headers });
}

function completeHead(object: R2Object, translation: AudioTranslation): Response {
  const headers = representationHeaders(object, translation);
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

async function rangeFailure(bucket: R2Bucket, key: string, translation: AudioTranslation, requested: string): Promise<Response> {
  let existing: R2Object | null;
  try {
    existing = await bucket.head(key);
  } catch {
    return unavailable(503, "Audio storage unavailable");
  }
  if (!existing) return unavailable(404, "Audio not found");
  // R2 rejects malformed/unsatisfiable ranges, but it can also throw for an
  // origin failure. Do not turn a valid seek's storage outage into a false 416.
  if (rangeCanBeSatisfied(requested, existing.size)) return unavailable(503, "Audio storage unavailable");

  const headers = representationHeaders(existing, translation);
  headers.set("cache-control", NO_STORE);
  headers.delete("cdn-cache-control");
  headers.delete("cache-tag");
  headers.set("content-range", `bytes */${existing.size}`);
  headers.set("content-length", "0");
  return new Response(null, { status: 416, headers });
}

async function fromR2(request: Request, bucket: R2Bucket, audio: AudioRequest): Promise<Response> {
  let metadata: R2Object | null = null;
  let range = request.method === "GET" ? request.headers.get("range") : null;
  const needsMetadata = request.method === "HEAD"
    || request.headers.has("if-none-match")
    || request.headers.has("if-modified-since")
    || (range !== null && request.headers.has("if-range"));

  if (needsMetadata) {
    try {
      metadata = await bucket.head(audio.key);
    } catch {
      return unavailable(503, "Audio storage unavailable");
    }
    if (!metadata) return unavailable(404, "Audio not found");
    if (isNotModified(request, metadata)) return notModified(metadata, audio.translation);
    if (request.method === "HEAD") return completeHead(metadata, audio.translation);

    const ifRange = request.headers.get("if-range");
    if (range && ifRange && !ifRangeMatches(ifRange, metadata)) range = null;
  }

  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(audio.key, range ? { range: request.headers } : undefined);
  } catch {
    return range
      ? rangeFailure(bucket, audio.key, audio.translation, range)
      : unavailable(503, "Audio storage unavailable");
  }
  if (!object) return unavailable(404, "Audio not found");

  const headers = representationHeaders(object, audio.translation);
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

export async function serveAudio(request: Request, bucket: R2Bucket): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return unavailable(405, "Method not allowed");
  const audio = audioRequestFromPath(new URL(request.url).pathname);
  if (!audio) return unavailable(404, "Audio not found");
  return fromR2(request, bucket, audio);
}

// Compile-time proximity is useful, but this runtime assertion also prevents a
// future audio edition from silently bypassing the explicit cache review.
if (AUDIO_TRANSLATIONS.some((translation) => !EDGE_CACHE_AUDIO_TRANSLATIONS.includes(translation))) {
  throw new Error("Every audio edition must have an explicit edge-cache policy");
}
