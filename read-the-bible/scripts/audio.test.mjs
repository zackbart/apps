import assert from "node:assert/strict";
import test from "node:test";
import { audioForChapter, audioForTranslation } from "../src/audio.ts";
import { LISTS } from "../src/plan.ts";

const chapters = LISTS.flatMap((list) => list.chapters);

test("every chapter in the Horner lists has one unique BSB audio URL", () => {
  const urls = chapters.map(({ bookCode, chapter }) => audioForChapter(bookCode, chapter)?.url);
  assert.equal(chapters.length, 1189);
  assert.equal(urls.filter(Boolean).length, chapters.length);
  assert.equal(new Set(urls).size, chapters.length);
});

test("audio filenames match the publisher's canonical edge cases", () => {
  assert.equal(audioForChapter("GEN", 1)?.url, "https://openbible.com/audio/souer/BSB_01_Gen_001.mp3");
  assert.equal(audioForChapter("PSA", 119)?.url, "https://openbible.com/audio/souer/BSB_19_Psa_119.mp3");
  assert.equal(audioForChapter("JHN", 3)?.url, "https://openbible.com/audio/souer/BSB_43_Jhn_003.mp3");
  assert.equal(audioForChapter("TIT", 1)?.url, "https://openbible.com/audio/souer/BSB_56_Tts_001.mp3");
  assert.equal(audioForChapter("REV", 22)?.url, "https://openbible.com/audio/souer/BSB_66_Rev_022.mp3");
});

test("invalid chapter requests do not produce source URLs", () => {
  assert.equal(audioForChapter("NOPE", 1), null);
  assert.equal(audioForChapter("GEN", 0), null);
  assert.equal(audioForChapter("GEN", 1.5), null);
});

test("the API only attaches BSB audio to BSB text", () => {
  assert.ok(audioForTranslation("bsb", "JHN", 3));
  assert.equal(audioForTranslation("esv", "JHN", 3), null);
  assert.equal(audioForTranslation("kjv", "JHN", 3), null);
});
