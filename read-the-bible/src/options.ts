// Build-time option data for the preferences menu and the profile page, so the
// two lists cannot drift apart. Names and notes are reader-facing copy.
import type { FontPreference, SurfaceChoice, TranslationPreference } from "./client/shared";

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

export const TRANSLATION_OPTIONS: TranslationOption[] = [
  { value: "bsb", short: "BSB", name: "Berean Standard Bible", note: "modern and literal" },
  { value: "csb", short: "CSB", name: "Christian Standard Bible", note: "modern and readable" },
  { value: "esv", short: "ESV", name: "English Standard Version", note: "modern and literal" },
  { value: "nasb", short: "NASB", name: "New American Standard Bible", note: "modern and formal" },
  { value: "niv", short: "NIV", name: "New International Version", note: "modern and widely read" },
  { value: "nlt", short: "NLT", name: "New Living Translation", note: "modern and meaning-based" },
  { value: "kjv", short: "KJV", name: "King James Version", note: "the 1611 Authorized Version" },
  { value: "asv", short: "ASV", name: "American Standard Version", note: "the 1901 revision" },
  { value: "web", short: "WEB", name: "World English Bible", note: "modern, public domain" },
];
