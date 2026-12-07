export type TranslationPreference = "bsb" | "asv" | "csb" | "esv" | "kjv" | "nasb" | "niv" | "nlt" | "web";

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
  csb: {
    id: "csb",
    shortName: "CSB",
    name: "Christian Standard Bible",
    note: "A modern, readable translation; © Holman Bible Publishers.",
    href: "https://www.biblegateway.com/versions/Christian-Standard-Bible-CSB/",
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
  nasb: {
    id: "nasb",
    shortName: "NASB",
    name: "New American Standard Bible",
    note: "A modern, formal-equivalence translation; © The Lockman Foundation.",
    href: "https://www.biblegateway.com/versions/New-American-Standard-Bible-NASB/",
  },
  niv: {
    id: "niv",
    shortName: "NIV",
    name: "New International Version",
    note: "A modern, widely read translation; © Biblica.",
    href: "https://www.biblegateway.com/versions/New-International-Version-NIV-Bible/",
  },
  nlt: {
    id: "nlt",
    shortName: "NLT",
    name: "New Living Translation",
    note: "A modern, meaning-based translation; © Tyndale House Foundation.",
    href: "https://www.biblegateway.com/versions/New-Living-Translation-NLT-Bible/",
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
