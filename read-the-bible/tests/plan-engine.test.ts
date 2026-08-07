import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  BIBLE_BOOKS,
  BIBLE_IN_A_YEAR_PLAN,
  GOSPELS_PLAN,
  HORNER_PLAN,
  PLAN_CATALOG,
  PSALMS_PLAN,
  PUBLISHED_PLAN_SCHEDULES,
  PlanCatalogValidationError,
  planById,
  planScheduleFingerprint,
  validatePlanCatalog,
  wholeChapter,
  type FinitePlan,
  type ReadingPlan,
} from "../src/plan";
import {
  PlanSelectionError,
  calendarDaysBetween,
  selectPlanDay,
  selectTrackEntry,
} from "../src/plan-engine";

type LegacyBook = [code: string, name: string, chapters: number];

// This fixture is intentionally independent of the production catalog. It is
// the Horner LISTS definition shipped before the catalog/engine cutover.
const LEGACY_LISTS: readonly {
  id: number;
  name: string;
  books: readonly LegacyBook[];
}[] = [
  { id: 1, name: "Gospels", books: [["MAT", "Matthew", 28], ["MRK", "Mark", 16], ["LUK", "Luke", 24], ["JHN", "John", 21]] },
  { id: 2, name: "The Law", books: [["GEN", "Genesis", 50], ["EXO", "Exodus", 40], ["LEV", "Leviticus", 27], ["NUM", "Numbers", 36], ["DEU", "Deuteronomy", 34]] },
  { id: 3, name: "Paul & Hebrews", books: [["ROM", "Romans", 16], ["1CO", "1 Corinthians", 16], ["2CO", "2 Corinthians", 13], ["GAL", "Galatians", 6], ["EPH", "Ephesians", 6], ["PHP", "Philippians", 4], ["COL", "Colossians", 4], ["HEB", "Hebrews", 13]] },
  { id: 4, name: "Letters", books: [["1TH", "1 Thessalonians", 5], ["2TH", "2 Thessalonians", 3], ["1TI", "1 Timothy", 6], ["2TI", "2 Timothy", 4], ["TIT", "Titus", 3], ["PHM", "Philemon", 1], ["JAS", "James", 5], ["1PE", "1 Peter", 5], ["2PE", "2 Peter", 3], ["1JN", "1 John", 5], ["2JN", "2 John", 1], ["3JN", "3 John", 1], ["JUD", "Jude", 1], ["REV", "Revelation", 22]] },
  { id: 5, name: "Wisdom", books: [["JOB", "Job", 42], ["ECC", "Ecclesiastes", 12], ["SNG", "Song of Solomon", 8]] },
  { id: 6, name: "Psalms", books: [["PSA", "Psalm", 150]] },
  { id: 7, name: "Proverbs", books: [["PRO", "Proverbs", 31]] },
  { id: 8, name: "History", books: [["JOS", "Joshua", 24], ["JDG", "Judges", 21], ["RUT", "Ruth", 4], ["1SA", "1 Samuel", 31], ["2SA", "2 Samuel", 24], ["1KI", "1 Kings", 22], ["2KI", "2 Kings", 25], ["1CH", "1 Chronicles", 29], ["2CH", "2 Chronicles", 36], ["EZR", "Ezra", 10], ["NEH", "Nehemiah", 13], ["EST", "Esther", 10]] },
  { id: 9, name: "Prophets", books: [["ISA", "Isaiah", 66], ["JER", "Jeremiah", 52], ["LAM", "Lamentations", 5], ["EZK", "Ezekiel", 48], ["DAN", "Daniel", 12], ["HOS", "Hosea", 14], ["JOL", "Joel", 3], ["AMO", "Amos", 9], ["OBA", "Obadiah", 1], ["JON", "Jonah", 4], ["MIC", "Micah", 7], ["NAM", "Nahum", 3], ["HAB", "Habakkuk", 3], ["ZEP", "Zephaniah", 3], ["HAG", "Haggai", 2], ["ZEC", "Zechariah", 14], ["MAL", "Malachi", 4]] },
  { id: 10, name: "Acts", books: [["ACT", "Acts", 28]] },
];

const legacyLists = LEGACY_LISTS.map(({ id, name, books }) => ({
  id,
  name,
  chapters: books.flatMap(([bookCode, bookName, count]) =>
    Array.from({ length: count }, (_, index) => ({ bookCode, bookName, chapter: index + 1 }))),
}));

const legacyFingerprint = (): string => createHash("sha256").update(JSON.stringify(
  legacyLists.map(({ id, name, chapters }) => [
    id,
    name,
    chapters.map(({ bookCode, chapter }) => `${bookCode}.${chapter}`),
  ]),
)).digest("hex");

const finiteFixture = (): FinitePlan => ({
  id: "finite-fixture",
  name: "Finite fixture",
  shortName: "Fixture",
  kind: "finite",
  totalDays: 2,
  dailyLoad: "1–2 chapters",
  duration: "2 days",
  shape: "Start to finish, once",
  blurb: "A fixture with a clear ending.",
  method: ["Read the entries in order."],
  attribution: "Tests",
  tracks: [{
    id: "story",
    name: "Story",
    summary: "Genesis",
    kind: "finite",
    entries: [
      { label: "Genesis 1–2", chapters: [wholeChapter("GEN", 1), wholeChapter("GEN", 2)] },
      { label: "Genesis 3", chapters: [wholeChapter("GEN", 3)] },
    ],
  }],
});

const clone = <T>(value: T): T => structuredClone(value);

const expectCatalogError = (plans: readonly ReadingPlan[], ...parts: string[]): void => {
  try {
    validatePlanCatalog(plans);
    throw new Error("Expected catalog validation to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(PlanCatalogValidationError);
    for (const part of parts) expect((error as Error).message).toContain(part);
  }
};

describe("published Horner catalog", () => {
  it("contains the complete Horner plan with stable track identities", () => {
    expect(PLAN_CATALOG).toContain(HORNER_PLAN);
    expect(planById("horner")).toBe(HORNER_PLAN);
    expect(HORNER_PLAN.tracks.map(({ id }) => id)).toEqual([
      "gospels", "law", "paul-hebrews", "letters", "wisdom",
      "psalms", "proverbs", "history", "prophets", "acts",
    ]);
    expect(HORNER_PLAN.tracks.map(({ legacyListId }) => legacyListId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(HORNER_PLAN.tracks.map(({ entries }) => entries.length)).toEqual([89, 187, 78, 65, 62, 150, 31, 249, 250, 28]);
  });

  it("matches the approved Ledger metadata exactly", () => {
    expect(HORNER_PLAN).toMatchObject({
      id: "horner",
      name: "Grant Horner’s Ten Lists",
      shortName: "Ten Lists",
      kind: "repeat",
      dailyLoad: "10 chapters",
      duration: "Never ends",
      shape: "10 lists, cycling",
      blurb: "Ten chapters a day, one from each of ten lists. Every list is a different length, so the ten never land together the same way twice.",
      method: [
        "Ten lists run side by side — the Gospels, the Law, Paul’s letters, the Psalms, the Prophets, and five more. Each day you read one chapter from each.",
        "When a list runs out you begin it again. Because no two lists are the same length, the combination you read today will not come back around for years.",
      ],
      attribution: "Professor Grant Horner",
      source: "https://sohmer.net/media/professor_grant_horners_bible_reading_system.pdf",
    });
    expect(HORNER_PLAN.tracks.map(({ name, summary }) => [name, summary])).toEqual([
      ["Gospels", "Matthew, Mark, Luke, John"],
      ["The Law", "Genesis through Deuteronomy"],
      ["Paul & Hebrews", "Romans through Hebrews"],
      ["Letters", "1 Thessalonians through Revelation"],
      ["Wisdom", "Job, Ecclesiastes, Song of Solomon"],
      ["Psalms", "Psalms"],
      ["Proverbs", "Proverbs"],
      ["History", "Joshua through Esther"],
      ["Prophets", "Isaiah through Malachi"],
      ["Acts", "Acts"],
    ]);
  });

  it("pins the complete pre-catalog schedule independently", () => {
    expect(legacyFingerprint()).toBe("bb466f80088ed4000db345b0286051e2a3cd7494bf9bd442268817c0fcb4d475");
    expect(HORNER_PLAN.tracks.map((track) => ({
      id: track.legacyListId,
      name: track.name,
      chapters: track.entries.flatMap((entry) => entry.chapters),
    }))).toEqual(legacyLists);
    expect(planScheduleFingerprint(HORNER_PLAN)).toBe(PUBLISHED_PLAN_SCHEDULES.horner);
  });

  it("is deeply immutable at runtime", () => {
    expect(Object.isFrozen(PLAN_CATALOG)).toBe(true);
    expect(Object.isFrozen(HORNER_PLAN)).toBe(true);
    expect(Object.isFrozen(HORNER_PLAN.method)).toBe(true);
    expect(Object.isFrozen(HORNER_PLAN.tracks[0])).toBe(true);
    expect(Object.isFrozen(HORNER_PLAN.tracks[0].entries[0])).toBe(true);
    expect(Object.isFrozen(HORNER_PLAN.tracks[0].entries[0].chapters[0])).toBe(true);
    expect(Object.isFrozen(BIBLE_BOOKS)).toBe(true);
    expect(Object.isFrozen(PUBLISHED_PLAN_SCHEDULES)).toBe(true);
  });

  it("uses an independent, complete canonical chapter-limit registry", () => {
    expect(BIBLE_BOOKS).toHaveLength(66);
    expect(new Set(BIBLE_BOOKS.map(({ code }) => code)).size).toBe(66);
    expect(BIBLE_BOOKS.reduce((sum, { chapters }) => sum + chapters, 0)).toBe(1189);
    expect(BIBLE_BOOKS.find(({ code }) => code === "GEN")?.chapters).toBe(50);
    expect(BIBLE_BOOKS.find(({ code }) => code === "REV")?.chapters).toBe(22);
  });
});

describe("published Bible in a Year catalog", () => {
  it("locks the exact metadata and mechanical canonical schedule", () => {
    expect(PLAN_CATALOG).toEqual([HORNER_PLAN, BIBLE_IN_A_YEAR_PLAN]);
    expect(BIBLE_IN_A_YEAR_PLAN).toMatchObject({
      id: "bible-in-a-year",
      name: "Bible in a Year",
      shortName: "Bible in a Year",
      kind: "finite",
      totalDays: 365,
      dailyLoad: "Three or four whole chapters each day, in canonical order.",
      blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.",
      method: ["Three or four whole chapters each day, in canonical order."],
    });
    expect(BIBLE_IN_A_YEAR_PLAN).not.toHaveProperty("source");
    expect(BIBLE_IN_A_YEAR_PLAN).not.toHaveProperty("attribution");
    const entries = BIBLE_IN_A_YEAR_PLAN.tracks[0].entries;
    const chapters = entries.flatMap((entry) => entry.chapters);
    expect(entries).toHaveLength(365);
    expect(chapters).toHaveLength(1_189);
    expect(entries.filter(({ chapters }) => chapters.length === 3)).toHaveLength(271);
    expect(entries.filter(({ chapters }) => chapters.length === 4)).toHaveLength(94);
    expect(entries[0]).toEqual({
      chapters: [wholeChapter("GEN", 1), wholeChapter("GEN", 2), wholeChapter("GEN", 3)],
      label: "Genesis 1, Genesis 2, Genesis 3",
    });
    expect(entries[364]).toEqual({
      chapters: [wholeChapter("REV", 19), wholeChapter("REV", 20), wholeChapter("REV", 21), wholeChapter("REV", 22)],
      label: "Revelation 19, Revelation 20, Revelation 21, Revelation 22",
    });
    const canonical = BIBLE_BOOKS.flatMap((book) => Array.from(
      { length: book.chapters }, (_, index) => wholeChapter(book.code, index + 1),
    ));
    expect(chapters).toEqual(canonical);
    expect(planScheduleFingerprint(BIBLE_IN_A_YEAR_PLAN)).toBe("8dee9f56");
    expect(Object.isFrozen(BIBLE_IN_A_YEAR_PLAN.tracks[0].entries[0].chapters)).toBe(true);
  });
});

describe("published Gospels catalog", () => {
  const gospelBooks = [
    { bookCode: "MAT", bookName: "Matthew", chapters: 28 },
    { bookCode: "MRK", bookName: "Mark", chapters: 16 },
    { bookCode: "LUK", bookName: "Luke", chapters: 24 },
    { bookCode: "JHN", bookName: "John", chapters: 21 },
  ] as const;
  const expectedChapters = gospelBooks.flatMap(({ bookCode, bookName, chapters }) =>
    Array.from({ length: chapters }, (_, index) => ({ bookCode, bookName, chapter: index + 1 })));

  it("matches the approved Ledger metadata exactly", () => {
    expect(PLAN_CATALOG).not.toContain(GOSPELS_PLAN);
    expect(planById("gospels")).toBe(GOSPELS_PLAN);
    expect(GOSPELS_PLAN).toMatchObject({
      id: "gospels",
      name: "The Gospels in 89 Days",
      shortName: "The Gospels",
      kind: "finite",
      totalDays: 89,
      dailyLoad: "1 chapter",
      duration: "89 days",
      shape: "Start to finish, once",
      blurb: "Matthew through John, one chapter a day. A first plan, or a shorter season between longer ones.",
      method: [
        "Four accounts of the same three years, read straight through at one chapter a day.",
        "It is a small daily commitment for readers continuing this retired preview plan.",
      ],
      attribution: "Curated for Read the Bible",
    });
    expect(GOSPELS_PLAN.tracks.map(({ id, name, summary, kind }) => ({ id, name, summary, kind }))).toEqual([{
      id: "gospels",
      name: "Gospels",
      summary: "Matthew, Mark, Luke, John",
      kind: "finite",
    }]);
  });

  it("contains every Gospel chapter exactly once in canonical order", () => {
    expect(GOSPELS_PLAN.tracks).toHaveLength(1);
    expect(GOSPELS_PLAN.tracks[0].legacyListId).toBeUndefined();
    const entries = GOSPELS_PLAN.tracks[0].entries;
    expect(entries).toHaveLength(89);
    expect(entries.every(({ chapters }) => chapters.length === 1)).toBe(true);
    expect(entries.flatMap(({ chapters }) => chapters)).toEqual(expectedChapters);
    expect(entries.map(({ label }) => label)).toEqual(expectedChapters.map(
      ({ bookName, chapter }) => `${bookName} ${chapter}`,
    ));
    expect(new Set(entries.flatMap(({ chapters }) => chapters.map(
      ({ bookCode, chapter }) => `${bookCode}.${chapter}`,
    ))).size).toBe(89);
  });

  it("pins its published schedule and finite boundaries", () => {
    expect(planScheduleFingerprint(GOSPELS_PLAN)).toBe("8bef401f");
    expect([
      0, 27, 28, 43, 44, 67, 68, 88,
    ].map((index) => GOSPELS_PLAN.tracks[0].entries[index].chapters)).toEqual([
      [wholeChapter("MAT", 1)],
      [wholeChapter("MAT", 28)],
      [wholeChapter("MRK", 1)],
      [wholeChapter("MRK", 16)],
      [wholeChapter("LUK", 1)],
      [wholeChapter("LUK", 24)],
      [wholeChapter("JHN", 1)],
      [wholeChapter("JHN", 21)],
    ]);

    const progress = [{ trackId: "gospels", position: 0, anchorDate: "2026-01-01" }];
    expect(selectPlanDay(GOSPELS_PLAN, progress, "2026-01-01")).toMatchObject({
      status: "active",
      isFinalDay: false,
      entries: [{ position: 0, entry: { label: "Matthew 1" } }],
    });
    expect(selectPlanDay(GOSPELS_PLAN, progress, "2026-03-30")).toMatchObject({
      status: "active",
      isFinalDay: true,
      entries: [{ position: 88, entry: { label: "John 21" } }],
    });
    expect(selectPlanDay(GOSPELS_PLAN, progress, "2026-03-31")).toEqual({
      planId: "gospels",
      status: "complete",
      entries: [],
      completedTrackIds: ["gospels"],
      isFinalDay: false,
    });
  });

  it("is deeply immutable at runtime", () => {
    expect(Object.isFrozen(GOSPELS_PLAN)).toBe(true);
    expect(Object.isFrozen(GOSPELS_PLAN.method)).toBe(true);
    expect(Object.isFrozen(GOSPELS_PLAN.tracks[0])).toBe(true);
    expect(Object.isFrozen(GOSPELS_PLAN.tracks[0].entries)).toBe(true);
    expect(Object.isFrozen(GOSPELS_PLAN.tracks[0].entries[0])).toBe(true);
    expect(Object.isFrozen(GOSPELS_PLAN.tracks[0].entries[0].chapters[0])).toBe(true);
  });
});

describe("published Psalms and Proverbs catalog", () => {
  const expectedTracks = [
    { id: "psalms", name: "Psalms", summary: "Psalms", bookCode: "PSA", bookName: "Psalm", chapters: 150 },
    { id: "proverbs", name: "Proverbs", summary: "Proverbs", bookCode: "PRO", bookName: "Proverbs", chapters: 31 },
  ] as const;

  it("matches the approved Ledger metadata exactly", () => {
    expect(PLAN_CATALOG).not.toContain(PSALMS_PLAN);
    expect(planById("psalms")).toBe(PSALMS_PLAN);
    expect(PSALMS_PLAN).toMatchObject({
      id: "psalms",
      name: "Psalms & Proverbs, Daily",
      shortName: "Psalms & Proverbs",
      kind: "repeat",
      dailyLoad: "2 chapters",
      duration: "Never ends",
      shape: "2 lists, cycling",
      blurb: "A psalm and a chapter of Proverbs, every day. Psalms runs 150 days and Proverbs 31, so the pairing changes all year.",
      method: [
        "Two lists, cycling at their own lengths — the same idea as the ten lists, at a tenth of the daily reading.",
        "Proverbs comes back around every month; the Psalms take five. A pairing repeats once every 4,650 days.",
      ],
      attribution: "Curated for Read the Bible",
    });
  });

  it("contains two independent, complete, labeled chapter cycles", () => {
    expect(PSALMS_PLAN.tracks.map(({ id, name, summary, kind, legacyListId }) => ({
      id, name, summary, kind, legacyListId,
    }))).toEqual(expectedTracks.map(({ id, name, summary }) => ({
      id,
      name,
      summary,
      kind: "repeat",
      legacyListId: undefined,
    })));

    PSALMS_PLAN.tracks.forEach((track, trackIndex) => {
      const expected = expectedTracks[trackIndex];
      const expectedChapters = Array.from({ length: expected.chapters }, (_, index) => ({
        bookCode: expected.bookCode,
        bookName: expected.bookName,
        chapter: index + 1,
      }));
      expect(track.entries).toHaveLength(expected.chapters);
      expect(track.entries.every(({ chapters }) => chapters.length === 1)).toBe(true);
      expect(track.entries.flatMap(({ chapters }) => chapters)).toEqual(expectedChapters);
      expect(track.entries.map(({ label }) => label)).toEqual(expectedChapters.map(
        ({ bookName, chapter }) => `${bookName} ${chapter}`,
      ));
      expect(new Set(track.entries.flatMap(({ chapters }) => chapters.map(
        ({ bookCode, chapter }) => `${bookCode}.${chapter}`,
      ))).size).toBe(expected.chapters);
    });
  });

  it("pins its published schedule fingerprint and daily labels", () => {
    expect(planScheduleFingerprint(PSALMS_PLAN)).toBe("b7841dcb");
    expect(PSALMS_PLAN.tracks[0].entries[0]).toMatchObject({
      label: "Psalm 1",
      chapters: [wholeChapter("PSA", 1)],
    });
    expect(PSALMS_PLAN.tracks[1].entries[0]).toMatchObject({
      label: "Proverbs 1",
      chapters: [wholeChapter("PRO", 1)],
    });
  });

  it("wraps Proverbs after day 31 and Psalms after day 150", () => {
    const progress = PSALMS_PLAN.tracks.map(({ id }) => ({
      trackId: id,
      position: 0,
      anchorDate: "2026-01-01",
    }));
    const selectedLabels = (date: string): string[] => {
      const selected = selectPlanDay(PSALMS_PLAN, progress, date);
      if (selected.status !== "active") throw new Error(`Repeating plan unexpectedly completed on ${date}`);
      return selected.entries.map(({ entry }) => entry.label ?? "");
    };

    expect(selectedLabels("2026-01-01")).toEqual(["Psalm 1", "Proverbs 1"]);
    expect(selectedLabels("2026-01-31")).toEqual(["Psalm 31", "Proverbs 31"]);
    expect(selectedLabels("2026-02-01")).toEqual(["Psalm 32", "Proverbs 1"]);
    expect(selectedLabels("2026-05-30")).toEqual(["Psalm 150", "Proverbs 26"]);
    expect(selectedLabels("2026-05-31")).toEqual(["Psalm 1", "Proverbs 27"]);
  });

  it("repeats a pairing only after the 4,650-day combined cycle", () => {
    const pairAt = (elapsedDays: number): string => PSALMS_PLAN.tracks.map((track) => {
      const selected = selectTrackEntry(track, 0, elapsedDays);
      if (selected.status !== "active") throw new Error(`Repeating track ${track.id} unexpectedly completed`);
      return `${track.id}:${selected.position}`;
    }).join("|");

    const cycle = Array.from({ length: 4_650 }, (_, elapsedDays) => pairAt(elapsedDays));
    expect(new Set(cycle).size).toBe(4_650);
    expect(pairAt(4_649)).toBe("psalms:149|proverbs:30");
    expect(pairAt(4_650)).toBe("psalms:0|proverbs:0");
    expect(pairAt(4_650)).toBe(pairAt(0));
  });

  it("is deeply immutable at runtime", () => {
    expect(Object.isFrozen(PSALMS_PLAN)).toBe(true);
    expect(Object.isFrozen(PSALMS_PLAN.method)).toBe(true);
    expect(Object.isFrozen(PSALMS_PLAN.tracks)).toBe(true);
    for (const track of PSALMS_PLAN.tracks) {
      expect(Object.isFrozen(track)).toBe(true);
      expect(Object.isFrozen(track.entries)).toBe(true);
      expect(Object.isFrozen(track.entries[0])).toBe(true);
      expect(Object.isFrozen(track.entries[0].chapters)).toBe(true);
      expect(Object.isFrozen(track.entries[0].chapters[0])).toBe(true);
    }
  });
});

describe("pure selection", () => {
  it("is equivalent to every legacy track position for more than two complete cycles", () => {
    let comparisons = 0;
    HORNER_PLAN.tracks.forEach((track, trackIndex) => {
      const legacy = legacyLists[trackIndex];
      for (let startingPosition = 0; startingPosition < legacy.chapters.length; startingPosition += 1) {
        for (let elapsed = 0; elapsed <= legacy.chapters.length * 2; elapsed += 1) {
          const selected = selectTrackEntry(track, startingPosition, elapsed);
          const expectedPosition = (startingPosition + elapsed) % legacy.chapters.length;
          const expected = legacy.chapters[expectedPosition];
          const actual = selected.status === "active" ? selected.entry.chapters[0] : undefined;
          if (
            selected.status !== "active"
            || selected.position !== expectedPosition
            || actual?.bookCode !== expected.bookCode
            || actual.bookName !== expected.bookName
            || actual.chapter !== expected.chapter
          ) {
            throw new Error(`Horner selection drift in list ${trackIndex + 1}, position ${startingPosition}, elapsed ${elapsed}`);
          }
          comparisons += 1;
        }
      }
    });
    expect(comparisons).toBe(412_767);
  });

  it("preserves the Worker ordering and zero-based positions for heterogeneous starts", () => {
    const starts = [88, 186, 77, 64, 61, 149, 30, 248, 249, 27];
    const selected = selectPlanDay(HORNER_PLAN, HORNER_PLAN.tracks.map((track, index) => ({
      trackId: track.id,
      position: starts[index],
      anchorDate: "2028-02-28",
    })), "2028-02-29");
    expect(selected.status).toBe("active");
    expect(selected.entries.map(({ trackIndex, position, entry }) => ({
      listId: HORNER_PLAN.tracks[trackIndex].legacyListId,
      position,
      reference: `${entry.chapters[0].bookName} ${entry.chapters[0].chapter}`,
    }))).toEqual([
      { listId: 1, position: 0, reference: "Matthew 1" },
      { listId: 2, position: 0, reference: "Genesis 1" },
      { listId: 3, position: 0, reference: "Romans 1" },
      { listId: 4, position: 0, reference: "1 Thessalonians 1" },
      { listId: 5, position: 0, reference: "Job 1" },
      { listId: 6, position: 0, reference: "Psalm 1" },
      { listId: 7, position: 0, reference: "Proverbs 1" },
      { listId: 8, position: 0, reference: "Joshua 1" },
      { listId: 9, position: 0, reference: "Isaiah 1" },
      { listId: 10, position: 0, reference: "Acts 1" },
    ]);
  });

  it("selects multi-chapter finite entries and stops instead of wrapping", () => {
    const plan = finiteFixture();
    const progress = [{ trackId: "story", position: 0, anchorDate: "2026-08-07" }];
    const first = selectPlanDay(plan, progress, "2026-08-07");
    expect(first.status).toBe("active");
    expect(first.isFinalDay).toBe(false);
    expect(first.entries[0].entry.label).toBe("Genesis 1–2");
    expect(first.entries[0].entry.chapters.map(({ bookCode, chapter }) => `${bookCode}.${chapter}`)).toEqual(["GEN.1", "GEN.2"]);

    const last = selectPlanDay(plan, progress, "2026-08-08");
    expect(last.status).toBe("active");
    expect(last.isFinalDay).toBe(true);
    expect(last.entries[0].position).toBe(1);
    expect(last.entries[0].entry.chapters[0]).toEqual(wholeChapter("GEN", 3));

    expect(selectPlanDay(plan, progress, "2026-08-09")).toEqual({
      planId: "finite-fixture",
      status: "complete",
      entries: [],
      completedTrackIds: ["story"],
      isFinalDay: false,
    });
  });

  it("handles leap days, long spans, and future anchors as calendar boundaries", () => {
    expect(calendarDaysBetween("2028-02-28", "2028-02-29")).toBe(1);
    expect(calendarDaysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(calendarDaysBetween("2026-01-01", "2027-01-01")).toBe(365);
    expect(calendarDaysBetween("2026-08-08", "2026-08-07")).toBe(0);
    expect(() => calendarDaysBetween("2026-02-29", "2026-03-01")).toThrow(PlanSelectionError);
  });

  it("rejects malformed progress without guessing", () => {
    const base = HORNER_PLAN.tracks.map((track) => ({ trackId: track.id, position: 0, anchorDate: "2026-08-07" }));
    expect(() => selectPlanDay(HORNER_PLAN, base.slice(1), "2026-08-07")).toThrow(/Missing progress for track "gospels"/);
    expect(() => selectPlanDay(HORNER_PLAN, [...base, base[0]], "2026-08-07")).toThrow(/Duplicate progress/);
    expect(() => selectPlanDay(HORNER_PLAN, [{ ...base[0], trackId: "unknown" }, ...base.slice(1)], "2026-08-07")).toThrow(/Unknown track/);
    expect(() => selectTrackEntry(HORNER_PLAN.tracks[0], -1, 0)).toThrow(/Invalid starting position/);
  });
});

describe("catalog validation", () => {
  it("accepts the production catalog and a valid finite fixture", () => {
    expect(() => validatePlanCatalog(PLAN_CATALOG, PUBLISHED_PLAN_SCHEDULES)).not.toThrow();
    expect(() => validatePlanCatalog([finiteFixture()])).not.toThrow();
  });

  it("reports duplicate plan, track, and legacy IDs at their owners", () => {
    expectCatalogError([finiteFixture(), finiteFixture()], "duplicate plan ID \"finite-fixture\"");
    const plan = clone(finiteFixture());
    plan.tracks = [plan.tracks[0], clone(plan.tracks[0])] as never;
    (plan.tracks[1] as { legacyListId?: number }).legacyListId = 3;
    (plan.tracks[0] as { legacyListId?: number }).legacyListId = 3;
    expectCatalogError([plan], "plan \"finite-fixture\" has duplicate track ID \"story\"", "duplicate legacyListId 3");
  });

  it("reports blank metadata, methods, IDs, names, and summaries", () => {
    const plan = clone(finiteFixture()) as FinitePlan & { name: string; method: string[] };
    plan.name = " ";
    plan.method = [""];
    Object.assign(plan.tracks[0], { id: "", name: " ", summary: "" });
    expectCatalogError(
      [plan],
      "plan \"finite-fixture\" has an empty name",
      "method paragraph 1",
      "track \"\" has an empty id",
      "track \"\" has an empty name",
      "track \"\" has an empty summary",
    );
  });

  it("reports empty plans, tracks, day entries, and chapter groups", () => {
    expectCatalogError([], "catalog has no plans");
    const noTracks = clone(finiteFixture());
    noTracks.tracks = [] as never;
    expectCatalogError([noTracks], "plan \"finite-fixture\" has no tracks");
    const noEntries = clone(finiteFixture());
    noEntries.tracks[0].entries = [] as never;
    expectCatalogError([noEntries], "track \"story\" has no day entries", "has 0 entries; expected 2");
    const noChapters = clone(finiteFixture());
    noChapters.tracks[0].entries[0].chapters = [] as never;
    expectCatalogError([noChapters], "track \"story\", day entry 1 has no chapters");
  });

  it("reports unknown, over-maximum, and mismatched-name references with exact paths", () => {
    const plan = clone(finiteFixture());
    plan.tracks[0].entries[0].chapters = [
      { bookCode: "NOPE", bookName: "Nope", chapter: 1 },
      { bookCode: "GEN", bookName: "Genesis", chapter: 51 },
      { bookCode: "REV", bookName: "Revelations", chapter: 22 },
    ] as never;
    expectCatalogError(
      [plan],
      "track \"story\", day entry 1 has unknown reference NOPE.1",
      "track \"story\", day entry 1 has invalid reference GEN.51",
      "track \"story\", day entry 1 has invalid reference REV.22",
    );
  });

  it("reports finite duration and kind inconsistencies", () => {
    const plan = clone(finiteFixture()) as FinitePlan & { totalDays: number };
    plan.totalDays = 3;
    plan.tracks[0].kind = "repeat" as never;
    expectCatalogError([plan], "track \"story\" is repeat but its plan is finite", "has 2 entries; expected 3");
  });

  it("rejects an in-place mutation to a published schedule", () => {
    const plan = clone(HORNER_PLAN);
    plan.tracks[0].entries.reverse();
    expect(() => validatePlanCatalog([plan], PUBLISHED_PLAN_SCHEDULES)).toThrow(/changed its published schedule.*use a new plan ID/);
  });

  it("requires every production plan to have a source-controlled schedule lock", () => {
    expect(() => validatePlanCatalog([HORNER_PLAN, finiteFixture()], PUBLISHED_PLAN_SCHEDULES)).toThrow(
      /plan "finite-fixture" has no published schedule fingerprint/,
    );
  });
});
