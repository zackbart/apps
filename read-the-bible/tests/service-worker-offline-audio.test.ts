import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";
import { AUDIO_ASSET_VERSION } from "../src/audio";

const origin = "https://readthebible.test";
const audioPath = `/api/audio/${AUDIO_ASSET_VERSION}/bsb/JHN/003.mp3`;
const audioUrl = `${origin}${audioPath}`;
const template = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

const inject = (source: string, marker: string, urls: string[]): string => {
  const markerAt = source.indexOf(marker);
  const arrayStart = source.indexOf("[", markerAt + marker.length);
  const arrayEnd = source.indexOf("];", arrayStart);
  return `${source.slice(0, arrayStart)}${JSON.stringify(urls)}${source.slice(arrayEnd + 1)}`;
};

const builtWorker = (): string => {
  let source = inject(template, "/* __PRECACHE_MANIFEST__ */", []);
  source = inject(source, "/* __CORE_FONT_MANIFEST__ */", []);
  source = inject(source, "/* __FONT_MANIFEST__ */", []);
  return source
    .replace("__SHELL_VERSION__", "offline-test")
    .replace("__AUDIO_ASSET_VERSION__", AUDIO_ASSET_VERSION);
};

const requestUrl = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : new URL(String(input), origin).href;

class MemoryCache {
  entries = new Map<string, Response>();
  async match(input: RequestInfo | URL): Promise<Response | undefined> {
    return this.entries.get(requestUrl(input))?.clone();
  }
  async put(input: RequestInfo | URL, response: Response): Promise<void> {
    this.entries.set(requestUrl(input), response.clone());
  }
  async addAll(): Promise<void> {}
  async keys(): Promise<Request[]> { return [...this.entries.keys()].map((url) => new Request(url)); }
  async delete(input: RequestInfo | URL): Promise<boolean> { return this.entries.delete(requestUrl(input)); }
}

class MemoryCacheStorage {
  stores = new Map<string, MemoryCache>();
  async open(name: string): Promise<MemoryCache> {
    let cache = this.stores.get(name);
    if (!cache) {
      cache = new MemoryCache();
      this.stores.set(name, cache);
    }
    return cache;
  }
  async keys(): Promise<string[]> { return [...this.stores.keys()]; }
  async delete(name: string): Promise<boolean> { return this.stores.delete(name); }
  async match(input: RequestInfo | URL, options?: { cacheName?: string }): Promise<Response | undefined> {
    if (options?.cacheName) return this.stores.get(options.cacheName)?.match(input);
    for (const cache of this.stores.values()) {
      const response = await cache.match(input);
      if (response) return response;
    }
    return undefined;
  }
}

const loadWorker = (caches: MemoryCacheStorage, fetcher: typeof fetch) => {
  const listeners = new Map<string, (event: never) => void>();
  const self = {
    location: { origin },
    clients: { claim: async () => undefined, matchAll: async () => [], openWindow: async () => undefined },
    registration: { showNotification: async () => undefined },
    addEventListener: (type: string, listener: (event: never) => void) => listeners.set(type, listener),
  };
  runInNewContext(builtWorker(), {
    self, caches, fetch: fetcher, Request, Response, Headers, URL, Set, RegExp, Promise,
  });
  return {
    request: (path: string, init?: RequestInit): Promise<Response | undefined> => {
      let pending: Promise<Response> | undefined;
      listeners.get("fetch")?.({
        request: new Request(new URL(path, origin), init),
        respondWith: (response: Promise<Response>) => { pending = response; },
      } as never);
      return pending ?? Promise.resolve(undefined);
    },
  };
};

const storedAudio = (body = "0123456789"): Response => new Response(body, {
  status: 200,
  headers: {
    "content-type": "audio/mpeg",
    "content-length": String(body.length),
    etag: '"offline-etag"',
    "last-modified": "Thu, 06 Aug 2026 12:00:00 GMT",
    "x-offline-audio-date": "2026-08-06",
    "x-offline-audio-translation": "bsb",
    "x-offline-audio-version": AUDIO_ASSET_VERSION,
  },
});

describe("service-worker offline audio", () => {
  test("serves a verified full object and HEAD without network access", async () => {
    const caches = new MemoryCacheStorage();
    await (await caches.open("audio-offline-v1")).put(audioUrl, storedAudio());
    const fetcher = vi.fn(async () => { throw new Error("offline"); });
    const worker = loadWorker(caches, fetcher);

    const full = await worker.request(audioPath);
    expect(full?.status).toBe(200);
    expect(full?.headers.get("content-length")).toBe("10");
    expect(await full?.text()).toBe("0123456789");

    const head = await worker.request(audioPath, { method: "HEAD", headers: { range: "bytes=2-4" } });
    expect(head?.status).toBe(200);
    expect(head?.body).toBeNull();
    expect(head?.headers.get("accept-ranges")).toBe("bytes");
    expect(head?.headers.get("content-length")).toBe("10");
    expect(fetcher).not.toHaveBeenCalled();
  });

  test.each([
    ["bounded", "bytes=2-5", "2345", "bytes 2-5/10"],
    ["open ended", "bytes=6-", "6789", "bytes 6-9/10"],
    ["suffix", "bytes=-3", "789", "bytes 7-9/10"],
    ["clipped end", "bytes=8-99", "89", "bytes 8-9/10"],
    ["large suffix", "bytes=-99", "0123456789", "bytes 0-9/10"],
  ])("synthesizes a correct 206 for a %s range", async (_name, range, body, contentRange) => {
    const caches = new MemoryCacheStorage();
    await (await caches.open("audio-offline-v1")).put(audioUrl, storedAudio());
    const worker = loadWorker(caches, async () => { throw new Error("offline"); });

    const response = await worker.request(audioPath, { headers: { range } });
    expect(response?.status).toBe(206);
    expect(response?.headers.get("content-range")).toBe(contentRange);
    expect(response?.headers.get("content-length")).toBe(String(body.length));
    expect(response?.headers.get("accept-ranges")).toBe("bytes");
    expect(await response?.text()).toBe(body);
  });

  test.each([
    "bytes=", "bytes=-", "bytes=-0", "bytes=10-", "bytes=8-7",
    "items=0-1", "bytes=NaN-3", "bytes=1.5-3",
  ])("returns a bodyless 416 for malformed or unsatisfiable %s", async (range) => {
    const caches = new MemoryCacheStorage();
    await (await caches.open("audio-offline-v1")).put(audioUrl, storedAudio());
    const worker = loadWorker(caches, async () => { throw new Error("offline"); });

    const response = await worker.request(audioPath, { headers: { range } });
    expect(response?.status).toBe(416);
    expect(response?.body).toBeNull();
    expect(response?.headers.get("content-range")).toBe("bytes */10");
    expect(response?.headers.get("content-length")).toBe("0");
  });

  test("ignores a multi-range request and returns the complete representation", async () => {
    const caches = new MemoryCacheStorage();
    await (await caches.open("audio-offline-v1")).put(audioUrl, storedAudio());
    const worker = loadWorker(caches, async () => { throw new Error("offline"); });

    const response = await worker.request(audioPath, { headers: { range: "bytes=0-1,4-5" } });
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-range")).toBeNull();
    expect(await response?.text()).toBe("0123456789");
  });

  test("honors If-Range and otherwise returns the complete representation", async () => {
    const caches = new MemoryCacheStorage();
    await (await caches.open("audio-offline-v1")).put(audioUrl, storedAudio());
    const worker = loadWorker(caches, async () => { throw new Error("offline"); });

    const matched = await worker.request(audioPath, { headers: { range: "bytes=2-3", "if-range": '"offline-etag"' } });
    expect(matched?.status).toBe(206);
    expect(await matched?.text()).toBe("23");

    const changed = await worker.request(audioPath, { headers: { range: "bytes=2-3", "if-range": '"old"' } });
    expect(changed?.status).toBe(200);
    expect(await changed?.text()).toBe("0123456789");
  });

  test("does not reuse a different version or unversioned cache key", async () => {
    const caches = new MemoryCacheStorage();
    const cache = await caches.open("audio-offline-v1");
    await cache.put(`${origin}/api/audio/old-version/bsb/JHN/003.mp3`, storedAudio());
    await cache.put(`${origin}/api/audio/bsb/JHN/003.mp3`, storedAudio());
    const fetcher = vi.fn(async () => new Response("network", { status: 200 }));
    const worker = loadWorker(caches, fetcher);

    const response = await worker.request(audioPath);
    expect(await response?.text()).toBe("network");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  test("falls back to the network when the stored response is truncated", async () => {
    const caches = new MemoryCacheStorage();
    const truncated = storedAudio("0123");
    truncated.headers.set("content-length", "10");
    await (await caches.open("audio-offline-v1")).put(audioUrl, truncated);
    const fetcher = vi.fn(async () => new Response("network", { status: 200 }));
    const worker = loadWorker(caches, fetcher);

    const response = await worker.request(audioPath, { headers: { range: "bytes=0-1" } });
    expect(await response?.text()).toBe("network");
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
