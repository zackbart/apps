// Checks that a live D1 database holds exactly what the seed files say.
//
// verify-seed.mjs proves the files are right; this proves the database got
// them. A seed run can be interrupted, aimed at the wrong database, or leave
// rows behind from an edition that has since been rebuilt, and none of that
// shows up in a row count alone. So this compares a fingerprint of every book
// in every edition — verse count, total text length, and the sum of each
// verse's first character — against the same figures read from seed/.
//
// Usage: node scripts/verify-seed-db.mjs <wrangler d1 args>
//   node scripts/verify-seed-db.mjs readthebible-db --remote
//   node scripts/verify-seed-db.mjs readthebible-db-preview --env preview --remote

import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const target = process.argv.slice(2);
if (target.length === 0) throw new Error("Usage: node scripts/verify-seed-db.mjs <wrangler d1 args>");

const seedDir = "seed";
// One INSERT row per line, exactly as the build-*-seed.mjs scripts write them.
const ROW = /^\('([a-z0-9-]+)','([A-Z0-9]{3})',\d+,\d+,'(.*)'\)[,;]$/;

// Verse count and total length alone are too coarse — they miss a word that
// was recased or swapped for another of the same length. Counting how often a
// few common characters occur catches any substitution, anywhere in a verse,
// and D1 has no hash function to do it more directly.
const PROBES = ["e", "o", "t", "a", "s", "E", "O", "T", "A", "S", "’", ","];
const probeColumns = PROBES
  .map((char, index) => `SUM(LENGTH(text)-LENGTH(REPLACE(text,'${char === "'" ? "''" : char}',''))) p${index}`)
  .join(",\n  ");

const FINGERPRINT = `SELECT translation||' '||book_code AS k, COUNT(*) n,
  SUM(LENGTH(text)) len, COALESCE(SUM(UNICODE(SUBSTR(text,1,1))),0) fc,
  ${probeColumns}
  FROM verses GROUP BY 1 ORDER BY 1`;

const fromFiles = new Map();
for (const file of (await readdir(seedDir)).filter((name) => name.endsWith(".sql")).sort()) {
  for (const line of (await readFile(join(seedDir, file), "utf8")).split("\n")) {
    const match = ROW.exec(line);
    if (!match) continue;
    const [, translation, book, escaped] = match;
    const text = escaped.replaceAll("''", "'");
    const key = `${translation} ${book}`;
    const entry = fromFiles.get(key) ?? { n: 0, len: 0, fc: 0, probes: PROBES.map(() => 0) };
    entry.n += 1;
    // SQLite LENGTH() counts characters and UNICODE() reads the first one.
    entry.len += [...text].length;
    if (text.length) entry.fc += text.codePointAt(0);
    PROBES.forEach((char, index) => {
      let count = 0;
      for (let at = text.indexOf(char); at !== -1; at = text.indexOf(char, at + 1)) count += 1;
      entry.probes[index] += count;
    });
    fromFiles.set(key, entry);
  }
}
if (fromFiles.size === 0) throw new Error(`No verse rows in ${seedDir}.`);

console.log(`Reading ${target.join(" ")} …`);
const { stdout } = await run("npx", ["wrangler", "d1", "execute", ...target, "-y", "--json", "--command", FINGERPRINT], {
  maxBuffer: 64 * 1024 * 1024,
});
const results = JSON.parse(stdout.slice(stdout.indexOf("[")))[0]?.results ?? [];
const fromDb = new Map(results.map((row) =>
  [row.k, { n: row.n, len: row.len, fc: row.fc, probes: PROBES.map((_, index) => row[`p${index}`]) }]));

const problems = [];
for (const key of fromFiles.keys()) if (!fromDb.has(key)) problems.push(`${key}: in the seed files, not in the database`);
for (const key of fromDb.keys()) if (!fromFiles.has(key)) problems.push(`${key}: in the database, not in the seed files`);
for (const [key, file] of fromFiles) {
  const db = fromDb.get(key);
  if (!db) continue;
  if (db.n !== file.n) problems.push(`${key}: ${db.n} verses in the database, ${file.n} in the seed file`);
  else if (db.len !== file.len) problems.push(`${key}: same verse count, ${db.len - file.len} characters of difference`);
  else if (db.fc !== file.fc || db.probes.some((count, index) => count !== file.probes[index])) {
    problems.push(`${key}: same verse count and length, but the text differs`);
  }
}

console.log("");
if (problems.length) {
  for (const problem of problems.slice(0, 40)) console.error(`  ✗ ${problem}`);
  if (problems.length > 40) console.error(`  … and ${problems.length - 40} more`);
  console.error(`\n${problems.length} difference${problems.length === 1 ? "" : "s"} between ${seedDir} and the database.`);
  process.exit(1);
}
const editions = new Set([...fromFiles.keys()].map((key) => key.split(" ")[0]));
console.log(`Database matches ${seedDir}: ${editions.size} editions, ${fromFiles.size} books, ` +
  `${[...fromFiles.values()].reduce((total, entry) => total + entry.n, 0).toLocaleString()} verses.`);
