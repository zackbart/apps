import { AUDIO_TRANSLATIONS, audioObjectKey } from "./audio.ts";

// Built from the edition list rather than typed out, so the route can never
// admit an edition the key builder rejects — or refuse one it accepts.
const AUDIO_ROUTE = new RegExp(`^/api/audio/(${AUDIO_TRANSLATIONS.join("|")})/([0-9A-Z]{3})/(\\d{3})\\.mp3$`);
const AUDIO_CACHE_CONTROL = "private, max-age=3600, stale-if-error=86400";

type AudioRequest = {
  key: string;
};

export function audioRequestFromPath(pathname: string): AudioRequest | null {
  const match = pathname.match(AUDIO_ROUTE);
  if (!match) return null;
  const [, translation, bookCode, paddedChapter] = match;
  const chapter = Number(paddedChapter);
  const key = audioObjectKey(translation, bookCode, chapter);
  return key === `${translation}/${bookCode}/${paddedChapter}.mp3` ? { key } : null;
}

async function fromR2(request: Request, bucket: R2Bucket, key: string): Promise<Response | null> {
  const range = request.headers.get("range");
  let object: R2ObjectBody | null;
  try {
    object = await bucket.get(key, range ? { range: request.headers } : undefined);
  } catch {
    const existing = await bucket.head(key).catch(() => null);
    if (!existing) return new Response("Audio storage unavailable", { status: 503 });
    const headers = new Headers({ "accept-ranges": "bytes", "cache-control": "no-store" });
    headers.set("content-range", `bytes */${existing.size}`);
    return new Response(null, {
      status: 416,
      headers,
    });
  }
  if (!object) return null;

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", AUDIO_CACHE_CONTROL);
  headers.set("x-content-type-options", "nosniff");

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

  return new Response(request.method === "HEAD" ? null : object.body, { status, headers });
}

export async function serveAudio(request: Request, bucket: R2Bucket): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const audio = audioRequestFromPath(new URL(request.url).pathname);
  if (!audio) return new Response("Audio not found", { status: 404 });

  const stored = await fromR2(request, bucket, audio.key);
  if (stored) return stored;
  return new Response("Audio not found", { status: 404 });
}
