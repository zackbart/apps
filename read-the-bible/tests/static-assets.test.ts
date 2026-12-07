import { describe, expect, test } from "vitest";
import { corpusObjects, serveAppleAssociation, serveHashedAsset } from "../src/index";

const request = new Request("https://readthebible.test/_astro/app.hash.js");
const corpusRequest = new Request("https://readthebible.test/offline/corpora/esv.hash.json.gz");

describe("hashed asset cache gateway", () => {
  test("keeps successful content immutable at the browser and CDN", async () => {
    const assets = {
      fetch: async () => new Response("export const ready = true", {
        headers: {
          "cache-control": "public, max-age=0, must-revalidate",
          "content-type": "text/javascript",
          etag: '"asset"',
        },
      }),
    } as Fetcher;

    const response = await serveHashedAsset(request, assets);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("cdn-cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("content-type")).toBe("text/javascript");
    expect(response.headers.get("etag")).toBe('"asset"');
    expect(await response.text()).toBe("export const ready = true");
  });

  test("turns a missing release asset into an uncacheable retryable failure", async () => {
    const assets = {
      // Reproduce the live regression: `_headers` had attached an immutable
      // one-year policy to the missing asset's 404 response.
      fetch: async () => new Response(null, {
        status: 404,
        headers: {
          "cache-control": "public, max-age=31536000, immutable",
          expires: "Fri, 07 Aug 2027 00:00:00 GMT",
        },
      }),
    } as Fetcher;

    const response = await serveHashedAsset(request, assets);

    expect(response.status).toBe(503);
    expect(response.statusText).toBe("Service Unavailable");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("cdn-cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("1");
    expect(response.headers.has("expires")).toBe(false);
  });

  test("applies the same success-only cache contract to Bible corpora", async () => {
    const success = await serveHashedAsset(corpusRequest, {
      fetch: async () => new Response("compressed Bible"),
    } as Fetcher);
    const missing = await serveHashedAsset(corpusRequest, {
      fetch: async () => new Response(null, { status: 404 }),
    } as Fetcher);

    expect(success.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(missing.status).toBe(503);
    expect(missing.headers.get("cache-control")).toBe("no-store");
  });

  test("keeps a conditional 304 immutable", async () => {
    const assets = {
      fetch: async () => new Response(null, {
        status: 304,
        headers: { etag: '"asset"' },
      }),
    } as Fetcher;

    const response = await serveHashedAsset(request, assets);

    expect(response.status).toBe(304);
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("cdn-cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("etag")).toBe('"asset"');
  });

  test("preserves a non-404 failure while preventing negative caching", async () => {
    const assets = {
      fetch: async () => new Response("upstream failure", {
        status: 502,
        headers: { "cache-control": "public, max-age=31536000, immutable" },
      }),
    } as Fetcher;

    const response = await serveHashedAsset(request, assets);

    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("cdn-cache-control")).toBe("no-store");
    expect(response.headers.has("retry-after")).toBe(false);
    expect(await response.text()).toBe("upstream failure");
  });
});

describe("Apple association asset gateway", () => {
  test("serves the extensionless association file as JSON", async () => {
    const response = await serveAppleAssociation(
      new Request("https://readthebible.nyc/.well-known/apple-app-site-association"),
      {
        fetch: async () => new Response('{"applinks":{}}', {
          headers: { "content-type": "application/octet-stream" },
        }),
      } as Fetcher,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await response.json()).toEqual({ applinks: {} });
  });

  test("does not cache a missing association file", async () => {
    const response = await serveAppleAssociation(
      new Request("https://readthebible.nyc/apple-app-site-association"),
      { fetch: async () => new Response(null, { status: 404 }) } as Fetcher,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("R2-backed Bible corpora", () => {
  const corpusBucket = (stored: Record<string, string>) => ({
    get: async (key: string) => key in stored
      ? { httpEtag: '"corpus"', size: stored[key].length, uploaded: new Date(0), body: new Response(stored[key]).body }
      : null,
  }) as unknown as R2Bucket;
  const bucket = corpusBucket({ "corpora/esv.hash.json.gz": "compressed Bible" });

  test("serves a published corpus with the immutable contract", async () => {
    const response = await serveHashedAsset(corpusRequest, corpusObjects(bucket));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/gzip");
    expect(response.headers.get("etag")).toBe('"corpus"');
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await response.text()).toBe("compressed Bible");
  });

  test("answers a matching conditional request with 304", async () => {
    const conditional = new Request(corpusRequest, { headers: { "if-none-match": '"corpus"' } });
    const response = await serveHashedAsset(conditional, corpusObjects(bucket));

    expect(response.status).toBe(304);
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  test("fails a stale If-Match with an uncacheable 412", async () => {
    const stale = new Request(corpusRequest, { headers: { "if-match": '"other"' } });
    const response = await serveHashedAsset(stale, corpusObjects(bucket));

    expect(response.status).toBe(412);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("turns a storage failure into a retryable 503", async () => {
    const failing = { get: async () => { throw new Error("R2 unavailable"); } } as unknown as R2Bucket;
    const response = await serveHashedAsset(corpusRequest, corpusObjects(failing));

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("1");
  });

  test("treats an unpublished or nested name as a retryable miss", async () => {
    for (const path of ["/offline/corpora/niv.other.json.gz", "/offline/corpora/../seed/esv.sql", "/offline/corpora/"]) {
      const response = await serveHashedAsset(new Request(`https://readthebible.test${path}`), corpusObjects(bucket));
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});
