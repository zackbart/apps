import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";

const origin = "https://readthebible.test";
const shellPages = ["/", "/about", "/preferences"];
const template = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

const inject = (source: string, marker: string, urls: string[]): string => {
  const markerAt = source.indexOf(marker);
  const arrayStart = source.indexOf("[", markerAt + marker.length);
  const arrayEnd = source.indexOf("];", arrayStart);
  return `${source.slice(0, arrayStart)}${JSON.stringify(urls)}${source.slice(arrayEnd + 1)}`;
};

const builtWorker = (version: string, shell: string[], coreFonts: string[], fonts: string[]): string => {
  const completeShell = [...new Set([...shellPages, ...shell])];
  let source = inject(template, "/* __PRECACHE_MANIFEST__ */", completeShell);
  source = inject(source, "/* __CORE_FONT_MANIFEST__ */", coreFonts);
  source = inject(source, "/* __FONT_MANIFEST__ */", fonts);
  return source.replace("__SHELL_VERSION__", version);
};

const requestUrl = (input: RequestInfo | URL): string => {
  if (input instanceof Request) return input.url;
  return new URL(String(input), origin).href;
};

const buildDocument = (version: string): string =>
  `<!doctype html><html><head><meta name="read-the-bible-build" content="${version}"></head></html>`;

const assetResponse = (request: RequestInfo | URL, version: string, body = "asset"): Response =>
  new Response(shellPages.some((path) => requestUrl(request) === new URL(path, origin).href)
    ? buildDocument(version)
    : body);

class MemoryCache {
  entries = new Map<string, Response>();

  constructor(private readonly fetcher: typeof fetch) {}

  async match(input: RequestInfo | URL): Promise<Response | undefined> {
    return this.entries.get(requestUrl(input))?.clone();
  }

  async put(input: RequestInfo | URL, response: Response): Promise<void> {
    this.entries.set(requestUrl(input), response.clone());
  }

  async addAll(inputs: RequestInfo[]): Promise<void> {
    // Cache.addAll is atomic: fetch every resource before committing any.
    const fetched = await Promise.all(inputs.map(async (input) => {
      const request = input instanceof Request ? input : new Request(requestUrl(input));
      const response = await this.fetcher(request);
      if (!response.ok) throw new Error(`Fetch failed: ${requestUrl(input)}`);
      return [input, response] as const;
    }));
    for (const [input, response] of fetched) await this.put(input, response);
  }

  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((url) => new Request(url));
  }

  async delete(input: RequestInfo | URL): Promise<boolean> {
    return this.entries.delete(requestUrl(input));
  }
}

class MemoryCacheStorage {
  readonly stores = new Map<string, MemoryCache>();

  constructor(private readonly fetcher: typeof fetch) {}

  async open(name: string): Promise<MemoryCache> {
    let cache = this.stores.get(name);
    if (!cache) {
      cache = new MemoryCache(this.fetcher);
      this.stores.set(name, cache);
    }
    return cache;
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }
}

const loadWorker = (source: string, caches: MemoryCacheStorage, fetcher: typeof fetch) => {
  const listeners = new Map<string, (event: never) => void>();
  const notifications: Array<{ title: string; options: Record<string, unknown> }> = [];
  let claims = 0;
  const self = {
    location: { origin },
    clients: {
      claim: async () => { claims += 1; },
      matchAll: async () => [],
      openWindow: async () => undefined,
    },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        notifications.push({ title, options });
      },
    },
    addEventListener: (type: string, listener: (event: never) => void) => listeners.set(type, listener),
  };
  runInNewContext(source, { self, caches, fetch: fetcher, Request, Response, URL, Set, Promise });

  const waitFor = async (type: "install" | "activate"): Promise<void> => {
    let pending: Promise<unknown> | undefined;
    listeners.get(type)?.({ waitUntil: (promise: Promise<unknown>) => { pending = promise; } } as never);
    await pending;
  };
  const request = async (path: string): Promise<Response | undefined> => {
    let pending: Promise<Response> | undefined;
    listeners.get("fetch")?.({
      request: new Request(new URL(path, origin)),
      respondWith: (response: Promise<Response>) => { pending = response; },
    } as never);
    return pending;
  };
  const navigate = async (path: string): Promise<Response | undefined> => {
    let pending: Promise<Response> | undefined;
    listeners.get("fetch")?.({
      request: { method: "GET", mode: "navigate", url: new URL(path, origin).href },
      respondWith: (response: Promise<Response>) => { pending = response; },
    } as never);
    return pending;
  };
  const cacheFont = async (font: string): Promise<void> => {
    let pending: Promise<unknown> | undefined;
    listeners.get("message")?.({
      data: { type: "cache-font", font },
      waitUntil: (promise: Promise<unknown>) => { pending = promise; },
    } as never);
    await pending;
  };
  const push = async (data?: { json: () => unknown }): Promise<void> => {
    let pending: Promise<unknown> | undefined;
    listeners.get("push")?.({
      data,
      waitUntil: (promise: Promise<unknown>) => { pending = promise; },
    } as never);
    await pending;
  };
  return { waitFor, request, navigate, cacheFont, push, notifications, claims: () => claims };
};

describe("service-worker legacy page redirects", () => {
  test("redirects an offline /plan bookmark to cached About", async () => {
    const fetcher = async (request: RequestInfo | URL) => assetResponse(request, "one");
    const caches = new MemoryCacheStorage(fetcher);
    const worker = loadWorker(builtWorker("one", [], [], []), caches, fetcher);
    await worker.waitFor("install");

    const response = await worker.navigate("/plan");

    expect(response?.status).toBe(302);
    expect(response?.headers.get("location")).toBe(`${origin}/about`);
    expect(await (await caches.open("shell-one")).match("/about")).toBeDefined();
  });
});

describe("service-worker push fallback", () => {
  test.each([
    ["empty", undefined],
    ["malformed", { json: () => { throw new SyntaxError("invalid JSON"); } }],
  ])("uses plan-neutral copy for an %s payload", async (_label, data) => {
    const fetcher = async () => new Response("unused");
    const worker = loadWorker(builtWorker("push", [], [], []), new MemoryCacheStorage(fetcher), fetcher);

    await worker.push(data);

    expect(worker.notifications).toHaveLength(1);
    expect(worker.notifications[0].title).toBe("Today’s reading is ready");
    expect(worker.notifications[0].options.body).toBe("Today’s reading is waiting.");
    expect(JSON.stringify(worker.notifications[0])).not.toMatch(/ten|list/i);
  });
});

describe("service-worker font cache", () => {
  test("precaches only core fonts and lazy-caches optional fonts", async () => {
    const fetched: string[] = [];
    const fetcher = async (request: RequestInfo | URL) => {
      fetched.push(requestUrl(request));
      return assetResponse(request, "one");
    };
    const caches = new MemoryCacheStorage(fetcher);
    const worker = loadWorker(builtWorker(
      "one", ["/", "/_astro/app.one.js"],
      ["/_astro/lexend.hash.woff2", "/_astro/crimson.hash.woff2"],
      ["/_astro/lexend.hash.woff2", "/_astro/crimson.hash.woff2", "/_astro/lora-latin.hash.woff2"],
    ), caches, fetcher);

    await worker.waitFor("install");
    const fonts = await caches.open("fonts-v1");
    expect((await fonts.keys()).map((request) => request.url).sort()).toEqual([
      `${origin}/_astro/crimson.hash.woff2`,
      `${origin}/_astro/lexend.hash.woff2`,
    ]);

    await worker.cacheFont("lora");
    expect((await fonts.keys()).map((request) => request.url).sort()).toEqual([
      `${origin}/_astro/crimson.hash.woff2`,
      `${origin}/_astro/lexend.hash.woff2`,
      `${origin}/_astro/lora-latin.hash.woff2`,
    ]);
    expect(fetched).toContain(`${origin}/_astro/lora-latin.hash.woff2`);
  });

  test("retains current used fonts across deploys and garbage-collects removed hashes", async () => {
    const fetched: string[] = [];
    let servedVersion = "one";
    const fetcher = async (request: RequestInfo | URL) => {
      fetched.push(requestUrl(request));
      return assetResponse(request, servedVersion);
    };
    const caches = new MemoryCacheStorage(fetcher);
    await (await caches.open("reading-data-v1")).put("/__retired-snapshot", new Response("retired"));
    await (await caches.open("reading-data-v2")).put("/__current-snapshot", new Response("current"));
    const first = loadWorker(builtWorker(
      "one", ["/"], ["/_astro/lexend.same.woff2"],
      ["/_astro/lexend.same.woff2", "/_astro/lora-latin.same.woff2", "/_astro/cardo-latin.old.woff2"],
    ), caches, fetcher);
    await first.waitFor("install");
    await first.cacheFont("lora");
    await first.cacheFont("cardo");
    const fetchedBeforeDeploy = fetched.length;

    const second = loadWorker(builtWorker(
      "two", ["/"], ["/_astro/lexend.same.woff2"],
      ["/_astro/lexend.same.woff2", "/_astro/lora-latin.same.woff2", "/_astro/cardo-latin.new.woff2"],
    ), caches, fetcher);
    servedVersion = "two";
    await second.waitFor("install");
    // The shared persistent cache means an unchanged core font is not fetched
    // again during a later worker's installation.
    expect(fetched.slice(fetchedBeforeDeploy)).toEqual(
      shellPages.map((path) => new URL(path, origin).href),
    );
    await second.waitFor("activate");

    const fontUrls = (await (await caches.open("fonts-v1")).keys()).map((request) => request.url).sort();
    expect(fontUrls).toEqual([
      `${origin}/_astro/lexend.same.woff2`,
      `${origin}/_astro/lora-latin.same.woff2`,
    ]);
    expect(await caches.keys()).toEqual(expect.arrayContaining(["fonts-v1", "shell-two"]));
    expect(await caches.keys()).not.toContain("shell-one");
    expect(await caches.keys()).not.toContain("reading-data-v1");
    expect(await caches.keys()).toContain("reading-data-v2");
    expect(second.claims()).toBe(1);
  });

  test("migrates current optional fonts from the pre-feature shell before deleting it", async () => {
    const fetched: string[] = [];
    const fetcher = async (request: RequestInfo | URL) => {
      fetched.push(requestUrl(request));
      return assetResponse(request, "new", `network:${requestUrl(request)}`);
    };
    const caches = new MemoryCacheStorage(fetcher);
    const oldShell = await caches.open("shell-before-fonts-v1");
    await oldShell.put("/_astro/lora-latin.same.woff2", new Response("old-shell-lora"));
    await oldShell.put("/_astro/cardo-latin.removed.woff2", new Response("old-shell-cardo"));

    const worker = loadWorker(builtWorker(
      "new", ["/"], ["/_astro/lexend.new.woff2"],
      ["/_astro/lexend.new.woff2", "/_astro/lora-latin.same.woff2"],
    ), caches, fetcher);
    await worker.waitFor("install");
    expect(fetched).not.toContain(`${origin}/_astro/lora-latin.same.woff2`);
    await worker.waitFor("activate");

    const fonts = await caches.open("fonts-v1");
    expect(await (await fonts.match("/_astro/lora-latin.same.woff2"))?.text()).toBe("old-shell-lora");
    expect(await fonts.match("/_astro/cardo-latin.removed.woff2")).toBeUndefined();
    expect(await caches.keys()).not.toContain("shell-before-fonts-v1");
  });

  test("a migration copy failure rejects install and leaves the old shell intact", async () => {
    const fetcher = async (request: RequestInfo | URL) => assetResponse(request, "new", "network-asset");
    const caches = new MemoryCacheStorage(fetcher);
    const oldShell = await caches.open("shell-before-fonts-v1");
    await oldShell.put("/_astro/lora-latin.same.woff2", new Response("old-shell-lora"));
    const fonts = await caches.open("fonts-v1");
    fonts.put = async () => { throw new Error("quota exceeded"); };
    const worker = loadWorker(builtWorker(
      "new", ["/"], [], ["/_astro/lora-latin.same.woff2"],
    ), caches, fetcher);

    await expect(worker.waitFor("install")).rejects.toThrow("quota exceeded");
    expect(await caches.keys()).toContain("shell-before-fonts-v1");
    expect(await (await oldShell.match("/_astro/lora-latin.same.woff2"))?.text()).toBe("old-shell-lora");
  });

  test("serves a canonical cached font offline even when the request has a query string", async () => {
    const fetcher = async () => { throw new Error("offline"); };
    const caches = new MemoryCacheStorage(fetcher);
    const fonts = await caches.open("fonts-v1");
    await fonts.put("/_astro/lora-latin.hash.woff2", new Response("cached-font"));
    const worker = loadWorker(builtWorker(
      "one", ["/"], [], ["/_astro/lora-latin.hash.woff2"],
    ), caches, fetcher);

    const response = await worker.request("/_astro/lora-latin.hash.woff2?probe=1");

    expect(await response?.text()).toBe("cached-font");
  });

  test("returns a valid network font when persistence fails", async () => {
    const fetcher = async () => new Response("network-font");
    const caches = new MemoryCacheStorage(fetcher);
    const fonts = await caches.open("fonts-v1");
    fonts.put = async () => { throw new Error("quota exceeded"); };
    const worker = loadWorker(builtWorker(
      "one", ["/"], [], ["/_astro/lora-latin.hash.woff2"],
    ), caches, fetcher);

    const response = await worker.request("/_astro/lora-latin.hash.woff2");

    expect(await response?.text()).toBe("network-font");
  });

  test("a failed optional-font request cannot fail installation or poison the cache", async () => {
    const optional = `${origin}/_astro/lora-latin.hash.woff2`;
    const fetcher = async (request: RequestInfo | URL) => {
      if (requestUrl(request) === optional) return new Response("asset", { status: 503 });
      return assetResponse(request, "one");
    };
    const caches = new MemoryCacheStorage(fetcher);
    const worker = loadWorker(builtWorker(
      "one", ["/"], ["/_astro/lexend.hash.woff2"],
      ["/_astro/lexend.hash.woff2", "/_astro/lora-latin.hash.woff2"],
    ), caches, fetcher);

    await expect(worker.waitFor("install")).resolves.toBeUndefined();
    await expect(worker.cacheFont("lora")).rejects.toThrow("Fetch failed");
    expect(await (await caches.open("fonts-v1")).match("/_astro/lora-latin.hash.woff2")).toBeUndefined();
  });
});

describe("service-worker shell consistency", () => {
  test("rejects and removes a candidate shell whose root belongs to another build", async () => {
    const requested: Request[] = [];
    const fetcher = async (request: RequestInfo | URL) => {
      requested.push(request as Request);
      return assetResponse(request, "old");
    };
    const caches = new MemoryCacheStorage(fetcher);
    const oldShell = await caches.open("shell-old");
    await oldShell.put("/", new Response(buildDocument("old")));
    const worker = loadWorker(builtWorker(
      "new", ["/", "/_astro/app.new.js"], [], [],
    ), caches, fetcher);

    await expect(worker.waitFor("install")).rejects.toThrow(
      "Shell build mismatch for /: expected new, found old",
    );

    expect(await caches.keys()).toContain("shell-old");
    expect(await caches.keys()).not.toContain("shell-new");
    expect(await (await oldShell.match("/"))?.text()).toBe(buildDocument("old"));
    expect(requested.every((request) => request.cache === "reload")).toBe(true);
    expect(worker.claims()).toBe(0);
  });

  test("cleans a shell with no build marker and can install cleanly on retry", async () => {
    let root = "<!doctype html><html><head></head></html>";
    const fetcher = async (request: RequestInfo | URL) =>
      new Response(shellPages.some((path) => requestUrl(request) === new URL(path, origin).href)
        ? root
        : "asset");
    const caches = new MemoryCacheStorage(fetcher);
    await (await caches.open("shell-old")).put("/", new Response(buildDocument("old")));
    const source = builtWorker("new", ["/", "/_astro/app.new.js"], [], []);

    const failed = loadWorker(source, caches, fetcher);
    await expect(failed.waitFor("install")).rejects.toThrow(
      "Shell build mismatch for /: expected new, found missing",
    );
    expect(await caches.keys()).not.toContain("shell-new");

    root = "<html><head><meta content='new' name='read-the-bible-build'></head></html>";
    const retry = loadWorker(source, caches, fetcher);
    await expect(retry.waitFor("install")).resolves.toBeUndefined();
    expect(await caches.keys()).toContain("shell-new");
    await retry.waitFor("activate");
    expect(await caches.keys()).not.toContain("shell-old");
    expect(retry.claims()).toBe(1);
  });

  test("rejects a stale secondary HTML page even when the root is current", async () => {
    const fetcher = async (request: RequestInfo | URL) => {
      const url = requestUrl(request);
      if (url === `${origin}/preferences`) return new Response(buildDocument("old"));
      return assetResponse(request, "new");
    };
    const caches = new MemoryCacheStorage(fetcher);
    const worker = loadWorker(builtWorker("new", ["/_astro/app.new.js"], [], []), caches, fetcher);

    await expect(worker.waitFor("install")).rejects.toThrow(
      "Shell build mismatch for /preferences: expected new, found old",
    );
    expect(await caches.keys()).not.toContain("shell-new");
  });
});
