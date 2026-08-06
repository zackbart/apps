// The Berean Standard Audio Bible is dedicated to the public domain (CC0).
// Bible Hub/OpenBible publish one MP3 per chapter, read by Bob Souer. Clients
// only see our same-origin R2 route; the publisher URL is used by the explicit
// migration tooling and never becomes part of the browser contract.
// Licensed CSB, ESV, NASB, and NIV audio is ingested separately from the
// corresponding YouVersion editions and uses that same private R2 contract.

export type AudioChapter = {
  url: string;
  translation: "bsb" | "csb" | "esv" | "nasb" | "niv";
  translationName: string;
  reader: string;
};

const BSB_AUDIO_SOURCE = "https://openbible.com/audio/souer";
const R2_AUDIO_TRANSLATIONS = {
  bsb: { translationName: "Berean Standard Bible", reader: "Bob Souer" },
  csb: { translationName: "Christian Standard Bible", reader: "YouVersion Audio Bible" },
  esv: { translationName: "English Standard Version", reader: "YouVersion Audio Bible" },
  nasb: { translationName: "New American Standard Bible", reader: "YouVersion Audio Bible" },
  niv: { translationName: "New International Version", reader: "YouVersion Audio Bible" },
} as const;

const MISSING_AUDIO = new Set(["csb/2CH/007.mp3"]);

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

export function audioForChapter(bookCode: string, chapter: number): AudioChapter | null {
  const key = audioObjectKey("bsb", bookCode, chapter);
  if (!key) return null;
  return {
    url: `/api/audio/${key}`,
    translation: "bsb",
    translationName: "Berean Standard Bible",
    reader: "Bob Souer",
  };
}

export function audioObjectKey(translation: string, bookCode: string, chapter: number): string | null {
  if (!(translation in R2_AUDIO_TRANSLATIONS) || !BSB_BOOKS[bookCode] || !Number.isInteger(chapter) || chapter < 1) return null;
  return `${translation}/${bookCode}/${pad(chapter, 3)}.mp3`;
}

export function bsbSourceUrl(bookCode: string, chapter: number): string | null {
  const book = BSB_BOOKS[bookCode];
  if (!book || !Number.isInteger(chapter) || chapter < 1) return null;
  const [number, abbreviation] = book;
  return `${BSB_AUDIO_SOURCE}/BSB_${pad(number, 2)}_${abbreviation}_${pad(chapter, 3)}.mp3`;
}

export function audioForTranslation(
  translation: string,
  bookCode: string,
  chapter: number,
): AudioChapter | null {
  const key = audioObjectKey(translation, bookCode, chapter);
  if (!key || MISSING_AUDIO.has(key)) return null;
  const details = R2_AUDIO_TRANSLATIONS[translation as keyof typeof R2_AUDIO_TRANSLATIONS];
  return {
    url: `/api/audio/${key}`,
    translation: translation as AudioChapter["translation"],
    ...details,
  };
}
