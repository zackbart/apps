// Build-time option data for the preferences menu and the profile page, so the
// two lists cannot drift apart. Names and notes are reader-facing copy.
import type { FontPreference, ThemePreference, TranslationPreference } from "./client/shared";

export type Option<T> = { value: T; name: string; note: string };

export const SURFACE_OPTIONS: Option<ThemePreference>[] = [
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

export const TRANSLATION_OPTIONS: Option<TranslationPreference>[] = [
  { value: "bsb", name: "Berean Standard Bible", note: "BSB · modern and literal" },
  { value: "esv", name: "English Standard Version", note: "ESV · modern and literal" },
  { value: "kjv", name: "King James Version", note: "KJV · the 1611 Authorized Version" },
  { value: "asv", name: "American Standard Version", note: "ASV · 1901" },
  { value: "web", name: "World English Bible", note: "WEB · modern, public domain" },
];
