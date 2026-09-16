import { describe, expect, it, vi } from "vitest";
import { AUDIO_ASSET_VERSION } from "../src/audio";
import {
  audioPositionIdentity,
  audioPlaybackUrl,
  createAudioPrefetchController,
  findPlayableReadingIndex,
  parseAudioPositionStore,
} from "../src/client/audio";
import { chapterCountLabel } from "../src/client/offline-audio";
import type { Reading } from "../src/client/shared";

const playable = {
  url: "/api/audio/csb/2CH/006.mp3",
  assetUrl: `/api/audio/${AUDIO_ASSET_VERSION}/csb/2CH/006.mp3`,
  translation: "csb",
  translationName: "Christian Standard Bible",
  reader: "Read the Bible",
} as const;

const list = (audio: Array<Reading["audio"]>): Array<Pick<Reading, "audio">> =>
  audio.map((entry) => ({ audio: entry }));

describe("audio queue navigation", () => {
  it("skips unavailable chapters in either direction", () => {
    const readings = list([playable, null, playable]);
    expect(findPlayableReadingIndex(readings, 1, 1)).toBe(2);
    expect(findPlayableReadingIndex(readings, 1, -1)).toBe(0);
  });

  it("returns null when no playable chapter remains", () => {
    const readings = list([playable, null]);
    expect(findPlayableReadingIndex(readings, 1, 1)).toBeNull();
  });
});

describe("active-day chapter copy", () => {
  it.each([
    [1, "1 chapter"],
    [2, "2 chapters"],
    [4, "4 chapters"],
    [10, "10 chapters"],
  ])("labels a %i-chapter day", (count, expected) => {
    expect(chapterCountLabel(count)).toBe(expected);
  });
});

describe("audio resume identity", () => {
  it("migrates old and current public URLs to stable edition/book/chapter keys", () => {
    const { positions, changed } = parseAudioPositionStore(JSON.stringify({
      "/api/audio/bsb/JHN/003.mp3": 12,
      [`/api/audio/${AUDIO_ASSET_VERSION}/csb/JHN/003.mp3`]: 23,
      "esv/JHN/003.mp3": 34,
    }));

    expect(changed).toBe(true);
    expect(Object.fromEntries(positions)).toEqual({
      "bsb/JHN/003.mp3": 12,
      "csb/JHN/003.mp3": 23,
      "esv/JHN/003.mp3": 34,
    });
  });

  it("rejects invented versions, query variants, and malformed values", () => {
    const { positions, changed } = parseAudioPositionStore(JSON.stringify({
      "/api/audio/unknown/bsb/JHN/003.mp3": 10,
      [`/api/audio/${AUDIO_ASSET_VERSION}/bsb/JHN/003.mp3?nonce=1`]: 20,
      "/api/audio/bsb/JHN/003.mp3": Number.NaN,
      "bsb/NOPE/003.mp3": 30,
      "bsb/JHN/003.mp3": -1,
    }));

    expect(changed).toBe(true);
    expect(positions.size).toBe(0);
  });

  it("keeps resume positions isolated by edition and chapter", () => {
    const { positions } = parseAudioPositionStore(JSON.stringify({
      "/api/audio/bsb/JHN/003.mp3": 11,
      "/api/audio/esv/JHN/003.mp3": 22,
      "/api/audio/bsb/JHN/004.mp3": 33,
    }));

    expect(positions.get("bsb/JHN/003.mp3")).toBe(11);
    expect(positions.get("esv/JHN/003.mp3")).toBe(22);
    expect(positions.get("bsb/JHN/004.mp3")).toBe(33);
    expect(audioPositionIdentity({ bookCode: "JHN", chapter: 3, audio: playable })).toBe("csb/JHN/003.mp3");
  });

  it("uses the source Psalm for Orthodox audio identity and prefetch", () => {
    const reading = { bookCode: "PSL", chapter: 10, audio: playable, sources: [{ bookCode: "PSA", chapter: 11 }] };
    expect(audioPositionIdentity(reading)).toBe("csb/PSA/011.mp3");
    expect(audioPlaybackUrl(reading)).toBe(`/api/audio/${AUDIO_ASSET_VERSION}/csb/PSA/011.mp3`);
    expect(audioPositionIdentity({ ...reading, sources: [{ bookCode: "PSA", chapter: 116, fromVerse: 1, toVerse: 9 }] })).toBeNull();
  });

  it("upgrades an old device snapshot to the current corpus path", () => {
    const oldSnapshotAudio = { ...playable, assetUrl: undefined };
    expect(audioPlaybackUrl({ bookCode: "JHN", chapter: 3, audio: oldSnapshotAudio })).toBe(
      `/api/audio/${AUDIO_ASSET_VERSION}/csb/JHN/003.mp3`,
    );
  });

  it("replaces a previous-version device snapshot URL with the current corpus path", () => {
    const oldVersionAudio = {
      ...playable,
      assetUrl: "/api/audio/2026-08-32k/csb/JHN/003.mp3",
    };
    expect(audioPlaybackUrl({ bookCode: "JHN", chapter: 3, audio: oldVersionAudio })).toBe(
      `/api/audio/${AUDIO_ASSET_VERSION}/csb/JHN/003.mp3`,
    );
  });

  it("prefers a canonical position over a colliding legacy URL", () => {
    const { positions } = parseAudioPositionStore(JSON.stringify({
      "/api/audio/bsb/JHN/003.mp3": 12,
      "/api/audio/esv/JHN/003.mp3": 18,
      "bsb/JHN/003.mp3": 47,
    }));
    expect(positions.get("bsb/JHN/003.mp3")).toBe(47);
    expect([...positions.keys()]).toEqual(["esv/JHN/003.mp3", "bsb/JHN/003.mp3"]);
  });
});

const deferred = () => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const prefetchHarness = () => {
  const playback = { active: false, currentTime: 81, duration: 100 };
  let candidate = {
    currentIdentity: "bsb/GEN/001.mp3",
    nextIdentity: "bsb/EXO/001.mp3",
    url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/EXO/001.mp3`,
  };
  let hasCandidate = true;
  let online = true;
  let saveData = false;
  const requests: Array<{
    url: string;
    signal: AbortSignal;
    pending: ReturnType<typeof deferred>;
  }> = [];
  const reports: Array<{ reason: string; url?: string }> = [];
  const request = vi.fn((url: string, signal: AbortSignal) => {
    const pending = deferred();
    requests.push({ url, signal, pending });
    return pending.promise;
  });
  const controller = createAudioPrefetchController({
    playback: () => playback,
    candidate: () => hasCandidate ? candidate : null,
    online: () => online,
    saveData: () => saveData,
    request,
    report: (debug) => reports.push(debug),
  });
  return {
    playback,
    requests,
    reports,
    request,
    controller,
    setCandidate(next: typeof candidate | null) {
      if (next) candidate = next;
      hasCandidate = next !== null;
    },
    setOnline(value: boolean) { online = value; },
    setSaveData(value: boolean) { saveData = value; },
  };
};

describe("near-end audio prefetch", () => {
  it("does nothing before active playback or before the near-end window", () => {
    const harness = prefetchHarness();
    harness.controller.evaluate();
    expect(harness.request).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual({ reason: "not-playing" });

    harness.playback.active = true;
    harness.playback.currentTime = 79;
    harness.controller.evaluate();
    expect(harness.request).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual({ reason: "not-near-end" });
  });

  it("makes exactly one request for repeated near-end updates", async () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.controller.evaluate();
    harness.controller.evaluate();
    harness.playback.currentTime = 99;
    harness.controller.evaluate();

    expect(harness.request).toHaveBeenCalledTimes(1);
    expect(harness.requests[0].url).toBe(`/api/audio/${AUDIO_ASSET_VERSION}/bsb/EXO/001.mp3`);
    harness.requests[0].pending.resolve();
    await harness.requests[0].pending.promise;
    expect(harness.reports.at(-1)).toEqual({
      reason: "ready",
      url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/EXO/001.mp3`,
    });

    harness.controller.evaluate();
    expect(harness.request).toHaveBeenCalledTimes(1);
  });

  it("waits while offline or Save-Data is enabled", () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.setOnline(false);
    harness.controller.evaluate();
    expect(harness.request).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual({ reason: "offline" });

    harness.setOnline(true);
    harness.setSaveData(true);
    harness.controller.evaluate();
    expect(harness.request).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual({ reason: "save-data" });

    harness.setSaveData(false);
    harness.controller.evaluate();
    expect(harness.request).toHaveBeenCalledTimes(1);
  });

  it("aborts stale work and can preload the new chapter's successor", async () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.controller.evaluate();
    const stale = harness.requests[0];

    harness.controller.cancel("chapter-changed");
    expect(stale.signal.aborted).toBe(true);
    harness.setCandidate({
      currentIdentity: "bsb/EXO/001.mp3",
      nextIdentity: "bsb/LEV/001.mp3",
      url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/LEV/001.mp3`,
    });
    harness.controller.evaluate();
    expect(harness.request).toHaveBeenCalledTimes(2);

    // Even a request stub that ignores AbortSignal cannot publish stale ready
    // state after a chapter/edition change.
    stale.pending.resolve();
    await stale.pending.promise;
    expect(harness.reports.at(-1)).toEqual({
      reason: "fetching",
      url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/LEV/001.mp3`,
    });
  });

  it("aborts when playback moves away from the end and does not retry", () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.controller.evaluate();
    harness.playback.currentTime = 20;
    harness.controller.evaluate();
    expect(harness.requests[0].signal.aborted).toBe(true);
    expect(harness.reports.at(-1)).toEqual({
      reason: "not-near-end",
      url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/EXO/001.mp3`,
    });

    harness.playback.currentTime = 90;
    harness.controller.evaluate();
    expect(harness.request).toHaveBeenCalledTimes(1);
    expect(harness.reports.at(-1)?.reason).toBe("already-requested");
  });

  it("keeps failures silent and leaves normal loading as the fallback", async () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.controller.evaluate();
    harness.requests[0].pending.reject(new Error("network failed"));
    await expect(harness.requests[0].pending.promise).rejects.toThrow("network failed");
    await Promise.resolve();
    expect(harness.reports.at(-1)).toEqual({
      reason: "failed",
      url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/EXO/001.mp3`,
    });
  });

  it("does not request when no later supported chapter exists", () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.setCandidate(null);
    harness.controller.evaluate();
    expect(harness.request).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual({ reason: "no-next-chapter" });
  });

  it("aborts an in-flight request on unload", () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.controller.evaluate();
    harness.controller.cancel("unload");
    expect(harness.requests[0].signal.aborted).toBe(true);
    expect(harness.reports.at(-1)?.reason).toBe("unload");
  });

  it("stays suspended throughout an asynchronous edition change", () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.playback.currentTime = 79;
    harness.controller.evaluate();
    expect(harness.request).not.toHaveBeenCalled();

    harness.controller.suspend("chapter-changed");
    harness.playback.currentTime = 80;
    harness.controller.evaluate();
    expect(harness.request).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual({ reason: "chapter-changed" });

    harness.controller.resume();
    expect(harness.request).toHaveBeenCalledTimes(1);
  });

  it("treats an A → B → A replacement as a fresh prefetch generation", async () => {
    const harness = prefetchHarness();
    harness.playback.active = true;
    harness.controller.evaluate();
    expect(harness.request).toHaveBeenCalledTimes(1);

    harness.controller.suspend("chapter-changed");
    expect(harness.requests[0].signal.aborted).toBe(true);
    harness.setCandidate({
      currentIdentity: "bsb/GEN/001.mp3",
      nextIdentity: "bsb/EXO/001.mp3",
      url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/EXO/001.mp3`,
    });
    harness.controller.resume();

    expect(harness.request).toHaveBeenCalledTimes(2);
    expect(harness.reports.at(-1)).toEqual({
      reason: "fetching",
      url: `/api/audio/${AUDIO_ASSET_VERSION}/bsb/EXO/001.mp3`,
    });

    harness.requests[0].pending.resolve();
    await harness.requests[0].pending.promise;
    expect(harness.reports.at(-1)?.reason).toBe("fetching");

    harness.requests[1].pending.resolve();
    await harness.requests[1].pending.promise;
    expect(harness.reports.at(-1)?.reason).toBe("ready");
  });
});
