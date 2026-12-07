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

// BibleGateway lays the census and leader lists out as HTML tables. The
// upstream scrape drops the markup without putting anything in its place, so
// the header cells survive as text and the remaining cells run together.
const TABLE_HEADINGS = ["TribeLeaderNumber", "TribeLeader", "TribeNumber"];

function repairFlattenedTable(text) {
  let repaired = text;
  for (const heading of TABLE_HEADINGS) repaired = repaired.replaceAll(heading, " ");
  // Only a lowercase letter can start a lost boundary: the apostrophe in an
  // all-capitals verse ("WON’T") is not one.
  repaired = repaired.replace(/([a-z])([A-Z])/g, "$1 $2");
  repaired = repaired.replace(/(\))([A-Z])/g, "$1 $2");
  repaired = repaired.replace(/([a-zA-Z])(\d)/g, "$1 $2");
  repaired = repaired.replace(/,([A-Za-z])/g, ", $1");
  // The one cell boundary that fell between two lowercase words.
  return repaired.replaceAll("descendantsfrom", "descendants from");
}

const rows = [];
books.forEach(([, chapters], bookIndex) => {
  Object.entries(chapters).forEach(([chapter, verses]) => {
    const entries = Object.entries(verses);
    // Where the printed text combines a verse range ("20-21"), the scrape keeps
    // one entry marked with a leading hyphen and renumbers the chapter from
    // there. Walk the chapter so every entry carries its printed verse number.
    const hasRanges = entries.some(([, text]) => String(text).startsWith("-"));
    let printed = 1;
    entries.forEach(([verse, text]) => {
      const stripped = String(text).replace(/<[^>]+>/g, "");
      const isRange = hasRanges && stripped.startsWith("-");
      const number = hasRanges ? printed : verse;
      printed += isRange ? 2 : 1;
      const repaired = repairFlattenedTable(stripped.replace(/^-\s*/, ""));
      const quoted = repaired.replace(/\s+/g, " ").trim().replaceAll("'", "''");
      rows.push(`('${translation}','${bookCodes[bookIndex]}',${chapter},${number},'${quoted}')`);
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
