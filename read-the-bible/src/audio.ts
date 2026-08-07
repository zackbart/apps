// The Berean Standard Audio Bible is dedicated to the public domain (CC0).
// Bible Hub/OpenBible publish one MP3 per chapter, read by Bob Souer. Clients
// only see our same-origin R2 route; the publisher URL is used by the explicit
// migration tooling and never becomes part of the browser contract.
// The licensed editions are ingested separately from the corresponding
// YouVersion editions and use that same private R2 contract.

import { TRANSLATIONS, type TranslationPreference } from "./translations.ts";

// The one list of editions with a recording behind them. The route, the
// player's credit, the colophon, and the upload tool all read it, so a sixth
// edition is added here and nowhere else.
export const AUDIO_TRANSLATIONS = ["bsb", "csb", "esv", "nasb", "niv"] as const satisfies readonly TranslationPreference[];
export type AudioTranslation = typeof AUDIO_TRANSLATIONS[number];

// Public audio paths are content identities, not arbitrary cache busters. The
// previous unversioned path remains readable for installed clients, but every
// newly generated URL uses this single bounded corpus namespace. Change it
// only when bytes in the canonical R2 corpus change.
export const AUDIO_ASSET_VERSION = "2026-08-32k-canonical";

// Where each recording came from, and who reads it. `reader` names a narrator,
// and only the public-domain BSB recording has one we can credit — the licensed
// editions name no one rather than putting the app's own name where a person
// belongs. The colophon builds its credit from this, so an edition can never be
// attributed to a recording it did not come from.
export type AudioSource = { name: string; href: string; publicDomain: boolean; reader?: string };

const YOUVERSION: AudioSource = {
  name: "YouVersion audio editions",
  href: "https://www.bible.com/audio-bible",
  publicDomain: false,
};

export const AUDIO_SOURCES: Record<AudioTranslation, AudioSource> = {
  bsb: {
    name: "Berean Standard Audio Bible",
    href: "https://audiobible.org/",
    publicDomain: true,
    reader: "Bob Souer",
  },
  csb: YOUVERSION,
  esv: YOUVERSION,
  nasb: YOUVERSION,
  niv: YOUVERSION,
};

export type AudioChapter = {
  // `url` stays on the original route for an old service-worker shell. New
  // shells play `assetUrl`, whose hardcoded corpus identity bypasses stale
  // immutable browser entries without breaking that coexistence window.
  url: string;
  assetUrl?: string;
  translation: AudioTranslation;
  translationName: string;
  reader?: string;
};

const BSB_AUDIO_SOURCE = "https://openbible.com/audio/souer";

// Chapters the publisher never shipped. Shared with the upload tool so it can
// skip the same files instead of failing on them.
export const MISSING_AUDIO = new Set(["csb/2CH/007.mp3"]);

const isAudioTranslation = (value: string): value is AudioTranslation =>
  (AUDIO_TRANSLATIONS as readonly string[]).includes(value);

// [canonical book number, OpenBible filename abbreviation]. The keys are the
// same USFM-style codes used by plan.ts and the D1 verse rows.
const BSB_BOOKS: Record<string, readonly [number, string]> = {
  GEN: [1, "Gen"], EXO: [2, "Exo"], LEV: [3, "Lev"], NUM: [4, "Num"], DEU: [5, "Deu"],
  JOS: [6, "Jos"], JDG: [7, "Jdg"], RUT: [8, "Rut"], "1SA": [9, "1Sa"], "2SA": [10, "2Sa"],
  "1KI": [11, "1Ki"], "2KI": [12, "2Ki"], "1CH": [13, "1Ch"], "2CH": [14, "2Ch"],
  EZR: [15, "Ezr"], NEH: [16, "Neh"], EST: [17, "Est"], JOB: [18, "Job"], PSA: [19, "Psa"],
  PRO: [20, "Pro"], ECC: [21, "Ecc"], SNG: [22, "Sng"], ISA: [23, "Isa"], JER: [24, "Jer"],
  LAM: [25, "Lam"], EZK: [26, "Ezk"], DAN: [27, "Dan"], HOS: [28, "Hos"], JOL: [29, "Jol"],
  AMO: [30, "Amo"], OBA: [31, "Oba"], JON: [32, "Jon"], MIC: [33, "Mic"], NAM: [34, "Nam"],
  HAB: [35, "Hab"], ZEP: [36, "Zep"], HAG: [37, "Hag"], ZEC: [38, "Zec"], MAL: [39, "Mal"],
  MAT: [40, "Mat"], MRK: [41, "Mrk"], LUK: [42, "Luk"], JHN: [43, "Jhn"], ACT: [44, "Act"],
  ROM: [45, "Rom"], "1CO": [46, "1Co"], "2CO": [47, "2Co"], GAL: [48, "Gal"], EPH: [49, "Eph"],
  PHP: [50, "Php"], COL: [51, "Col"], "1TH": [52, "1Th"], "2TH": [53, "2Th"],
  "1TI": [54, "1Ti"], "2TI": [55, "2Ti"], TIT: [56, "Tts"], PHM: [57, "Phm"], HEB: [58, "Heb"],
  JAS: [59, "Jas"], "1PE": [60, "1Pe"], "2PE": [61, "2Pe"], "1JN": [62, "1Jn"],
  "2JN": [63, "2Jn"], "3JN": [64, "3Jn"], JUD: [65, "Jud"], REV: [66, "Rev"],
};

const pad = (value: number, length: number): string => String(value).padStart(length, "0");

export function audioObjectKey(translation: string, bookCode: string, chapter: number): string | null {
  if (!isAudioTranslation(translation) || !BSB_BOOKS[bookCode] || !Number.isInteger(chapter) || chapter < 1) return null;
  return `${translation}/${bookCode}/${pad(chapter, 3)}.mp3`;
}

export function audioPublicUrl(key: string): string {
  return `/api/audio/${AUDIO_ASSET_VERSION}/${key}`;
}

// Resume positions deliberately follow the stable R2 identity, not the public
// URL. Accept the one historical URL shape and the one current version so an
// installed reader crosses this cache transition without losing their place.
// Unknown versions and query/hash variants are discarded instead of quietly
// creating another local identity namespace.
export function audioObjectKeyFromPublicUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value, "https://read-the-bible.invalid");
  } catch {
    return null;
  }
  if (url.search || url.hash) return null;

  const escapedVersion = AUDIO_ASSET_VERSION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = url.pathname.match(new RegExp(`^/api/audio/(?:${escapedVersion}/)?([^/]+)/([0-9A-Z]{3})/(\\d{3})\\.mp3$`));
  if (!match) return null;
  const [, translation, bookCode, paddedChapter] = match;
  const key = audioObjectKey(translation, bookCode, Number(paddedChapter));
  return key === `${translation}/${bookCode}/${paddedChapter}.mp3` ? key : null;
}

export function bsbSourceUrl(bookCode: string, chapter: number): string | null {
  const book = BSB_BOOKS[bookCode];
  if (!book || !Number.isInteger(chapter) || chapter < 1) return null;
  const [number, abbreviation] = book;
  return `${BSB_AUDIO_SOURCE}/BSB_${pad(number, 2)}_${abbreviation}_${pad(chapter, 3)}.mp3`;
}

// The edition's name is never spelled out here: it comes from the same table
// the picker and the colophon read, so the player cannot name one edition
// while the reader is in another.
export function audioForTranslation(
  translation: string,
  bookCode: string,
  chapter: number,
): AudioChapter | null {
  const key = audioObjectKey(translation, bookCode, chapter);
  if (!key || !isAudioTranslation(translation) || MISSING_AUDIO.has(key)) return null;
  const { reader } = AUDIO_SOURCES[translation];
  return {
    url: `/api/audio/${key}`,
    assetUrl: audioPublicUrl(key),
    translation,
    translationName: TRANSLATIONS[translation].name,
    ...(reader ? { reader } : {}),
  };
}
