export type TranslationPreference = "bsb" | "asv" | "esv" | "kjv" | "web";

export type TranslationDetails = {
  id: TranslationPreference;
  shortName: string;
  name: string;
  note: string;
  href: string;
};

export const TRANSLATIONS: Record<TranslationPreference, TranslationDetails> = {
  bsb: {
    id: "bsb",
    shortName: "BSB",
    name: "Berean Standard Bible",
    note: "Modern, literal English; dedicated to the public domain.",
    href: "https://berean.bible/",
  },
  asv: {
    id: "asv",
    shortName: "ASV",
    name: "American Standard Version",
    note: "The historic 1901 American revision; public domain.",
    href: "https://github.com/javascripture/javascripture",
  },
  esv: {
    id: "esv",
    shortName: "ESV",
    name: "English Standard Version",
    note: "The 2011 ESV text from JavaScripture; © Crossway.",
    href: "https://github.com/javascripture/javascripture",
  },
  kjv: {
    id: "kjv",
    shortName: "KJV",
    name: "King James Version",
    note: "The Authorized Version in traditional English.",
    href: "https://github.com/javascripture/javascripture",
  },
  web: {
    id: "web",
    shortName: "WEB",
    name: "World English Bible",
    note: "A modern-English public-domain translation.",
    href: "https://github.com/javascripture/javascripture",
  },
};

export const TRANSLATION_IDS = Object.keys(TRANSLATIONS) as TranslationPreference[];
