import type { BibleBook, PlanDayEntry, PlanTrack, RepeatingPlan } from "./plan";
import type { PassageReference, SourceSlice } from "./passages";

/** Counts verified against the pinned WEB Classic VPL export in seed/supplements. */
export const SUPPLEMENT_BOOKS: readonly BibleBook[] = [
  { code: "TOB", name: "Tobit", chapters: 14 },
  { code: "JDT", name: "Judith", chapters: 16 },
  { code: "ESG", name: "Esther", chapters: 10 },
  { code: "WIS", name: "Wisdom of Solomon", chapters: 19 },
  { code: "SIR", name: "Wisdom of Sirach", chapters: 51 },
  { code: "BAR", name: "Baruch", chapters: 6 },
  { code: "1MA", name: "1 Maccabees", chapters: 16 },
  { code: "2MA", name: "2 Maccabees", chapters: 15 },
  { code: "3MA", name: "3 Maccabees", chapters: 7 },
  { code: "1ES", name: "1 Ezra", chapters: 9 },
  { code: "PRM", name: "Prayer of Manasseh", chapters: 1 },
  { code: "PSX", name: "Psalm 151", chapters: 1 },
  { code: "DNG", name: "Daniel", chapters: 14 },
];

export const ORTHODOX_DISPLAY_BOOKS: readonly BibleBook[] = [
  ...SUPPLEMENT_BOOKS,
  { code: "PSL", name: "Psalm", chapters: 151 },
  { code: "ODE", name: "Ode", chapters: 9 },
  { code: "LJE", name: "Epistle of Jeremiah", chapters: 1 },
];

export function makeOrthodoxPlan(books: readonly BibleBook[]): RepeatingPlan {
  const canonical = new Map(books.map(book => [book.code, book]));
  const supplement = new Map(SUPPLEMENT_BOOKS.map(book => [book.code, book]));
  const names: Record<string, string> = {
    "1SA": "1 Kingdoms", "2SA": "2 Kingdoms", "1KI": "3 Kingdoms", "2KI": "4 Kingdoms",
    EZR: "2 Ezra", PRO: "Proverbs of Solomon", SNG: "Song of Songs", LAM: "Lamentations of Jeremiah",
  };
  const chapterEntries = (codes: readonly string[]): PlanDayEntry[] => codes.flatMap(code => {
    const book = canonical.get(code) ?? supplement.get(code)!;
    const count = code === "BAR" ? 5 : book.chapters;
    return Array.from({ length: count }, (_, i) => {
      const chapter = i + 1;
      const sources: readonly SourceSlice[] | undefined = supplement.has(code)
        ? [{ bookCode: code, chapter, edition: "web-dc" }] : undefined;
      const reference = names[code] ? `${names[code]} ${chapter}` : undefined;
      return { chapters: [{ bookCode: code, bookName: book.name, chapter, ...(sources && { sources }), ...(reference && { reference }) }] };
    });
  });
  const source = (bookCode: string, chapter: number, fromVerse?: number, toVerse?: number): SourceSlice =>
    ({ bookCode, chapter, ...(fromVerse !== undefined && { fromVerse, toVerse }) });
  const psalms: PlanDayEntry[] = Array.from({ length: 151 }, (_, i) => {
    const n = i + 1;
    let sources: readonly SourceSlice[];
    if (n <= 8 || n >= 148 && n <= 150) sources = [source("PSA", n)];
    else if (n === 9) sources = [source("PSA", 9), source("PSA", 10)];
    else if (n <= 112) sources = [source("PSA", n + 1)];
    else if (n === 113) sources = [source("PSA", 114), source("PSA", 115)];
    else if (n === 114) sources = [source("PSA", 116, 1, 9)];
    else if (n === 115) sources = [source("PSA", 116, 10, 19)];
    else if (n <= 145) sources = [source("PSA", n + 1)];
    else if (n === 146) sources = [source("PSA", 147, 1, 11)];
    else if (n === 147) sources = [source("PSA", 147, 12, 20)];
    else sources = [{ bookCode: "PSX", chapter: 1, edition: "web-dc" }];
    return { chapters: [{ bookCode: "PSL", bookName: "Psalm", chapter: n, reference: `Psalm ${n} (LXX)`, sources }] };
  });
  const ode = (number: number, title: string, reference: string, sources: readonly SourceSlice[]): PlanDayEntry => ({
    label: `Ode ${number}: ${title}`,
    chapters: [{ bookCode: "ODE", bookName: "Ode", chapter: number, reference: `Ode ${number}: ${reference}`, sources }],
  });
  const odes = [
    ode(1, "Song of Moses", "Exodus 15:1-19", [source("EXO", 15, 1, 19)]),
    ode(2, "Song of Moses", "Deuteronomy 32:1-43", [source("DEU", 32, 1, 43)]),
    ode(3, "Prayer of Hannah", "1 Kingdoms 2:1-10", [source("1SA", 2, 1, 10)]),
    ode(4, "Prayer of Habakkuk", "Habakkuk 3:1-19", [source("HAB", 3, 1, 19)]),
    ode(5, "Prayer of Isaiah", "Isaiah 26:9-20", [source("ISA", 26, 9, 20)]),
    ode(6, "Prayer of Jonah", "Jonah 2:3-10 (LXX)", [source("JON", 2, 2, 9)]),
    ode(7, "Prayer of the Three Holy Youths", "Daniel 3:26-56", [{ ...source("DNG", 3, 26, 56), edition: "web-dc" }]),
    ode(8, "Song of the Three Holy Youths", "Daniel 3:57-88", [{ ...source("DNG", 3, 57, 88), edition: "web-dc" }]),
    ode(9, "Magnificat and Song of Zacharias", "Luke 1:46-55, 68-79", [source("LUK", 1, 46, 55), source("LUK", 1, 68, 79)]),
  ];
  const track = (id: string, name: string, summary: string, entries: readonly PlanDayEntry[]): PlanTrack =>
    ({ id, name, summary, kind: "repeat", entries });
  const prophets = chapterEntries(["HOS", "AMO", "MIC", "JOL", "OBA", "JON", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL", "ISA", "JER", "BAR", "LAM"]);
  const epistle: PassageReference = {
    bookCode: "LJE", bookName: "Epistle of Jeremiah", chapter: 1,
    sources: [{ bookCode: "BAR", chapter: 6, edition: "web-dc" }],
  };
  prophets.push({ chapters: [epistle] }, ...chapterEntries(["EZK", "DNG"]));
  return {
    id: "orthodox-ten-lists", name: "Orthodox Ten Lists", shortName: "Orthodox Ten Lists", kind: "repeat",
    dailyLoad: "Nine chapters and one Ode", duration: "Never ends", shape: "10 lists, cycling",
    blurb: "Ten independent lists following the Orthodox Study Bible's book order, including the deuterocanon, 151 Psalms and the Nine Odes.",
    method: [
      "Read one chapter from each list and one Ode. Each list returns to its beginning independently. Use calendar pacing or check off each reading at your own pace.",
      "Book order and Psalm numbers follow your Orthodox Study Bible list. Text uses your selected translation, with World English Bible readings for the additional books and Greek Esther and Daniel. This is a reading-plan adaptation, not the Orthodox Study Bible translation.",
      "Psalm readings combine or divide the corresponding Hebrew-numbered Psalms. Verse numbers remain those of the source translation. The Prayer of Manasseh follows 2 Chronicles; Susanna and Bel and the Dragon are Daniel 13 and 14 in the source text.",
    ],
    controls: { shiftDays: true, startingPositions: true, restart: false, checklist: true },
    tracks: [
      track("pentateuch", "The Pentateuch", "Genesis through Deuteronomy", chapterEntries(["GEN", "EXO", "LEV", "NUM", "DEU"])),
      track("odes", "The Nine Odes", "Nine biblical songs and prayers", odes),
      track("histories", "The Histories", "Joshua through 3 Maccabees", chapterEntries(["JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "PRM", "1ES", "EZR", "NEH", "TOB", "JDT", "ESG", "1MA", "2MA", "3MA"])),
      track("psalms", "The Psalms", "Psalms 1-151 in Septuagint numbering", psalms),
      track("wisdom", "Wisdom Literature", "Job through Wisdom of Sirach", chapterEntries(["JOB", "PRO", "ECC", "SNG", "WIS", "SIR"])),
      track("prophets", "The Prophets", "Hosea through Daniel, with the Greek additions", prophets),
      track("gospels", "The Gospels", "Matthew, Mark, Luke, John", chapterEntries(["MAT", "MRK", "LUK", "JHN"])),
      track("acts", "Acts", "The Acts of the Apostles", chapterEntries(["ACT"])),
      track("pauline", "The Pauline Epistles", "Romans through Hebrews", chapterEntries(["ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB"])),
      track("epistles-revelation", "Epistles and Revelation", "James through Revelation", chapterEntries(["JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV"])),
    ],
  };
}
