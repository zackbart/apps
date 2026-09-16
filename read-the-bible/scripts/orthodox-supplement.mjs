import { readFile } from "node:fs/promises";

export const supplementChapterCounts = Object.freeze({
  TOB: 14, JDT: 16, ESG: 10, WIS: 19, SIR: 51, BAR: 6,
  "1MA": 16, "2MA": 15, "3MA": 7, "1ES": 9, PRM: 1, PSX: 1, DNG: 14,
});

export async function loadOrthodoxSupplement() {
  const sql = await readFile(new URL("../seed/supplements/web-dc.sql", import.meta.url), "utf8");
  const books = {};
  const tuple = /\('web-dc','([^']+)',(\d+),(\d+),'((?:[^']|'')*)'\)(?:,|;)/g;
  for (const match of sql.matchAll(tuple)) {
    const [, code, chapter, verse, text] = match;
    if (!supplementChapterCounts[code]) throw new Error(`Unknown supplement book ${code}`);
    const chapters = books[`web-dc/${code}`] ??= [];
    const rows = chapters[Number(chapter) - 1] ??= [];
    if (rows.some(([number]) => number === Number(verse))) throw new Error(`Duplicate ${code} ${chapter}:${verse}`);
    rows.push([Number(verse), text.replaceAll("''", "'")]);
  }
  for (const [code, count] of Object.entries(supplementChapterCounts)) {
    const chapters = books[`web-dc/${code}`];
    if (chapters?.length !== count) throw new Error(`Incomplete supplement ${code}`);
    for (let index = 0; index < count; index++) {
      const rows = chapters[index];
      if (!rows?.length || rows[0][0] !== 1 || rows.some(([verse, text], i) => !text.trim() || !Number.isInteger(verse) || verse < 1 || (i > 0 && verse <= rows[i - 1][0]))) {
        throw new Error(`Incomplete supplement ${code} ${index + 1}`);
      }
    }
  }
  return books;
}
