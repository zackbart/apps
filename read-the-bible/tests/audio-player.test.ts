import { describe, expect, it } from "vitest";
import { findPlayableReadingIndex } from "../src/client/audio";
import type { Reading } from "../src/client/shared";

const playable = {
  url: "/api/audio/csb/2CH/006.mp3",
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
