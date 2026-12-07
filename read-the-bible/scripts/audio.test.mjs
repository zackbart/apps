import assert from "node:assert/strict";
import test from "node:test";
import { AUDIO_ASSET_VERSION, AUDIO_SOURCES, AUDIO_TRANSLATIONS, audioForTranslation, audioObjectKey, bsbSourceUrl } from "../src/audio.ts";
import { audioRequestFromPath } from "../src/audio-storage.ts";
import { TRANSLATIONS } from "../src/translations.ts";
import { HORNER_PLAN } from "../src/plan.ts";

const chapters = HORNER_PLAN.tracks.flatMap((track) => track.entries.flatMap((entry) => entry.chapters));

test("every chapter in the Horner lists has one unique BSB audio URL", () => {
  const urls = chapters.map(({ bookCode, chapter }) => audioForTranslation("bsb", bookCode, chapter)?.url);
  assert.equal(chapters.length, 1189);
  assert.equal(urls.filter(Boolean).length, chapters.length);
  assert.equal(new Set(urls).size, chapters.length);
});

test("audio URLs use the one hardcoded corpus namespace over stable R2 keys", () => {
  assert.equal(audioForTranslation("bsb", "GEN", 1)?.url, "/api/audio/bsb/GEN/001.mp3");
  assert.equal(audioForTranslation("bsb", "GEN", 1)?.assetUrl, `/api/audio/${AUDIO_ASSET_VERSION}/bsb/GEN/001.mp3`);
  assert.equal(audioForTranslation("bsb", "PSA", 119)?.assetUrl, `/api/audio/${AUDIO_ASSET_VERSION}/bsb/PSA/119.mp3`);
  assert.equal(audioObjectKey("bsb", "JHN", 3), "bsb/JHN/003.mp3");
});

test("publisher ingestion URLs preserve canonical edge cases", () => {
  assert.equal(bsbSourceUrl("GEN", 1), "https://openbible.com/audio/souer/BSB_01_Gen_001.mp3");
  assert.equal(bsbSourceUrl("TIT", 1), "https://openbible.com/audio/souer/BSB_56_Tts_001.mp3");
  assert.equal(bsbSourceUrl("REV", 22), "https://openbible.com/audio/souer/BSB_66_Rev_022.mp3");
});

test("invalid chapter requests do not produce source URLs", () => {
  assert.equal(audioForTranslation("bsb", "NOPE", 1), null);
  assert.equal(audioForTranslation("bsb", "GEN", 0), null);
  assert.equal(audioForTranslation("bsb", "GEN", 1.5), null);
  assert.equal(audioObjectKey("esv", "GEN", 1), "esv/GEN/001.mp3");
  assert.equal(audioObjectKey("niv", "GEN", 1), "niv/GEN/001.mp3");
  assert.equal(audioObjectKey("nlt", "GEN", 1), null);
});

test("the API attaches audio only to editions stored in R2", () => {
  assert.ok(audioForTranslation("bsb", "JHN", 3));
  assert.equal(audioForTranslation("esv", "JHN", 3)?.assetUrl, `/api/audio/${AUDIO_ASSET_VERSION}/esv/JHN/003.mp3`);
  // Each edition names itself, and only the BSB names a narrator.
  assert.equal(audioForTranslation("esv", "JHN", 3)?.translationName, "English Standard Version");
  assert.equal(audioForTranslation("esv", "JHN", 3)?.reader, undefined);
  assert.equal(audioForTranslation("bsb", "JHN", 3)?.reader, "Bob Souer");
  assert.equal(audioForTranslation("nasb", "JHN", 3)?.assetUrl, `/api/audio/${AUDIO_ASSET_VERSION}/nasb/JHN/003.mp3`);
  assert.equal(audioForTranslation("niv", "JHN", 3)?.assetUrl, `/api/audio/${AUDIO_ASSET_VERSION}/niv/JHN/003.mp3`);
  assert.equal(audioForTranslation("csb", "2CH", 6)?.assetUrl, `/api/audio/${AUDIO_ASSET_VERSION}/csb/2CH/006.mp3`);
  assert.equal(audioForTranslation("csb", "2CH", 7), null);
  assert.equal(audioForTranslation("kjv", "JHN", 3), null);
});

// The whole point of the single table: no surface may name an edition the
// others do not, and every edition with audio must be a real translation.
test("every audio edition is named from the translation table", () => {
  for (const id of AUDIO_TRANSLATIONS) {
    const audio = audioForTranslation(id, "JHN", 3);
    assert.ok(audio, `${id} should have audio`);
    assert.equal(audio.translation, id);
    assert.equal(audio.translationName, TRANSLATIONS[id].name);
    assert.equal(audio.reader, AUDIO_SOURCES[id].reader);
    // The served route and the advertised URL are built from the same list.
    assert.equal(audio.url, `/api/audio/${id}/JHN/003.mp3`);
    assert.deepEqual(audioRequestFromPath(audio.assetUrl), { key: `${id}/JHN/003.mp3` });
  }
  for (const id of Object.keys(TRANSLATIONS)) {
    if (AUDIO_TRANSLATIONS.includes(id)) continue;
    assert.equal(audioForTranslation(id, "JHN", 3), null, `${id} has no recording`);
    assert.equal(audioRequestFromPath(`/api/audio/${id}/JHN/003.mp3`), null);
  }
});
