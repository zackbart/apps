import { readFile, writeFile } from "node:fs/promises";

const [translation, input, output, sourceUrl = "https://github.com/jadenzaleski/bible-translations"] = process.argv.slice(2);
if (!translation || !input || !output) {
  throw new Error("Usage: node scripts/build-bible-translations-seed.mjs <translation> <input.json> <output.sql> [source-url]");
}
if (!/^[a-z0-9-]+$/.test(translation)) throw new Error("Translation must be a lowercase slug.");

const bookCodes = [
  "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL",
  "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
];

const bible = JSON.parse(await readFile(input, "utf8"));
const books = Object.entries(bible);
if (books.length !== bookCodes.length) throw new Error(`Expected 66 books, found ${books.length}.`);

const rows = [];
books.forEach(([, chapters], bookIndex) => {
  Object.entries(chapters).forEach(([chapter, verses]) => {
    Object.entries(verses).forEach(([verse, text]) => {
      const quoted = String(text).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().replaceAll("'", "''");
      rows.push(`('${translation}','${bookCodes[bookIndex]}',${chapter},${verse},'${quoted}')`);
    });
  });
});

const batches = [];
for (let index = 0; index < rows.length; index += 100) {
  batches.push(`INSERT OR REPLACE INTO verses (translation, book_code, chapter, verse, text) VALUES\n${rows.slice(index, index + 100).join(",\n")};`);
}

const header = `-- ${translation.toUpperCase()} — licensed Bible text; personal use only.\n-- Source: ${sourceUrl}\n`;
await writeFile(output, `${header}PRAGMA defer_foreign_keys = true;\nDELETE FROM verses WHERE translation = '${translation}';\n${batches.join("\n")}\n`, "utf8");
console.log(`Wrote ${rows.length} ${translation.toUpperCase()} verses to ${output}`);
