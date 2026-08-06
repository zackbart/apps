// Build-time option data for the preferences menu and the profile page, so the
// two lists cannot drift apart. Names and notes are reader-facing copy.
import type { FontPreference, SurfaceChoice, TranslationPreference } from "./client/shared";
import { TRANSLATIONS } from "./translations";

export type Option<T> = { value: T; name: string; note: string };
export type TranslationOption = Option<TranslationPreference> & { short: string };

export const SURFACE_OPTIONS: Option<SurfaceChoice>[] = [
  { value: "system", name: "System", note: "Paper by day, night by night." },
  { value: "paper", name: "Paper", note: "Black on white." },
  { value: "sepia", name: "Sepia", note: "Warm paper, lamplight." },
  { value: "night", name: "Night", note: "Warm off-white on near-black." },
];

export const FONT_OPTIONS: Option<FontPreference>[] = [
  { value: "crimson-pro", name: "Crimson Pro", note: "A classic book serif. The default." },
  { value: "eb-garamond", name: "EB Garamond", note: "Older and more formal." },
  { value: "lora", name: "Lora", note: "Warm and rounded." },
  { value: "cardo", name: "Cardo", note: "Scholarly, with Hebrew and Greek." },
  { value: "lexend", name: "Lexend", note: "Sans serif, built for easy reading." },
];

// The order the chips are laid out in, and the half-sentence each one gets
// under the picker. Names and abbreviations are not repeated here — they come
// from the same table the API, the colophon, and the email footer read.
const TRANSLATION_NOTES: Record<TranslationPreference, string> = {
  bsb: "modern and literal",
  csb: "modern and readable",
  esv: "modern and literal",
  nasb: "modern and formal",
  niv: "modern and widely read",
  nlt: "modern and meaning-based",
  kjv: "the 1611 Authorized Version",
  asv: "the 1901 revision",
  web: "modern, public domain",
};

export const TRANSLATION_OPTIONS: TranslationOption[] =
  (Object.keys(TRANSLATION_NOTES) as TranslationPreference[]).map((value) => ({
    value,
    short: TRANSLATIONS[value].shortName,
    name: TRANSLATIONS[value].name,
    note: TRANSLATION_NOTES[value],
  }));
