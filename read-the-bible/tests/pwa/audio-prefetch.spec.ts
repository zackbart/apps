import { expect, test, type Page } from "@playwright/test";
import { AUDIO_ASSET_VERSION } from "../../src/audio";

test.use({ serviceWorkers: "block" });

const audioUrl = (book: string): string =>
  `/api/audio/${AUDIO_ASSET_VERSION}/bsb/${book}/001.mp3`;

const reading = (bookCode: string, reference: string, listId: number, playable = true) => ({
  listId,
  listName: `List ${listId}`,
  reference,
  bookCode,
  chapter: 1,
  verses: [{ verse: 1, text: `${reference} test verse.` }],
  audio: playable ? {
    url: `/api/audio/bsb/${bookCode}/001.mp3`,
    assetUrl: audioUrl(bookCode),
    translation: "bsb",
    translationName: "Berean Standard Bible",
    reader: "Bob Souer",
  } : null,
});

const bootstrap = (readings = [
  reading("GEN", "Genesis 1", 1),
  reading("EXO", "Exodus 1", 2),
  reading("LEV", "Leviticus 1", 3),
]) => ({
  date: "2026-08-06",
  dateLabel: "August 6, 2026",
  rewindAvailable: 0,
  translation: {
    id: "bsb",
    shortName: "BSB",
    name: "Berean Standard Bible",
    note: "Modern, literal English; dedicated to the public domain.",
    href: "https://berean.bible/",
  },
  readings,
  profile: {
    email: "audio-prefetch@example.com",
    fontPreference: "crimson-pro",
    translationPreference: "bsb",
    timeZone: "America/Los_Angeles",
    deliveryHour: 6,
  },
});

const installBootstrap = async (page: Page, readings?: ReturnType<typeof reading>[]): Promise<void> => {
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: bootstrap(readings) }));
  await page.route("**/api/readings**", (route) => route.fulfill({ json: bootstrap(readings) }));
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));
};

const installMediaHarness = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    const audio = document.querySelector("#chapter-audio") as HTMLAudioElement;
    let paused = true;
    let ended = false;
    let currentTime = 0;
    let src = "";
    Object.defineProperties(audio, {
      paused: { configurable: true, get: () => paused },
      ended: { configurable: true, get: () => ended },
      duration: { configurable: true, get: () => 100 },
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value: number) => { currentTime = value; },
      },
      src: {
        configurable: true,
        get: () => src,
        set: (value: string) => { src = new URL(value, location.href).href; },
      },
      load: { configurable: true, value: () => { currentTime = 0; } },
      play: {
        configurable: true,
        value: async () => {
          paused = false;
          ended = false;
          audio.dispatchEvent(new Event("play"));
        },
      },
      pause: {
        configurable: true,
        value: () => {
          paused = true;
          audio.dispatchEvent(new Event("pause"));
        },
      },
    });
    (window as Window & { __audioTestTime?: (seconds: number) => void }).__audioTestTime = (seconds) => {
      currentTime = seconds;
      audio.dispatchEvent(new Event("timeupdate"));
    };
  });
};

const setAudioTime = (page: Page, seconds: number): Promise<void> => page.evaluate((value) => {
  const setTime = (window as Window & { __audioTestTime?: (next: number) => void }).__audioTestTime;
  if (!setTime) throw new Error("Audio harness is not installed");
  setTime(value);
}, seconds);

const openPlayer = async (page: Page): Promise<void> => {
  await page.locator("#chapter-listen").click();
  await expect(page.locator("#audio-player")).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await installBootstrap(page);
  await page.goto("/");
  await expect(page.locator("#chapter-reference")).toHaveText("Genesis 1");
  await installMediaHarness(page);
});

test("waits for active near-end playback and fetches the versioned next chapter exactly once", async ({ page }) => {
  const requests: Array<{ url: string; range?: string }> = [];
  await page.route(`**${audioUrl("EXO")}`, async (route) => {
    requests.push({ url: route.request().url(), range: route.request().headers().range });
    await route.fulfill({
      status: 200,
      contentType: "audio/mpeg",
      body: Buffer.alloc(128 * 1024, 7),
    });
  });

  await setAudioTime(page, 80);
  await page.waitForTimeout(50);
  expect(requests).toHaveLength(0);

  await openPlayer(page);
  await setAudioTime(page, 79);
  await page.waitForTimeout(50);
  expect(requests).toHaveLength(0);

  await setAudioTime(page, 80);
  await expect.poll(() => requests.length).toBe(1);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("ready");
  await setAudioTime(page, 90);
  await setAudioTime(page, 99);
  await page.waitForTimeout(50);

  expect(requests).toHaveLength(1);
  expect(new URL(requests[0].url).pathname).toBe(audioUrl("EXO"));
  expect(requests[0].range).toBeUndefined();
});

test("honors offline and Save-Data gates", async ({ page, context }) => {
  let requests = 0;
  await page.route(`**${audioUrl("EXO")}`, async (route) => {
    requests += 1;
    await route.fulfill({ status: 200, contentType: "audio/mpeg", body: "audio" });
  });

  await openPlayer(page);
  await context.setOffline(true);
  await setAudioTime(page, 80);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("offline");
  expect(requests).toBe(0);
  await page.locator("#audio-toggle").click();

  await page.addInitScript(() => {
    const connection = new EventTarget() as EventTarget & { saveData: boolean };
    connection.saveData = true;
    Object.defineProperty(Navigator.prototype, "connection", {
      configurable: true,
      get: () => connection,
    });
  });
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator("#chapter-reference")).toHaveText("Genesis 1");
  await installMediaHarness(page);
  await openPlayer(page);
  await setAudioTime(page, 80);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("save-data");
  expect(requests).toBe(0);
});

test("aborts a stale chapter request before preloading the new successor", async ({ page }) => {
  let releaseStale!: () => void;
  const staleGate = new Promise<void>((resolve) => { releaseStale = resolve; });
  let staleRequests = 0;
  let nextRequests = 0;
  await page.route(`**${audioUrl("EXO")}`, async (route) => {
    staleRequests += 1;
    await staleGate;
    await route.fulfill({ status: 200, contentType: "audio/mpeg", body: "stale" }).catch(() => {});
  });
  await page.route(`**${audioUrl("LEV")}`, async (route) => {
    nextRequests += 1;
    await route.fulfill({ status: 200, contentType: "audio/mpeg", body: "next" });
  });

  await openPlayer(page);
  await setAudioTime(page, 80);
  await expect.poll(() => staleRequests).toBe(1);
  await page.locator("#audio-next").click();
  await expect(page.locator("#audio-reference")).toHaveText("Exodus 1");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("not-near-end");

  await setAudioTime(page, 80);
  await expect.poll(() => nextRequests).toBe(1);
  releaseStale();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("ready");
  expect(staleRequests).toBe(1);
});

test("cancels before an async edition change returns", async ({ page }) => {
  let releasePrefetch!: () => void;
  const prefetchGate = new Promise<void>((resolve) => { releasePrefetch = resolve; });
  let prefetchRequests = 0;
  await page.route(`**${audioUrl("EXO")}`, async (route) => {
    prefetchRequests += 1;
    await prefetchGate;
    await route.fulfill({ status: 200, contentType: "audio/mpeg", body: "stale edition" }).catch(() => {});
  });

  let releaseReadings!: () => void;
  const readingsGate = new Promise<void>((resolve) => { releaseReadings = resolve; });
  await page.route("**/api/readings?translation=esv", async (route) => {
    await readingsGate;
    await route.fulfill({ json: bootstrap() });
  });

  await openPlayer(page);
  await setAudioTime(page, 79);
  expect(prefetchRequests).toBe(0);
  await page.evaluate(() => dispatchEvent(new CustomEvent("read-the-bible:translation-changed", {
    detail: { translation: "esv" },
  })));
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("chapter-changed");

  // The old audio keeps producing events while the replacement reading is in
  // flight. Crossing the threshold must stay blocked for the entire gap.
  await setAudioTime(page, 80);
  await page.waitForTimeout(50);
  expect(prefetchRequests).toBe(0);
  expect(await page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("chapter-changed");
  releasePrefetch();
  releaseReadings();
});

test("cancels synchronously when the listener pauses", async ({ page }) => {
  let releasePrefetch!: () => void;
  const prefetchGate = new Promise<void>((resolve) => { releasePrefetch = resolve; });
  let prefetchRequests = 0;
  await page.route(`**${audioUrl("EXO")}`, async (route) => {
    prefetchRequests += 1;
    await prefetchGate;
    await route.fulfill({ status: 200, contentType: "audio/mpeg", body: "paused" }).catch(() => {});
  });

  await openPlayer(page);
  await setAudioTime(page, 80);
  await expect.poll(() => prefetchRequests).toBe(1);
  // Deliberately emit no pause event. This proves the click path cancels
  // before calling HTMLMediaElement.pause(), rather than passing because the
  // harness happened to dispatch pause synchronously.
  await page.evaluate(() => {
    const audio = document.querySelector("#chapter-audio") as HTMLAudioElement;
    Object.defineProperty(audio, "pause", { configurable: true, value: () => {} });
  });
  await page.locator("#audio-toggle").click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("not-playing");
  releasePrefetch();
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("not-playing");
});

test("cancels synchronously when Media Session seeks away from the end", async ({ page }) => {
  await page.addInitScript(() => {
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {};
    const mediaSession = {
      metadata: null,
      playbackState: "none",
      setPositionState: () => {},
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
        handlers[action] = handler;
      },
    };
    Object.defineProperty(Navigator.prototype, "mediaSession", {
      configurable: true,
      get: () => mediaSession,
    });
    Object.defineProperty(window, "__audioMediaActions", {
      configurable: true,
      value: handlers,
    });
  });
  await page.reload();
  await expect(page.locator("#chapter-reference")).toHaveText("Genesis 1");
  await installMediaHarness(page);

  let releasePrefetch!: () => void;
  const prefetchGate = new Promise<void>((resolve) => { releasePrefetch = resolve; });
  let prefetchRequests = 0;
  await page.route(`**${audioUrl("EXO")}`, async (route) => {
    prefetchRequests += 1;
    await prefetchGate;
    await route.fulfill({ status: 200, contentType: "audio/mpeg", body: "seeked" }).catch(() => {});
  });

  await openPlayer(page);
  await setAudioTime(page, 80);
  await expect.poll(() => prefetchRequests).toBe(1);
  await page.evaluate(() => {
    const actions = (window as Window & {
      __audioMediaActions?: Partial<Record<MediaSessionAction, MediaSessionActionHandler>>;
    }).__audioMediaActions;
    const seek = actions?.seekto;
    if (!seek) throw new Error("Media Session seek handler was not installed");
    seek({ action: "seekto", seekTime: 10, fastSeek: false });
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("not-near-end");
  releasePrefetch();
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("not-near-end");
});

test("keeps preload failures silent", async ({ page }) => {
  await page.route(`**${audioUrl("EXO")}`, (route) => route.abort("failed"));
  await openPlayer(page);
  await setAudioTime(page, 80);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("failed");
  await expect(page.locator("#audio-message")).toBeHidden();
  await expect(page.locator("#audio-player")).toHaveAttribute("data-state", "playing");
});

test("does not fetch when the sequence has no later supported chapter", async ({ page }) => {
  await page.unroute("**/api/bootstrap");
  await installBootstrap(page, [reading("GEN", "Genesis 1", 1), reading("EXO", "Exodus 1", 2, false)]);
  await page.reload();
  await expect(page.locator("#chapter-reference")).toHaveText("Genesis 1");
  await installMediaHarness(page);
  let audioRequests = 0;
  await page.route("**/api/audio/**", async (route) => {
    audioRequests += 1;
    await route.fulfill({ status: 200, contentType: "audio/mpeg", body: "unexpected" });
  });

  await openPlayer(page);
  await setAudioTime(page, 80);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.audioPrefetch)).toBe("no-next-chapter");
  expect(audioRequests).toBe(0);
});
