import { expect, test, type Page } from "@playwright/test";
import { AUDIO_ASSET_VERSION } from "../../src/audio";

const books = ["GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA"];
const readings = (translation = "bsb", count = books.length) => books.slice(0, count).map((bookCode, index) => ({
  listId: index + 1,
  listName: `List ${index + 1}`,
  reference: `${bookCode} ${index + 1}`,
  bookCode,
  chapter: index + 1,
  verses: [{ verse: 1, text: `${bookCode} test verse.` }],
  audio: {
    url: `/api/audio/${translation}/${bookCode}/${String(index + 1).padStart(3, "0")}.mp3`,
    assetUrl: `/api/audio/${AUDIO_ASSET_VERSION}/${translation}/${bookCode}/${String(index + 1).padStart(3, "0")}.mp3`,
    translation,
    translationName: translation === "bsb" ? "Berean Standard Bible" : "English Standard Version",
  },
}));

const payload = (translation = "bsb", date = "2026-08-06", count = books.length) => ({
  date,
  dateLabel: date === "2026-08-06" ? "August 6, 2026" : "August 7, 2026",
  rewindAvailable: 0,
  translation: {
    id: translation,
    shortName: translation.toUpperCase(),
    name: translation === "bsb" ? "Berean Standard Bible" : "English Standard Version",
    note: "Test translation.",
    href: "https://example.test/translation",
  },
  readings: readings(translation, count),
  profile: {
    email: "offline-audio@example.com",
    fontPreference: "crimson-pro",
    translationPreference: translation,
    timeZone: "America/Los_Angeles",
    deliveryHour: 6,
  },
});

const installPageRoutes = async (page: Page, count = books.length): Promise<void> => {
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: payload("bsb", "2026-08-06", count) }));
  await page.route("**/api/readings**", (route) => {
    const translation = new URL(route.request().url()).searchParams.get("translation") ?? "bsb";
    return route.fulfill({ json: payload(translation, "2026-08-06", count) });
  });
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));
};

const installAudioFetchHarness = async (page: Page, failedBook?: string, delayMs = 0, count = books.length): Promise<void> => {
  await page.addInitScript(({ version, testBooks, failOnce, delay, readingPayloads }) => {
    type Harness = {
      enabled: boolean;
      failed: boolean;
      requests: Array<{ method: string; book: string }>;
      finishResponse?: unknown;
      nextReadings?: unknown;
    };
    const testWindow = window as Window & { __offlineAudioTest?: Harness };
    const harness: Harness = { enabled: true, failed: false, requests: [] };
    testWindow.__offlineAudioTest = harness;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const requestedTranslation = url.searchParams.get("translation");
      if (url.pathname === "/api/profile/plan/finish" && harness.finishResponse) {
        return new Response(JSON.stringify(harness.finishResponse), { status:200, headers:{ "content-type":"application/json" } });
      }
      if (url.pathname === "/api/readings" && !requestedTranslation && harness.nextReadings) {
        return new Response(JSON.stringify(harness.nextReadings), { status:200, headers:{ "content-type":"application/json" } });
      }
      if (url.pathname === "/api/readings" && requestedTranslation && requestedTranslation in readingPayloads) {
        return new Response(JSON.stringify(readingPayloads[requestedTranslation as keyof typeof readingPayloads]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const match = url.pathname.match(
        new RegExp(`^/api/audio/${version}/(?:bsb|esv)/([0-9A-Z]{3})/\\d{3}\\.mp3$`),
      );
      if (!harness.enabled || !match || !testBooks.includes(match[1])) return nativeFetch(input, init);
      const book = match[1];
      harness.requests.push({ method: request.method, book });
      if (request.method === "GET" && book === failOnce && !harness.failed) {
        harness.failed = true;
        return new Response("interrupted", { status: 503 });
      }
      if (request.method === "GET" && delay > 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(resolve, delay);
          request.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
      const index = testBooks.indexOf(book);
      const bytes = new Uint8Array(1024 + index);
      bytes.fill(index + 1);
      const headers = {
        "content-type": "audio/mpeg",
        "content-length": String(bytes.byteLength),
        etag: `"${book.toLowerCase()}"`,
      };
      return new Response(request.method === "HEAD" ? null : bytes, { status: 200, headers });
    };
  }, {
    version: AUDIO_ASSET_VERSION,
    testBooks: books,
    failOnce: failedBook,
    delay: delayMs,
    readingPayloads: { bsb: payload("bsb", "2026-08-06", count), esv: payload("esv", "2026-08-06", count) },
  });
};

const openDownloads = async (page: Page): Promise<void> => {
  await page.goto("/");
  await expect(page.locator("#chapter-reference")).toHaveText("GEN 1");
  await page.locator("#chapter-listen").click();
  await page.locator("#audio-chapters").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("Listen without a connection", { timeout: 12_000 });
};

const confirmDownload = async (page: Page): Promise<void> => {
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("for 10 chapters");
  await page.locator("#offline-audio-primary").click();
};

test.beforeEach(async ({ page }) => {
  await installPageRoutes(page);
});

test("Preferences manages only today’s audio download lifecycle", async ({ page }) => {
  await page.addInitScript(() => {
    const nativeMatchMedia = window.matchMedia.bind(window);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => query === "(display-mode: standalone)"
        ? { matches: true, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true }
        : nativeMatchMedia(query),
    });
  });
  await installAudioFetchHarness(page);
  await page.route("**/api/profile", (route) => route.fulfill({ json: {
    email: "audio@example.com", emailsEnabled: false, emailContentPreference: "link",
    fontPreference: "crimson-pro", translationPreference: "bsb", translations: [],
    kindleAddresses: [], kindleEnabled: false, kindleSenderConfirmed: false, kindleSender: null,
    timeZone: "America/Los_Angeles", deliveryHour: 5, plan: null, planRevision: 0,
    planStates: [], history: [], finale: null, rewindAvailable: 0, lists: [], onboarding: "completed",
  } }));
  await page.route("**/offline/manifest.json", (route) => route.fulfill({ json: { schema: 1, editions: [] } }));

  await page.goto("/preferences");
  const summary = page.locator("#preferences-offline-audio-summary");
  const primary = page.locator("#preferences-offline-audio-primary");
  const secondary = page.locator("#preferences-offline-audio-secondary");
  await expect(summary).toHaveText("Listen without a connection", { timeout: 12_000 });
  await primary.click();
  await expect(summary).toContainText("for 10 chapters");
  await primary.click();
  await expect(summary).toHaveText("Today’s audio is downloaded");
  await expect(page.locator("#preferences-offline-audio-detail")).toContainText("August 6, 2026");
  await secondary.click();
  await expect(summary).toHaveText("Listen without a connection");
});

for (const count of [1, 2, 4]) {
  test(`downloads an explicit ${count}-chapter active day with correct copy`, async ({ page }) => {
    await page.unroute("**/api/bootstrap");
    await page.unroute("**/api/readings**");
    await installPageRoutes(page, count);
    await installAudioFetchHarness(page, undefined, 0, count);
    await openDownloads(page);

    await expect(page.locator("#offline-audio-detail")).toContainText(
      `today’s ${count} ${count === 1 ? "chapter" : "chapters"}`,
    );
    await page.locator("#offline-audio-primary").click();
    await expect(page.locator("#offline-audio-summary")).toContainText(
      `for ${count} ${count === 1 ? "chapter" : "chapters"}`,
    );
    expect(await page.evaluate(() => (window as Window & {
      __offlineAudioTest: { requests: Array<{ method: string }> };
    }).__offlineAudioTest.requests.filter((request) => request.method === "HEAD").length)).toBe(count);
    await page.locator("#offline-audio-primary").click();
    await expect(page.locator("#offline-audio-summary")).toHaveText("Today’s audio is downloaded");
    expect(await page.evaluate(() => (window as Window & {
      __offlineAudioTest: { requests: Array<{ method: string }> };
    }).__offlineAudioTest.requests.filter((request) => request.method === "GET").length)).toBe(count);
  });
}

test("requires confirmation, downloads all ten, and serves network-independent GET, HEAD, ranges, seek, and chapter advance", async ({ page, context, browserName }) => {
  await installAudioFetchHarness(page);
  await openDownloads(page);

  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("for 10 chapters");
  const requests = await page.evaluate(() => (window as Window & {
    __offlineAudioTest: { requests: Array<{ method: string; book: string }> };
  }).__offlineAudioTest.requests);
  expect(requests.filter((request) => request.method === "GET")).toHaveLength(0);
  expect(requests.filter((request) => request.method === "HEAD")).toHaveLength(10);

  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("Today’s audio is downloaded");
  expect(await page.evaluate(() => (window as Window & {
    __offlineAudioTest: { requests: Array<{ method: string; book: string }> };
  }).__offlineAudioTest.requests.filter((request) => request.method === "GET").length)).toBe(10);

  await page.evaluate(() => { (window as Window & { __offlineAudioTest: { enabled: boolean } }).__offlineAudioTest.enabled = false; });
  // Chromium's network emulation leaves its service worker running, which is
  // a faithful airplane-mode test. Playwright WebKit disables the worker along
  // with the network, so WebKit exercises the same stored responses with the
  // acquisition harness disabled; a cache miss still reaches local R2 and 404s.
  if (browserName === "chromium") await context.setOffline(true);
  const result = await page.evaluate(async ({ version }) => {
    const first = `/api/audio/${version}/bsb/GEN/001.mp3`;
    const second = `/api/audio/${version}/bsb/EXO/002.mp3`;
    const full = await fetch(first);
    const head = await fetch(first, { method: "HEAD" });
    const headBytes = await head.arrayBuffer();
    const range = await fetch(first, { headers: { range: "bytes=100-199" } });
    const suffix = await fetch(first, { headers: { range: "bytes=-12" } });
    const seek = await fetch(first, { headers: { range: "bytes=700-" } });
    const next = await fetch(second, { headers: { range: "bytes=0-31" } });
    const invalid = await fetch(first, { headers: { range: "bytes=99999-" } });
    return {
      full: [full.status, (await full.arrayBuffer()).byteLength],
      head: [head.status, head.headers.get("content-length"), headBytes.byteLength],
      range: [range.status, range.headers.get("content-range"), (await range.arrayBuffer()).byteLength],
      suffix: [suffix.status, suffix.headers.get("content-range"), (await suffix.arrayBuffer()).byteLength],
      seek: [seek.status, seek.headers.get("content-range"), (await seek.arrayBuffer()).byteLength],
      next: [next.status, next.headers.get("content-range"), (await next.arrayBuffer()).byteLength],
      invalid: [invalid.status, invalid.headers.get("content-range"), (await invalid.arrayBuffer()).byteLength],
    };
  }, { version: AUDIO_ASSET_VERSION });

  expect(result).toEqual({
    full: [200, 1024],
    head: [200, "1024", 0],
    range: [206, "bytes 100-199/1024", 100],
    suffix: [206, "bytes 1012-1023/1024", 12],
    seek: [206, "bytes 700-1023/1024", 324],
    next: [206, "bytes 0-31/1025", 32],
    invalid: [416, "bytes */1024", 0],
  });

  await page.evaluate(async () => {
    const cache = await caches.open("reading-data-v2");
    await cache.put("/__reading-test", new Response("snapshot"));
  });
  await page.locator("#offline-audio-secondary").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("Listen without a connection");
  expect(await page.evaluate(async () => ({
    audio: await caches.has("audio-offline-v1"),
    reading: await (await caches.open("reading-data-v2")).match("/__reading-test").then(Boolean),
  }))).toEqual({ audio: false, reading: true });
});

test("keeps a consistent partial download and retries only the failed chapter", async ({ page }) => {
  await installAudioFetchHarness(page, "LEV");
  await openDownloads(page);
  await confirmDownload(page);

  await expect(page.locator("#offline-audio-summary")).toHaveText("9 of 10 chapters downloaded");
  await expect(page.locator("#offline-audio-detail")).toContainText("1 chapter failed");
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("Today’s audio is downloaded");
  const recorded = await page.evaluate(() => (window as Window & {
    __offlineAudioTest: { requests: Array<{ method: string; book: string }> };
  }).__offlineAudioTest.requests);
  const gets = new Map<string, number>();
  for (const request of recorded.filter((request) => request.method === "GET")) {
    gets.set(request.book, (gets.get(request.book) ?? 0) + 1);
  }
  expect(gets.get("LEV")).toBe(2);
  for (const book of books.filter((book) => book !== "LEV")) expect(gets.get(book)).toBe(1);
});

test("refuses before download when the storage estimate cannot fit the day", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(StorageManager.prototype, "estimate", {
      configurable: true,
      value: async () => ({ quota: 2048, usage: 1024 }),
    });
  });
  await installAudioFetchHarness(page);
  await openDownloads(page);
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("Audio download could not continue");
  await expect(page.locator("#offline-audio-detail")).toContainText("does not have enough free storage");
  expect(await page.evaluate(() => (window as Window & {
    __offlineAudioTest: { requests: Array<{ method: string }> };
  }).__offlineAudioTest.requests.filter((request) => request.method === "GET").length)).toBe(0);
  expect(await page.evaluate(() => caches.has("audio-offline-v1"))).toBe(false);
});

test("cancel keeps a retryable manifest and delete removes it", async ({ page }) => {
  await installAudioFetchHarness(page, undefined, 500);
  await openDownloads(page);
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("for 10 chapters");
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("Downloading");
  await page.locator("#offline-audio-secondary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("of 10 chapters downloaded");
  await expect(page.locator("#offline-audio-detail")).toContainText("cancelled");
  expect(await page.evaluate(() => caches.has("audio-offline-v1"))).toBe(true);
  await page.locator("#offline-audio-secondary").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("Listen without a connection");
  expect(await page.evaluate(() => caches.has("audio-offline-v1"))).toBe(false);
});

test("mid-download quota exhaustion leaves a consistent removable partial state", async ({ page }) => {
  await installAudioFetchHarness(page);
  await openDownloads(page);
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("for 10 chapters");
  await page.evaluate(() => {
    const original = Cache.prototype.put;
    let audioWrites = 0;
    Cache.prototype.put = function (request: RequestInfo | URL, response: Response): Promise<void> {
      const url = request instanceof Request ? request.url : String(request);
      if (url.includes("/api/audio/") && ++audioWrites > 3) {
        return Promise.reject(new DOMException("Storage full", "QuotaExceededError"));
      }
      return original.call(this, request, response);
    };
  });
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("3 of 10 chapters downloaded");
  await expect(page.locator("#offline-audio-detail")).toContainText("Storage filled up");
  const manifest = await page.evaluate(async () => {
    const response = await caches.match("/__offline-audio/manifest.json", { cacheName: "audio-offline-v1" });
    return response?.json();
  }) as { complete: boolean; storedBytes: number; items: Array<{ complete: boolean }> };
  expect(manifest.complete).toBe(false);
  expect(manifest.storedBytes).toBe(1024 + 1025 + 1026);
  expect(manifest.items.filter((item) => item.complete)).toHaveLength(3);
  await page.locator("#offline-audio-secondary").click();
  expect(await page.evaluate(() => caches.has("audio-offline-v1"))).toBe(false);
});

test("translation and date changes never silently reuse the previous download", async ({ page, browserName }) => {
  await installAudioFetchHarness(page);
  await openDownloads(page);
  await confirmDownload(page);
  await expect(page.locator("#offline-audio-summary")).toHaveText("Today’s audio is downloaded");

  await page.evaluate(() => dispatchEvent(new CustomEvent("read-the-bible:translation-changed", {
    detail: { translation: "esv" },
  })));
  await expect(page.locator("#chapter-sub")).toContainText("English Standard Version");
  await expect(page.locator("#offline-audio-summary")).toHaveText("August 6, 2026 is downloaded");
  await expect(page.locator("#offline-audio-detail")).toContainText("Berean Standard Bible");

  // A controlled WebKit page's service-worker network bypasses Playwright's
  // mocked bootstrap route on reload. Translation isolation above still runs
  // in both engines; Chromium also exercises a mocked local-date rollover.
  if (browserName === "webkit") return;

  await page.unroute("**/api/bootstrap");
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: payload("bsb", "2026-08-07") }));
  await page.reload();
  await expect(page.locator("#chapter-reference")).toHaveText("GEN 1");
  await page.locator("#chapter-listen").click();
  await page.locator("#audio-chapters").click();
  await expect(page.locator("#offline-audio-summary")).toHaveText("August 6, 2026 is downloaded");

  await confirmDownload(page);
  await expect(page.locator("#offline-audio-summary")).toHaveText("Today’s audio is downloaded");
  await expect(page.locator("#offline-audio-detail")).toContainText("August 7, 2026");
  expect(await page.evaluate(() => (window as Window & {
    __offlineAudioTest: { requests: Array<{ method: string }> };
  }).__offlineAudioTest.requests.filter((request) => request.method === "GET").length)).toBe(10);
});

test("a translation change aborts an active download without stale state winning", async ({ page }) => {
  await installAudioFetchHarness(page, undefined, 400);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await openDownloads(page);
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("for 10 chapters");
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("Downloading");

  await page.evaluate(() => dispatchEvent(new CustomEvent("read-the-bible:translation-changed", {
    detail: { translation: "esv" },
  })));
  await expect(page.locator("#chapter-sub")).toContainText("English Standard Version");
  await expect(page.locator("#offline-audio-summary")).toHaveText("0 of 10 chapters saved from August 6, 2026");
  await expect(page.locator("#offline-audio-detail")).toContainText("Berean Standard Bible");
  expect(pageErrors).toEqual([]);

  const manifest = await page.evaluate(async () => {
    const response = await caches.match("/__offline-audio/manifest.json", { cacheName: "audio-offline-v1" });
    return response?.json();
  }) as { translation: string; complete: boolean };
  expect(manifest).toMatchObject({ translation: "bsb", complete: false });
});

test("finishing to a planless finale aborts an active download and retires stale completion", async ({ page }) => {
  await installAudioFetchHarness(page, undefined, 400);
  const final = {
    ...payload("bsb", "2026-08-06"),
    planRevision: 7,
    plan: {
      id:"chronological", name:"The Bible in a Year, Chronologically", shortName:"Chronological",
      kind:"finite", dailyLoad:"10 chapters", duration:"365 days", shape:"Start to finish, once",
      blurb:"The whole Bible.", method:[], attribution:"Curated", source:null, status:"active",
      startedOn:"2025-08-07", dayPosition:364, day:365, totalDays:365, isFinalDay:true,
      tracks:books.map((book, index) => ({ id:`track-${index}`, name:book, summary:"", kind:"finite", length:365 })),
    },
  };
  const finished = {
    ...final, readings:[], plan:null, planRevision:8, history:[], planStates:[],
    delivery:{ email:false, kindle:false, push:false, hour:6, timeZone:"America/Los_Angeles" },
    finale:{ id:"chronological", name:"The Bible in a Year, Chronologically", shortName:"Chronological",
      kind:"finite", dailyLoad:"10 chapters", duration:"365 days", shape:"Start to finish, once",
      blurb:"The whole Bible.", method:[], attribution:"Curated", source:null, totalDays:365, tracks:[],
      state:"finished", day:365, completedOn:"2026-08-06", stats:{ days:365, chapters:1189, uniqueBooks:66 } },
  };
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json:final }));
  await page.route("**/api/readings**", (route) => route.fulfill({ json:finished }));
  await page.route("**/api/profile/plan/finish", (route) => route.fulfill({ json:{ ok:true, planRevision:8 } }));
  await openDownloads(page);
  await page.evaluate(({ finishResponse, nextReadings }) => {
    const harness = (window as Window & { __offlineAudioTest: { finishResponse?:unknown; nextReadings?:unknown } }).__offlineAudioTest;
    harness.finishResponse = finishResponse; harness.nextReadings = nextReadings;
  }, { finishResponse:{ ok:true, planRevision:8 }, nextReadings:finished });
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("for 10 chapters");
  await page.locator("#offline-audio-primary").click();
  await expect(page.locator("#offline-audio-summary")).toContainText("Downloading");
  await page.locator("#audio-sheet-done").click();
  await page.locator("#audio-close").click();
  for (let index = 0; index < 9; index += 1) await page.locator("#dock-next").click();
  await page.locator("#finish-plan").click();
  await expect(page.getByRole("heading", { name:"You finished." })).toBeVisible();
  const requestsAtFinish = await page.evaluate(() => (window as Window & {
    __offlineAudioTest: { requests: Array<{ method:string }> };
  }).__offlineAudioTest.requests.filter(({ method }) => method === "GET").length);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as Window & {
    __offlineAudioTest: { requests: Array<{ method:string }> };
  }).__offlineAudioTest.requests.filter(({ method }) => method === "GET").length)).toBe(requestsAtFinish);
  const manifest = await page.evaluate(async () => {
    const response = await caches.match("/__offline-audio/manifest.json", { cacheName:"audio-offline-v1" });
    return response ? response.json() : null;
  }) as { complete?: boolean } | null;
  expect(manifest?.complete).not.toBe(true);
});

test("a complete old-corpus manifest is stale and cannot satisfy the current version", async ({ page }) => {
  const oldVersion = "2026-08-32k";
  expect(AUDIO_ASSET_VERSION).not.toBe(oldVersion);
  await installAudioFetchHarness(page);
  await openDownloads(page);
  await confirmDownload(page);
  await expect(page.locator("#offline-audio-summary")).toHaveText("Today’s audio is downloaded");

  await page.evaluate(async ({ currentVersion, previousVersion }) => {
    const cache = await caches.open("audio-offline-v1");
    const manifestResponse = await cache.match("/__offline-audio/manifest.json");
    if (!manifestResponse) throw new Error("Test manifest is missing");
    const manifest = await manifestResponse.json();
    for (const item of manifest.items) {
      const current = await cache.match(item.url);
      if (!current) throw new Error(`Test audio is missing: ${item.url}`);
      const oldUrl = item.url.replace(`/${currentVersion}/`, `/${previousVersion}/`);
      await cache.put(oldUrl, current);
      await cache.delete(item.url);
      item.url = oldUrl;
    }
    manifest.assetVersion = previousVersion;
    await cache.put("/__offline-audio/manifest.json", new Response(JSON.stringify(manifest), {
      headers: { "content-type": "application/json" },
    }));
  }, { currentVersion: AUDIO_ASSET_VERSION, previousVersion: oldVersion });

  await page.evaluate(() => dispatchEvent(new CustomEvent("read-the-bible:translation-changed", {
    detail: { translation: "bsb" },
  })));
  await expect(page.locator("#offline-audio")).toHaveAttribute("data-state", "stale");
  await expect(page.locator("#offline-audio-summary")).toHaveText("August 6, 2026 is downloaded");
  await expect(page.locator("#offline-audio-primary")).toHaveText("Download today’s audio");

  await confirmDownload(page);
  await expect(page.locator("#offline-audio-summary")).toHaveText("Today’s audio is downloaded");
  const result = await page.evaluate(async ({ version, previousVersion }) => {
    const cache = await caches.open("audio-offline-v1");
    const manifest = await (await cache.match("/__offline-audio/manifest.json"))!.json();
    return {
      version: manifest.assetVersion,
      currentStored: await cache.match(`/api/audio/${version}/bsb/GEN/001.mp3`).then(Boolean),
      previousStored: await cache.match(`/api/audio/${previousVersion}/bsb/GEN/001.mp3`).then(Boolean),
      gets: (window as Window & {
        __offlineAudioTest: { requests: Array<{ method: string }> };
      }).__offlineAudioTest.requests.filter((request) => request.method === "GET").length,
    };
  }, { version: AUDIO_ASSET_VERSION, previousVersion: oldVersion });
  expect(result).toEqual({
    version: AUDIO_ASSET_VERSION,
    currentStored: true,
    previousStored: false,
    gets: 20,
  });
});
