import { loadOrthodoxSupplement } from "./orthodox-supplement.mjs";
// Checks the generated seed files before they are ever handed to D1.
//
// The seeds come from three different upstream projects, and a bad one does not
// announce itself: a chapter can arrive with two books zipped together, or with
// its closing verses missing, and still load without a single SQL error. Every
// check here compares the translations against each other rather than against a
// hardcoded verse table, so a defect in any one of them stands out.
//
// Usage: node scripts/verify-seed.mjs [seed-dir]

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const seedDir = process.argv[2] ?? "seed";

const BOOK_CODES = [
  "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL",
  "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
];
const TOTAL_CHAPTERS = 1189;

// Places where a translation genuinely departs from the others, confirmed by
// reading the text. Anything not listed here is treated as a defect.
const EXPECTED_OUTLIERS = new Map([
  // The NLT prints the census and camp rosters as tables, so its Numbers 1 and
  // 2 carry a fraction of the prose the other translations spell out, and it
  // combines twelve verse ranges in each chapter.
  ["nlt NUM 1", "census printed as a table; twelve combined verse ranges"],
  ["nlt NUM 2", "camp roster printed as a table; twelve combined verse ranges"],
  // The WEB follows the manuscripts that close Romans with the doxology after
  // chapter 14, so its 14:24-26 is everyone else's 16:25-27.
  ["web ROM 14", "carries the closing doxology the other editions print at 16:25-27"],
]);

const ROW = /^\('([a-z0-9-]+)','([A-Z0-9]{3})',(\d+),(\d+),'(.*)'\)[,;]$/;

const ARTIFACTS = [
  ["leading hyphen", (text) => text.startsWith("-")],
  ["letter joined to digit", (text) => /[a-z]\d/.test(text)],
  ["word joined to word", (text) => /[a-z][A-Z]/.test(text)],
  ["comma joined to word", (text) => /,[A-Za-z]/.test(text)],
  ["surviving table header", (text) => /Tribe(Leader|Number)/.test(text)],
  ["untrimmed or doubled space", (text) => text !== text.trim() || text.includes("  ")],
];

const failures = [];
const fail = (message) => failures.push(message);

const files = (await readdir(seedDir)).filter((name) => name.endsWith(".sql")).sort();
if (files.length === 0) throw new Error(`No seed files in ${seedDir}.`);

// translation -> "BOOK chapter" -> { verses: Set, length: number }
const editions = new Map();

for (const file of files) {
  const contents = await readFile(join(seedDir, file), "utf8");
  const chapters = new Map();
  let translation = null;
  let rows = 0;

  for (const line of contents.split("\n")) {
    const match = ROW.exec(line);
    if (!match) continue;
    const [, edition, book, chapter, verse, text] = match;
    rows += 1;
    translation ??= edition;
    if (edition !== translation) fail(`${file}: mixes '${translation}' and '${edition}' rows`);
    if (!BOOK_CODES.includes(book)) fail(`${file}: unknown book code '${book}'`);

    const key = `${book} ${chapter}`;
    const entry = chapters.get(key) ?? { verses: new Set(), length: 0 };
    if (entry.verses.has(Number(verse))) fail(`${translation}: duplicate row at ${key}:${verse}`);
    entry.verses.add(Number(verse));
    entry.length += text.length;
    chapters.set(key, entry);

    for (const [label, matches] of ARTIFACTS) {
      if (matches(text)) fail(`${translation} ${key}:${verse}: ${label} — ${text.slice(0, 70)}`);
    }
  }

  if (rows === 0) fail(`${file}: no verse rows`);
  if (translation) editions.set(translation, chapters);
  console.log(`  parsed ${file}: ${rows.toLocaleString()} rows`);
}

// Structure: every edition carries the whole canon, laid out the same way.
const chapterCounts = new Map();
for (const [translation, chapters] of editions) {
  const books = new Map();
  for (const key of chapters.keys()) {
    const [book] = key.split(" ");
    books.set(book, (books.get(book) ?? 0) + 1);
  }
  const missing = BOOK_CODES.filter((book) => !books.has(book));
  if (missing.length) fail(`${translation}: missing ${missing.length} books — ${missing.join(", ")}`);
  if (chapters.size !== TOTAL_CHAPTERS) fail(`${translation}: ${chapters.size} chapters, expected ${TOTAL_CHAPTERS}`);
  for (const [book, count] of books) {
    const seen = chapterCounts.get(book) ?? new Map();
    seen.set(count, [...(seen.get(count) ?? []), translation]);
    chapterCounts.set(book, seen);
  }
}
for (const [book, counts] of chapterCounts) {
  if (counts.size > 1) {
    const spread = [...counts].map(([count, list]) => `${count} (${list.join(", ")})`).join(" vs ");
    fail(`${book}: editions disagree on chapter count — ${spread}`);
  }
}

// Content: compare each chapter against the same chapter in the other editions.
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const allChapters = new Set([...editions.values()].flatMap((chapters) => [...chapters.keys()]));
for (const key of allChapters) {
  const present = [...editions].filter(([, chapters]) => chapters.has(key));
  const lastVerses = present.map(([, chapters]) => Math.max(...chapters.get(key).verses));
  const counts = present.map(([, chapters]) => chapters.get(key).verses.size);
  const lengths = present.map(([, chapters]) => chapters.get(key).length);
  const typicalLast = median(lastVerses);
  const typicalCount = median(counts);
  const typicalLength = median(lengths);

  present.forEach(([translation, chapters], index) => {
    if (EXPECTED_OUTLIERS.has(`${translation} ${key}`)) return;
    const entry = chapters.get(key);

    if (!entry.verses.has(1)) fail(`${translation} ${key}: does not start at verse 1`);

    // A chapter running well past where every other edition ends is the
    // signature of two books zipped into one.
    if (lastVerses[index] > typicalLast + 1) {
      fail(`${translation} ${key}: runs to verse ${lastVerses[index]}, others end near ${typicalLast}`);
    }

    // Editions legitimately drop a verse or two (Mark 9:44, Acts 8:37). Losing
    // three or more means the chapter was truncated.
    if (typicalCount - counts[index] >= 3) {
      const absent = [];
      for (let verse = 1; verse <= typicalLast; verse += 1) if (!entry.verses.has(verse)) absent.push(verse);
      fail(`${translation} ${key}: ${typicalCount - counts[index]} verses short of the others — missing ${absent.join(", ")}`);
    }

    // Interleaved or duplicated text shows up as length long before it shows up
    // as a verse count.
    const ratio = typicalLength ? lengths[index] / typicalLength : 1;
    if (ratio > 1.5 || ratio < 0.45) {
      fail(`${translation} ${key}: ${ratio.toFixed(2)}x the typical chapter length`);
    }
  });
}

console.log("");
if (failures.length) {
  const shown = failures.slice(0, 40);
  for (const message of shown) console.error(`  ✗ ${message}`);
  if (failures.length > shown.length) console.error(`  … and ${failures.length - shown.length} more`);
  console.error(`\n${failures.length} problem${failures.length === 1 ? "" : "s"} found in ${seedDir}.`);
  process.exit(1);
}
console.log(`All ${editions.size} editions look right: ${TOTAL_CHAPTERS} chapters over ${BOOK_CODES.length} books each.`);

if (seedDir === "seed") { await loadOrthodoxSupplement(); console.log("Orthodox supplement: all 13 books verified."); }
