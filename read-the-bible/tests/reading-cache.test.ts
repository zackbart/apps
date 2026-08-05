import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bootstrap } from "../src/client/shared";

class MemoryCache {
  entries = new Map<string, Response>();
  private key(input: RequestInfo | URL): string {
    return input instanceof Request ? input.url : new URL(String(input), "https://readthebible.test").href;
  }
  async match(input: RequestInfo | URL): Promise<Response | undefined> {
    return this.entries.get(this.key(input))?.clone();
  }
  async put(input: RequestInfo | URL, response: Response): Promise<void> {
    this.entries.set(this.key(input), response.clone());
  }
  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(input: RequestInfo | URL): Promise<boolean> {
    return this.entries.delete(this.key(input));
  }
}

const storage = new Map<string, string>();
let cache = new MemoryCache();

const snapshot = (date: string): Bootstrap => ({
  date,
  dateLabel: date,
  rewindAvailable: 0,
  translation: { id: "esv", shortName: "ESV", name: "ESV", note: "", href: "/" },
  readings: Array.from({ length: 10 }, (_, index) => ({
    listId: index + 1,
    listName: `List ${index + 1}`,
    reference: `Book ${index + 1}`,
    verses: [{ verse: 1, text: "Text" }],
  })),
  profile: {
    email: null,
    fontPreference: "crimson-pro",
    translationPreference: "esv",
    timeZone: "America/Los_Angeles",
    deliveryHour: 5,
  },
});

beforeEach(() => {
  storage.clear();
  cache = new MemoryCache();
  vi.stubGlobal("location", new URL("https://readthebible.test/"));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("caches", {
    open: async () => cache,
    delete: async () => { cache.entries.clear(); return true; },
  });
});

describe("reading snapshot dates", () => {
  it("uses the reader timezone at the international date line", async () => {
    const { dateInTimeZone } = await import("../src/client/reading-cache");
    const instant = new Date("2026-08-05T10:30:00Z");
    expect(dateInTimeZone("Pacific/Kiritimati", instant)).toBe("2026-08-06");
    expect(dateInTimeZone("America/Los_Angeles", instant)).toBe("2026-08-05");
  });

  it("adds calendar days without DST arithmetic", async () => {
    const { addDays } = await import("../src/client/reading-cache");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
  });
});

describe("reader-scoped snapshots", () => {
  it("reads only an exact current-date snapshot", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-05T18:00:00Z"));
    const { readCachedToday, writeReadingSnapshot } = await import("../src/client/reading-cache");
    await writeReadingSnapshot(snapshot("2026-08-04"));
    expect(await readCachedToday()).toBeNull();
    await writeReadingSnapshot(snapshot("2026-08-05"));
    expect((await readCachedToday())?.readings[0].reference).toBe("Book 1");
    vi.useRealTimers();
  });

  it("rotates identity before an old in-flight write can land", async () => {
    const {
      CACHE_SCOPE_KEY, readingCacheScope, rotateReadingCacheScope, writeReadingSnapshot,
    } = await import("../src/client/reading-cache");
    const oldScope = readingCacheScope();
    await rotateReadingCacheScope();
    expect(storage.get(CACHE_SCOPE_KEY)).not.toBe(oldScope);
    await writeReadingSnapshot(snapshot("2026-08-05"), oldScope);
    expect(cache.entries.size).toBe(0);
  });

  it("fences a delayed prefetch when a reading preference is invalidated", async () => {
    const {
      invalidateReadingSnapshots, readingCacheScope, writeReadingSnapshot,
    } = await import("../src/client/reading-cache");
    const oldScope = readingCacheScope();
    let releaseOpen!: () => void;
    let reachedOpen!: () => void;
    const opened = new Promise<void>((resolve) => { reachedOpen = resolve; });
    const gate = new Promise<void>((resolve) => { releaseOpen = resolve; });
    let openCalls = 0;
    vi.stubGlobal("caches", {
      open: async () => {
        openCalls += 1;
        if (openCalls === 1) { reachedOpen(); await gate; }
        return cache;
      },
      delete: async () => { cache.entries.clear(); return true; },
    });

    const staleWrite = writeReadingSnapshot(snapshot("2026-08-06"), oldScope);
    await opened;
    await invalidateReadingSnapshots(true);
    releaseOpen();
    await staleWrite;

    expect(cache.entries.size).toBe(0);
  });
});
