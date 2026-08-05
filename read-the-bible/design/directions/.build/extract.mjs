// Pulls the ten chapters of the mocked day out of the KJV seed and writes the
// shared data blob that gets inlined into each mockup. Not shipped; the
// mockups themselves are self-contained once built.
import { readFileSync, writeFileSync } from "node:fs";

const DAY = [
  { n: 1, list: "Gospels", code: "MRK", ch: 4, ref: "Mark 4", cycle: 89, pos: 32 },
  { n: 2, list: "The Law", code: "EXO", ch: 26, ref: "Exodus 26", cycle: 187, pos: 76 },
  { n: 3, list: "Paul & Hebrews", code: "ROM", ch: 8, ref: "Romans 8", cycle: 78, pos: 8 },
  { n: 4, list: "Letters", code: "REV", ch: 3, ref: "Revelation 3", cycle: 65, pos: 46 },
  { n: 5, list: "Wisdom", code: "JOB", ch: 38, ref: "Job 38", cycle: 62, pos: 38 },
  { n: 6, list: "Psalms", code: "PSA", ch: 23, ref: "Psalm 23", cycle: 150, pos: 23 },
  { n: 7, list: "Proverbs", code: "PRO", ch: 4, ref: "Proverbs 4", cycle: 31, pos: 4 },
  { n: 8, list: "History", code: "2SA", ch: 7, ref: "2 Samuel 7", cycle: 249, pos: 87 },
  { n: 9, list: "Prophets", code: "ISA", ch: 55, ref: "Isaiah 55", cycle: 250, pos: 55 },
  { n: 10, list: "Acts", code: "ACT", ch: 9, ref: "Acts 9", cycle: 28, pos: 9 },
];

const sql = readFileSync(new URL("../../../seed/kjv.sql", import.meta.url), "utf8");
// The last row of each INSERT batch ends in `;` rather than `,`, so both close
// the line — miss that and verses go missing at random.
const line = /^\('kjv','([A-Z0-9]{3})',(\d+),(\d+),'([\s\S]*)'\)[,;]?$/;

const wanted = new Map(DAY.map((d) => [`${d.code}|${d.ch}`, []]));
for (const raw of sql.split("\n")) {
  const m = raw.match(line);
  if (!m) continue;
  const key = `${m[1]}|${Number(m[2])}`;
  const bucket = wanted.get(key);
  if (bucket) bucket.push([Number(m[3]), m[4].replace(/''/g, "'")]);
}

const data = DAY.map((d) => {
  const verses = wanted.get(`${d.code}|${d.ch}`);
  if (!verses || !verses.length) throw new Error(`no verses for ${d.ref}`);
  verses.sort((a, b) => a[0] - b[0]);
  return { n: d.n, list: d.list, ref: d.ref, cycle: d.cycle, pos: d.pos, v: verses };
});

const blob = `var DAY = ${JSON.stringify(data)};`;
writeFileSync(new URL("day.js", import.meta.url), blob);
console.log(`${blob.length} bytes, ${data.map((d) => `${d.ref}:${d.v.length}`).join(" ")}`);

// The ten lists themselves, read out of the app's own plan so the About page
// can't drift from what the reader is actually cycling through.
const plan = readFileSync(new URL("../../../src/plan.ts", import.meta.url), "utf8");
const listRe = /id:\s*(\d+),\s*name:\s*"([^"]+)",\s*chapters:\s*expand\(\[([\s\S]*?)\]\)/g;
const bookRe = /\["[A-Z0-9]{3}",\s*"([^"]+)",\s*(\d+)\]/g;

const lists = [];
for (const m of plan.matchAll(listRe)) {
  const books = [...m[3].matchAll(bookRe)].map((b) => [b[1], Number(b[2])]);
  lists.push({
    n: Number(m[1]),
    name: m[2],
    cycle: books.reduce((sum, b) => sum + b[1], 0),
    books,
  });
}
if (lists.length !== 10) throw new Error(`parsed ${lists.length} lists, expected 10`);

const listBlob = `var LISTS = ${JSON.stringify(lists)};`;
writeFileSync(new URL("lists.js", import.meta.url), listBlob);
console.log(lists.map((l) => `${l.name}:${l.cycle}`).join(" "));
