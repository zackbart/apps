import assert from "node:assert/strict";
import test from "node:test";
import { audioForChapter, audioForTranslation, audioObjectKey, bsbSourceUrl } from "../src/audio.ts";
import { LISTS } from "../src/plan.ts";

const chapters = LISTS.flatMap((list) => list.chapters);

test("every chapter in the Horner lists has one unique BSB audio URL", () => {
  const urls = chapters.map(({ bookCode, chapter }) => audioForChapter(bookCode, chapter)?.url);
  assert.equal(chapters.length, 1189);
  assert.equal(urls.filter(Boolean).length, chapters.length);
  assert.equal(new Set(urls).size, chapters.length);
});

test("audio URLs use stable same-origin R2 keys", () => {
  assert.equal(audioForChapter("GEN", 1)?.url, "/api/audio/bsb/GEN/001.mp3");
  assert.equal(audioForChapter("PSA", 119)?.url, "/api/audio/bsb/PSA/119.mp3");
  assert.equal(audioObjectKey("bsb", "JHN", 3), "bsb/JHN/003.mp3");
});

test("publisher ingestion URLs preserve canonical edge cases", () => {
  assert.equal(bsbSourceUrl("GEN", 1), "https://openbible.com/audio/souer/BSB_01_Gen_001.mp3");
  assert.equal(bsbSourceUrl("TIT", 1), "https://openbible.com/audio/souer/BSB_56_Tts_001.mp3");
  assert.equal(bsbSourceUrl("REV", 22), "https://openbible.com/audio/souer/BSB_66_Rev_022.mp3");
});

test("invalid chapter requests do not produce source URLs", () => {
  assert.equal(audioForChapter("NOPE", 1), null);
  assert.equal(audioForChapter("GEN", 0), null);
  assert.equal(audioForChapter("GEN", 1.5), null);
  assert.equal(audioObjectKey("esv", "GEN", 1), "esv/GEN/001.mp3");
  assert.equal(audioObjectKey("niv", "GEN", 1), "niv/GEN/001.mp3");
  assert.equal(audioObjectKey("nlt", "GEN", 1), null);
});

test("the API attaches audio only to editions stored in R2", () => {
  assert.ok(audioForTranslation("bsb", "JHN", 3));
  assert.equal(audioForTranslation("esv", "JHN", 3)?.url, "/api/audio/esv/JHN/003.mp3");
  assert.equal(audioForTranslation("esv", "JHN", 3)?.reader, "Read the Bible");
  assert.equal(audioForTranslation("nasb", "JHN", 3)?.url, "/api/audio/nasb/JHN/003.mp3");
  assert.equal(audioForTranslation("niv", "JHN", 3)?.url, "/api/audio/niv/JHN/003.mp3");
  assert.equal(audioForTranslation("csb", "2CH", 6)?.url, "/api/audio/csb/2CH/006.mp3");
  assert.equal(audioForTranslation("csb", "2CH", 7), null);
  assert.equal(audioForTranslation("kjv", "JHN", 3), null);
});
