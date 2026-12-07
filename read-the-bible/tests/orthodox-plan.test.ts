import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BIBLE_BOOKS, ORTHODOX_PLAN, PLAN_CATALOG, PUBLISHED_PLAN_SCHEDULES, planScheduleFingerprint } from "../src/plan";
import { passageSources, sliceVerses } from "../src/passages";
import { selectPlanDay } from "../src/plan-engine";

const track = (id: string) => ORTHODOX_PLAN.tracks.find(t => t.id === id)!;
const passage = (id: string, day: number) => track(id).entries[day - 1].chapters[0];

describe("Orthodox Ten Lists", () => {
  it("preserves the supplied order, independent cycles, and the existing canon", () => {
    expect(ORTHODOX_PLAN.tracks.map(t => t.id)).toEqual([
      "pentateuch", "odes", "histories", "psalms", "wisdom", "prophets", "gospels", "acts", "pauline", "epistles-revelation",
    ]);
    expect(track("odes").entries).toHaveLength(9);
    expect(track("psalms").entries).toHaveLength(151);
    expect(BIBLE_BOOKS).toHaveLength(66);
    expect(BIBLE_BOOKS.reduce((n, b) => n + b.chapters, 0)).toBe(1189);
    const history = track("histories").entries.map(e => e.chapters[0].bookCode);
    expect([...new Set(history)]).toEqual(["JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "PRM", "1ES", "EZR", "NEH", "TOB", "JDT", "ESG", "1MA", "2MA", "3MA"]);
    expect([...new Set(track("prophets").entries.map(e => e.chapters[0].bookCode))]).toEqual([
      "HOS", "AMO", "MIC", "JOL", "OBA", "JON", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL", "ISA", "JER", "BAR", "LAM", "LJE", "EZK", "DNG",
    ]);
    const selected = selectPlanDay(ORTHODOX_PLAN, ORTHODOX_PLAN.tracks.map(t => ({ trackId: t.id, position: 0, anchorDate: "2026-01-01" })), "2026-01-10");
    expect(selected.entries.map(e => e.position)).toEqual([9, 0, 9, 9, 9, 9, 9, 9, 9, 9]);
    for (const plan of PLAN_CATALOG) expect(planScheduleFingerprint(plan)).toBe(PUBLISHED_PLAN_SCHEDULES[plan.id]);
  });

  it("maps every Psalm join and split and the disjoint ninth Ode", () => {
    expect(passageSources(passage("psalms", 9)).map(s => s.chapter)).toEqual([9, 10]);
    expect(passageSources(passage("psalms", 113)).map(s => s.chapter)).toEqual([114, 115]);
    expect(passageSources(passage("psalms", 114))).toEqual([{ bookCode: "PSA", chapter: 116, fromVerse: 1, toVerse: 9 }]);
    expect(passageSources(passage("psalms", 115))).toEqual([{ bookCode: "PSA", chapter: 116, fromVerse: 10, toVerse: 19 }]);
    expect(passageSources(passage("psalms", 146))).toEqual([{ bookCode: "PSA", chapter: 147, fromVerse: 1, toVerse: 11 }]);
    expect(passageSources(passage("psalms", 147))).toEqual([{ bookCode: "PSA", chapter: 147, fromVerse: 12, toVerse: 20 }]);
    expect(passageSources(passage("psalms", 151))).toEqual([{ bookCode: "PSX", chapter: 1, edition: "web-dc" }]);
    expect(passageSources(passage("odes", 6))).toEqual([{ bookCode: "JON", chapter: 2, fromVerse: 2, toVerse: 9 }]);
    expect(passageSources(passage("odes", 9)).flatMap(s => sliceVerses(Array.from({ length: 80 }, (_, i) => ({ verse: i + 1 })), s)).map(v => v.verse))
      .toEqual([...Array.from({ length: 10 }, (_, i) => i + 46), ...Array.from({ length: 12 }, (_, i) => i + 68)]);
  });

  it("resolves every source passage in every shipped edition without dropping whole readings", () => {
    const rows = new Map<string, { verse: number; text: string }[]>();
    for (const file of ["asv", "bsb", "csb", "esv", "kjv", "nasb", "niv", "nlt", "web", "supplements/web-dc"]) {
      const sql = readFileSync(new URL(`../seed/${file}.sql`, import.meta.url), "utf8");
      for (const [, edition, code, chapter, verse, text] of sql.matchAll(/\('([^']+)','([^']+)',(\d+),(\d+),'((?:[^']|'')*)'\)(?:,|;)/g)) {
        const key = `${edition}/${code}/${chapter}`;
        const chapterRows = rows.get(key) ?? [];
        chapterRows.push({ verse: Number(verse), text });
        rows.set(key, chapterRows);
      }
    }
    for (const edition of ["asv", "bsb", "csb", "esv", "kjv", "nasb", "niv", "nlt", "web"]) {
      for (const t of ORTHODOX_PLAN.tracks) for (const entry of t.entries) for (const p of entry.chapters) {
        for (const source of passageSources(p)) {
          const key = `${source.edition ?? edition}/${source.bookCode}/${source.chapter}`;
          const selected = sliceVerses(rows.get(key) ?? [], source);
          expect(selected.length, key).toBeGreaterThan(0);
          expect(selected.some(v => v.text.trim()), key).toBe(true);
          if (source.edition) expect(selected.every(v => v.text.trim()), key).toBe(true);
          if (source.fromVerse) expect(selected[0].verse, key).toBe(source.fromVerse);
          if (source.toVerse) expect(selected.at(-1)!.verse, key).toBe(source.toVerse);
        }
      }
    }
  });
});
