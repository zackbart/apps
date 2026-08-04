import { readFile, writeFile } from "node:fs/promises";

const [translation, input, output, sourceUrl = "https://ebible.org/"] = process.argv.slice(2);
if (!translation || !input || !output) {
  throw new Error("Usage: node scripts/build-bible-seed.mjs <translation> <input.txt> <output.sql> [source-url]");
}
if (!/^[a-z0-9-]+$/.test(translation)) throw new Error("Translation must be a lowercase slug.");

const source = await readFile(input, "utf8");
const rows = [];
const canonicalBooks = new Set([
  "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL",
  "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
]);
const bookAliases = new Map([
  ["1JO", "1JN"], ["2JO", "2JN"], ["3JO", "3JN"],
  ["EZE", "EZK"], ["JAM", "JAS"], ["JOE", "JOL"], ["JOH", "JHN"],
  ["MAR", "MRK"], ["NAH", "NAM"], ["PHI", "PHP"], ["SOL", "SNG"],
]);

for (const line of source.split(/\r?\n/)) {
  if (!line.trim()) continue;
  const match = line.match(/^([1-4A-Z][A-Z]{2}) (\d+):(\d+) (.*)$/);
  if (!match) throw new Error(`Could not parse line: ${line.slice(0, 80)}`);
  const [, sourceBook, chapter, verse, text] = match;
  const book = bookAliases.get(sourceBook) ?? sourceBook;
  if (!canonicalBooks.has(book)) continue;
  const quoted = text.replaceAll("'", "''");
  rows.push(`('${translation}','${book}',${chapter},${verse},'${quoted}')`);
}

const batches = [];
for (let index = 0; index < rows.length; index += 100) {
  batches.push(`INSERT OR REPLACE INTO verses (translation, book_code, chapter, verse, text) VALUES\n${rows.slice(index, index + 100).join(",\n")};`);
}

const header = `-- Translation: ${translation}.\n-- Source: ${sourceUrl}\n`;
await writeFile(output, `${header}PRAGMA defer_foreign_keys = true;\nDELETE FROM verses WHERE translation = '${translation}';\n${batches.join("\n")}\n`, "utf8");
console.log(`Wrote ${rows.length} verses to ${output}`);
