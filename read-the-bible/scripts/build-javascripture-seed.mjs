import { readFile, writeFile } from "node:fs/promises";

const [translation, input, output, sourceUrl = "https://github.com/javascripture/javascripture"] = process.argv.slice(2);
if (!translation || !input || !output) {
  throw new Error("Usage: node scripts/build-javascripture-seed.mjs <translation> <input.json> <output.sql> [source-url]");
}

const bookCodes = [
  "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL",
  "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
];

const bible = JSON.parse(await readFile(input, "utf8"));
const books = Object.entries(bible.books);
if (books.length !== bookCodes.length) throw new Error(`Expected 66 books, found ${books.length}.`);

const cleanText = (verse) => {
  if (typeof verse === "string") return verse.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  if (!Array.isArray(verse)) return "";
  return verse.map((word) => String(word?.[0] ?? "").replaceAll("/", ""))
    .filter(Boolean)
    .join(" ")
    .replace(/\s+([,.!?;:\)\]\}])/g, "$1")
    .replace(/([\(\[\{“‘])\s+/g, "$1")
    .replace(/\s+([’”])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
};

const rows = [];
books.forEach(([, chapters], bookIndex) => {
  chapters.forEach((chapter, chapterIndex) => {
    chapter.forEach((verse, verseIndex) => {
      const text = cleanText(verse).replaceAll("'", "''");
      rows.push(`('${translation}','${bookCodes[bookIndex]}',${chapterIndex + 1},${verseIndex + 1},'${text}')`);
    });
  });
});

const batches = [];
for (let index = 0; index < rows.length; index += 100) {
  batches.push(`INSERT OR REPLACE INTO verses (translation, book_code, chapter, verse, text) VALUES\n${rows.slice(index, index + 100).join(",\n")};`);
}

const details = [bible.versionName, bible.meta?.copyright, bible.meta?.license].filter(Boolean).join(" — ");
const header = `-- ${details}\n-- Source: ${sourceUrl}\n`;
await writeFile(output, `${header}PRAGMA defer_foreign_keys = true;\nDELETE FROM verses WHERE translation = '${translation}';\n${batches.join("\n")}\n`, "utf8");
console.log(`Wrote ${rows.length} ${translation.toUpperCase()} verses to ${output}`);
