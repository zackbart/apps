import { describe, expect, it, vi } from "vitest";
import { AUDIO_ASSET_VERSION, AUDIO_TRANSLATIONS } from "../src/audio";
import {
  EDGE_CACHE_AUDIO_TRANSLATIONS,
  audioRequestFromPath,
  serveAudio,
} from "../src/audio-storage";

const KEY = "bsb/JHN/003.mp3";
const URL = `https://readthebible.nyc/api/audio/${AUDIO_ASSET_VERSION}/${KEY}`;
const UPLOADED = new Date("2026-08-01T12:00:00.000Z");

const objectMetadata = (overrides: Partial<R2Object> = {}): R2Object => ({
  key: KEY,
  version: "test",
  size: 10,
  etag: "etag",
  httpEtag: '"etag"',
  uploaded: UPLOADED,
  httpMetadata: { contentType: "audio/mpeg" },
  customMetadata: {},
  checksums: {} as R2Checksums,
  storageClass: "Standard",
  writeHttpMetadata(headers) { headers.set("content-type", "audio/mpeg"); },
  ...overrides,
});

const objectBody = (
  range?: R2Range,
  content = range && "suffix" in range ? "6789" : range ? "2345" : "0123456789",
): R2ObjectBody => ({
  ...objectMetadata(),
  range,
  body: new Blob([content]).stream(),
  bodyUsed: false,
  arrayBuffer: vi.fn(async () => new ArrayBuffer(0)),
  text: vi.fn(async () => ""),
  json: vi.fn(async <T>() => ({} as T)),
  blob: vi.fn(async () => new Blob()),
});

const bucketWith = (body: R2ObjectBody | null = objectBody()): R2Bucket => ({
  get: vi.fn().mockResolvedValue(body),
  head: vi.fn().mockResolvedValue(body ? objectMetadata() : null),
}) as unknown as R2Bucket;

describe("R2 audio routes", () => {
  it("keeps the public-cache allowlist explicit and complete", () => {
    expect(EDGE_CACHE_AUDIO_TRANSLATIONS).toEqual(["bsb", "csb", "esv", "nasb", "niv"]);
    expect(new Set(EDGE_CACHE_AUDIO_TRANSLATIONS)).toEqual(new Set(AUDIO_TRANSLATIONS));

    for (const edition of EDGE_CACHE_AUDIO_TRANSLATIONS) {
      expect(audioRequestFromPath(`/api/audio/${AUDIO_ASSET_VERSION}/${edition}/JHN/003.mp3`)).toEqual({
        key: `${edition}/JHN/003.mp3`,
      });
      expect(audioRequestFromPath(`/api/audio/${edition}/JHN/003.mp3`)).toEqual({
        key: `${edition}/JHN/003.mp3`,
      });
    }
  });

  it("accepts only canonical chapter object paths", () => {
    expect(audioRequestFromPath(`/api/audio/${AUDIO_ASSET_VERSION}/bsb/JHN/3.mp3`)).toBeNull();
    expect(audioRequestFromPath(`/api/audio/${AUDIO_ASSET_VERSION}/nlt/JHN/003.mp3`)).toBeNull();
    expect(audioRequestFromPath(`/api/audio/${AUDIO_ASSET_VERSION}/bsb/NOPE/003.mp3`)).toBeNull();
    expect(audioRequestFromPath("/api/audio/unknown-version/bsb/JHN/003.mp3")).toBeNull();
  });

  it.each(EDGE_CACHE_AUDIO_TRANSLATIONS)("applies the same edge policy to %s", async (edition) => {
    const response = await serveAudio(
      new Request(`https://readthebible.nyc/api/audio/${AUDIO_ASSET_VERSION}/${edition}/JHN/003.mp3`),
      bucketWith(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate, s-maxage=86400");
    expect(response.headers.get("cdn-cache-control")).toBe("public, max-age=86400");
    expect(response.headers.get("cache-tag")).toBe(`audio,audio-${edition}`);
  });

  it("continues serving the legacy path to already-installed clients", async () => {
    const bucket = bucketWith();
    const response = await serveAudio(
      new Request("https://readthebible.nyc/api/audio/bsb/JHN/003.mp3"),
      bucket,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate, s-maxage=86400");
    expect(bucket.get).toHaveBeenCalledWith(KEY, undefined);
  });

  it("serves a complete, publicly edge-cacheable object when Range was stripped", async () => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL), bucket);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe("10");
    expect(response.headers.get("etag")).toBe('"etag"');
    expect(response.headers.get("last-modified")).toBe(UPLOADED.toUTCString());
    expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate, s-maxage=86400");
    expect(response.headers.get("cdn-cache-control")).toBe("public, max-age=86400");
    expect(response.headers.get("cache-tag")).toBe("audio,audio-bsb");
    expect(response.headers.get("cache-control")).not.toContain("immutable");
    expect(bucket.get).toHaveBeenCalledWith(KEY, undefined);
    expect(await response.text()).toBe("0123456789");
  });

  it("returns before a cold full-object R2 stream produces bytes", async () => {
    const neverProducesBytes = new ReadableStream<Uint8Array>({
      pull: () => new Promise<void>(() => {}),
    });
    const object = {
      ...objectBody(),
      body: neverProducesBytes,
    } as R2ObjectBody;

    const response = await serveAudio(new Request(URL), bucketWith(object));
    expect(response.status).toBe(200);
    expect(response.body).not.toBeNull();
    expect(object.arrayBuffer).not.toHaveBeenCalled();
    expect(object.blob).not.toHaveBeenCalled();
    expect(object.text).not.toHaveBeenCalled();
  });

  it.each([
    ["first-play probe", "bytes=0-1", { offset: 0, length: 2 }, "01", "bytes 0-1/10"],
    ["overlapping playback range", "bytes=2-5", { offset: 2, length: 4 }, "2345", "bytes 2-5/10"],
    ["open-ended seek", "bytes=4-", { offset: 4, length: 6 }, "456789", "bytes 4-9/10"],
    ["suffix seek", "bytes=-4", { suffix: 4 }, "6789", "bytes 6-9/10"],
  ])("preserves direct-R2 %s semantics as a streaming fallback", async (_name, requested, returned, content, contentRange) => {
    const bucket = bucketWith(objectBody(returned, content));
    const response = await serveAudio(new Request(URL, { headers: { range: requested } }), bucket);

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(contentRange);
    expect(response.headers.get("content-length")).toBe(String(content.length));
    expect(bucket.get).toHaveBeenCalledWith(KEY, { range: expect.any(Headers) });
    expect(await response.text()).toBe(content);
  });

  it("uses object metadata for HEAD without opening the body", async () => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL, { method: "HEAD" }), bucket);

    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
    expect(response.headers.get("content-length")).toBe("10");
    expect(bucket.head).toHaveBeenCalledWith(KEY);
    expect(bucket.get).not.toHaveBeenCalled();
  });

  it("rejects query-string cache busters without touching R2", async () => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(`${URL}?nonce=unbounded`, {
      headers: { range: "bytes=0-1" },
    }), bucket);

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(bucket.get).not.toHaveBeenCalled();
    expect(bucket.head).not.toHaveBeenCalled();
  });

  it("rejects unknown asset versions without touching R2", async () => {
    const bucket = bucketWith();
    const response = await serveAudio(
      new Request("https://readthebible.nyc/api/audio/2027-01-invented/bsb/JHN/003.mp3"),
      bucket,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(bucket.get).not.toHaveBeenCalled();
    expect(bucket.head).not.toHaveBeenCalled();
  });

  it.each([
    ["If-None-Match", { "if-none-match": 'W/"other", W/"etag"' }],
    ["If-Modified-Since", { "if-modified-since": "Sat, 01 Aug 2026 12:00:00 GMT" }],
  ])("returns 304 for a matching %s validator", async (_name, headers) => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL, { headers }), bucket);

    expect(response.status).toBe(304);
    expect(response.body).toBeNull();
    expect(response.headers.get("etag")).toBe('"etag"');
    expect(response.headers.get("content-length")).toBeNull();
    expect(bucket.get).not.toHaveBeenCalled();
  });

  it.each([
    ["a failed If-Match", { "if-match": '"old"' }],
    ["a weak If-Match", { "if-match": 'W/"etag"' }],
    ["a failed If-Unmodified-Since", { "if-unmodified-since": "Fri, 31 Jul 2026 12:00:00 GMT" }],
  ])("returns an uncacheable 412 for %s", async (_name, headers) => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL, { headers }), bucket);

    expect(response.status).toBe(412);
    expect(response.body).toBeNull();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("etag")).toBe('"etag"');
    expect(response.headers.get("cdn-cache-control")).toBeNull();
    expect(bucket.get).not.toHaveBeenCalled();
  });

  it("applies RFC precondition ordering", async () => {
    const ifMatchWins = bucketWith();
    const matched = await serveAudio(new Request(URL, { headers: {
      "if-match": '"etag"',
      "if-unmodified-since": "Fri, 31 Jul 2026 12:00:00 GMT",
    } }), ifMatchWins);
    expect(matched.status).toBe(200);
    expect(ifMatchWins.get).toHaveBeenCalledOnce();

    const ifNoneMatchWins = bucketWith();
    const changed = await serveAudio(new Request(URL, { headers: {
      "if-none-match": '"other"',
      "if-modified-since": "Sun, 02 Aug 2026 12:00:00 GMT",
    } }), ifNoneMatchWins);
    expect(changed.status).toBe(200);
    expect(ifNoneMatchWins.get).toHaveBeenCalledOnce();
  });

  it.each([
    ["If-Modified-Since", { "if-modified-since": "9999" }],
    ["If-Unmodified-Since", { "if-unmodified-since": "0" }],
  ])("ignores a numeric non-HTTP %s date", async (_name, headers) => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL, { headers }), bucket);

    expect(response.status).toBe(200);
    expect(bucket.get).toHaveBeenCalledOnce();
    expect(await response.text()).toBe("0123456789");
  });

  it.each(["*", '"etag"', ""])("returns a bodyless, uncacheable 412 when If-Match %j targets a missing object", async (validator) => {
    const bucket = bucketWith(null);
    const response = await serveAudio(new Request(URL, { headers: { "if-match": validator } }), bucket);

    expect(response.status).toBe(412);
    expect(response.body).toBeNull();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBeNull();
    expect(bucket.head).toHaveBeenCalledWith(KEY);
    expect(bucket.get).not.toHaveBeenCalled();
  });

  it("serves the requested range when a strong If-Range validator matches", async () => {
    const bucket = bucketWith(objectBody({ offset: 2, length: 4 }));
    const response = await serveAudio(new Request(URL, {
      headers: { range: "bytes=2-5", "if-range": '"etag"' },
    }), bucket);

    expect(response.status).toBe(206);
    expect(bucket.head).toHaveBeenCalledWith(KEY);
    expect(bucket.get).toHaveBeenCalledWith(KEY, { range: expect.any(Headers) });
  });

  it("returns the complete object when If-Range does not match", async () => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL, {
      headers: { range: "bytes=2-5", "if-range": '"old-etag"' },
    }), bucket);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-range")).toBeNull();
    expect(bucket.get).toHaveBeenCalledWith(KEY, undefined);
  });

  it.each([
    ["weak ETag", 'W/"etag"'],
    ["stale date", "Fri, 31 Jul 2026 12:00:00 GMT"],
    ["invalid date", "not-a-date"],
    ["numeric non-HTTP date", "9999"],
  ])("returns the complete object when a %s If-Range cannot match", async (_name, validator) => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL, {
      headers: { range: "bytes=2-5", "if-range": validator },
    }), bucket);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-range")).toBeNull();
    expect(bucket.get).toHaveBeenCalledWith(KEY, undefined);
  });

  it.each([
    ["equal date", "Sat, 01 Aug 2026 12:00:00 GMT"],
    ["newer date", "Sun, 02 Aug 2026 12:00:00 GMT"],
  ])("serves the range when a %s If-Range matches", async (_name, validator) => {
    const bucket = bucketWith(objectBody({ offset: 2, length: 4 }));
    const response = await serveAudio(new Request(URL, {
      headers: { range: "bytes=2-5", "if-range": validator },
    }), bucket);

    expect(response.status).toBe(206);
    expect(bucket.get).toHaveBeenCalledWith(KEY, { range: expect.any(Headers) });
  });

  it("ignores unsupported multi-range requests instead of returning a false 416", async () => {
    const bucket = bucketWith();
    const response = await serveAudio(new Request(URL, {
      headers: { range: "bytes=0-1,4-5" },
    }), bucket);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-range")).toBeNull();
    expect(response.headers.get("content-length")).toBe("10");
    expect(bucket.get).toHaveBeenCalledWith(KEY, undefined);
    expect(bucket.head).not.toHaveBeenCalled();
  });

  it("reports the object size and disables caching for an unsatisfiable range", async () => {
    const bucket = {
      get: vi.fn().mockRejectedValue(new Error("Invalid range")),
      head: vi.fn().mockResolvedValue(objectMetadata()),
    } as unknown as R2Bucket;
    const response = await serveAudio(new Request(URL, { headers: { range: "bytes=99-100" } }), bucket);

    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */10");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("cdn-cache-control")).toBeNull();
    expect(response.headers.get("cache-tag")).toBeNull();
  });

  it("fails closed and uncacheably when an object is absent from R2", async () => {
    const bucket = bucketWith(null);
    const response = await serveAudio(new Request(URL), bucket);

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(bucket.get).toHaveBeenCalledOnce();
  });

  it("returns an uncacheable 503 for a storage failure", async () => {
    const bucket = { get: vi.fn().mockRejectedValue(new Error("R2 unavailable")) } as unknown as R2Bucket;
    const response = await serveAudio(new Request(URL), bucket);

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("does not misreport a valid range's storage failure as 416", async () => {
    const bucket = {
      get: vi.fn().mockRejectedValue(new Error("R2 unavailable")),
      head: vi.fn().mockResolvedValue(objectMetadata()),
    } as unknown as R2Bucket;
    const response = await serveAudio(new Request(URL, { headers: { range: "bytes=2-5" } }), bucket);

    expect(response.status).toBe(503);
    expect(response.headers.get("content-range")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("rejects unsupported methods and paths without touching R2", async () => {
    const bucket = bucketWith();
    const method = await serveAudio(new Request(URL, { method: "POST" }), bucket);
    const path = await serveAudio(new Request("https://readthebible.nyc/api/audio/nlt/JHN/003.mp3"), bucket);

    expect(method.status).toBe(405);
    expect(method.headers.get("allow")).toBe("GET, HEAD");
    expect(method.headers.get("cache-control")).toBe("private, no-store");
    expect(path.status).toBe(404);
    expect(path.headers.get("cache-control")).toBe("private, no-store");
    expect(bucket.get).not.toHaveBeenCalled();
    expect(bucket.head).not.toHaveBeenCalled();
  });
});
