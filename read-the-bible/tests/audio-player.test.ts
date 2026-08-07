import { describe, expect, it } from "vitest";
import { AUDIO_ASSET_VERSION } from "../src/audio";
import {
  audioPositionIdentity,
  audioPlaybackUrl,
  findPlayableReadingIndex,
  parseAudioPositionStore,
} from "../src/client/audio";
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

  it("upgrades an old device snapshot to the current corpus path", () => {
    const oldSnapshotAudio = { ...playable, assetUrl: undefined };
    expect(audioPlaybackUrl({ bookCode: "JHN", chapter: 3, audio: oldSnapshotAudio })).toBe(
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
