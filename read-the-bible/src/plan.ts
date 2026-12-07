import { makeOrthodoxPlan, ORTHODOX_DISPLAY_BOOKS, SUPPLEMENT_BOOKS } from "./orthodox-plan";
import { type PassageReference } from "./passages";
import {
  CHRONOLOGICAL_SCHEDULE,
  LIFE_JOURNAL_SCHEDULE,
  NINETY_DAY_SCHEDULE,
} from "./plan-schedules";

export type PlanKind = "repeat" | "finite";

export type WholeChapterReference = PassageReference;

export type PlanDayEntry = {
  readonly chapters: readonly WholeChapterReference[];
  readonly label?: string;
};

export type PlanTrack = {
  /** Stable within a published plan. Persistence uses this value, not array order. */
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly kind: PlanKind;
  readonly entries: readonly PlanDayEntry[];
  /** Migration bridge for the original numeric Horner progress rows. */
  readonly legacyListId?: number;
};

export type PlanControls = {
  /** Whether the reader may move the whole plan clock backward or forward. */
  readonly shiftDays: boolean;
  /** Whether the reader may choose an independent starting entry for each track. */
  readonly startingPositions: boolean;
  /** Whether the reader may reset the plan to its first day. */
  readonly restart: boolean;
  /** Whether the plan can use completion-based checklist pacing. */
  readonly checklist?: boolean;
};

type PlanMetadata = {
  /** Published IDs are immutable. A changed schedule is a new plan. */
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly dailyLoad: string;
  readonly duration: string;
  readonly shape: string;
  readonly blurb: string;
  readonly method: readonly string[];
  readonly attribution?: string;
  readonly source?: string;
  readonly tracks: readonly PlanTrack[];
  /** Server-owned capabilities for mutations and their corresponding controls. */
  readonly controls: PlanControls;
};

export type RepeatingPlan = PlanMetadata & {
  readonly kind: "repeat";
};

export type HornerTrack = PlanTrack & {
  readonly kind: "repeat";
  readonly legacyListId: number;
};

export type HornerPlan = Omit<RepeatingPlan, "tracks"> & {
  readonly tracks: readonly HornerTrack[];
};

export type FinitePlan = PlanMetadata & {
  readonly kind: "finite";
  readonly totalDays: number;
};

export type ReadingPlan = RepeatingPlan | FinitePlan;

export type BibleBook = {
  readonly code: string;
  readonly name: string;
  readonly chapters: number;
};

type HornerTrackDefinition = {
  readonly id: string;
  readonly legacyListId: number;
  readonly name: string;
  readonly summary: string;
  /** Canonical book codes, in the published order for this track. */
  readonly books: readonly string[];
};

// The validator's chapter limits are deliberately independent of every plan
// schedule. A malformed catalog cannot make its own bad reference valid by
// changing the data from which the limits were inferred.
export const BIBLE_BOOKS: readonly BibleBook[] = [
  { code: "GEN", name: "Genesis", chapters: 50 },
  { code: "EXO", name: "Exodus", chapters: 40 },
  { code: "LEV", name: "Leviticus", chapters: 27 },
  { code: "NUM", name: "Numbers", chapters: 36 },
  { code: "DEU", name: "Deuteronomy", chapters: 34 },
  { code: "JOS", name: "Joshua", chapters: 24 },
  { code: "JDG", name: "Judges", chapters: 21 },
  { code: "RUT", name: "Ruth", chapters: 4 },
  { code: "1SA", name: "1 Samuel", chapters: 31 },
  { code: "2SA", name: "2 Samuel", chapters: 24 },
  { code: "1KI", name: "1 Kings", chapters: 22 },
  { code: "2KI", name: "2 Kings", chapters: 25 },
  { code: "1CH", name: "1 Chronicles", chapters: 29 },
  { code: "2CH", name: "2 Chronicles", chapters: 36 },
  { code: "EZR", name: "Ezra", chapters: 10 },
  { code: "NEH", name: "Nehemiah", chapters: 13 },
  { code: "EST", name: "Esther", chapters: 10 },
  { code: "JOB", name: "Job", chapters: 42 },
  { code: "PSA", name: "Psalm", chapters: 150 },
  { code: "PRO", name: "Proverbs", chapters: 31 },
  { code: "ECC", name: "Ecclesiastes", chapters: 12 },
  { code: "SNG", name: "Song of Solomon", chapters: 8 },
  { code: "ISA", name: "Isaiah", chapters: 66 },
  { code: "JER", name: "Jeremiah", chapters: 52 },
  { code: "LAM", name: "Lamentations", chapters: 5 },
  { code: "EZK", name: "Ezekiel", chapters: 48 },
  { code: "DAN", name: "Daniel", chapters: 12 },
  { code: "HOS", name: "Hosea", chapters: 14 },
  { code: "JOL", name: "Joel", chapters: 3 },
  { code: "AMO", name: "Amos", chapters: 9 },
  { code: "OBA", name: "Obadiah", chapters: 1 },
  { code: "JON", name: "Jonah", chapters: 4 },
  { code: "MIC", name: "Micah", chapters: 7 },
  { code: "NAM", name: "Nahum", chapters: 3 },
  { code: "HAB", name: "Habakkuk", chapters: 3 },
  { code: "ZEP", name: "Zephaniah", chapters: 3 },
  { code: "HAG", name: "Haggai", chapters: 2 },
  { code: "ZEC", name: "Zechariah", chapters: 14 },
  { code: "MAL", name: "Malachi", chapters: 4 },
  { code: "MAT", name: "Matthew", chapters: 28 },
  { code: "MRK", name: "Mark", chapters: 16 },
  { code: "LUK", name: "Luke", chapters: 24 },
  { code: "JHN", name: "John", chapters: 21 },
  { code: "ACT", name: "Acts", chapters: 28 },
  { code: "ROM", name: "Romans", chapters: 16 },
  { code: "1CO", name: "1 Corinthians", chapters: 16 },
  { code: "2CO", name: "2 Corinthians", chapters: 13 },
  { code: "GAL", name: "Galatians", chapters: 6 },
  { code: "EPH", name: "Ephesians", chapters: 6 },
  { code: "PHP", name: "Philippians", chapters: 4 },
  { code: "COL", name: "Colossians", chapters: 4 },
  { code: "1TH", name: "1 Thessalonians", chapters: 5 },
  { code: "2TH", name: "2 Thessalonians", chapters: 3 },
  { code: "1TI", name: "1 Timothy", chapters: 6 },
  { code: "2TI", name: "2 Timothy", chapters: 4 },
  { code: "TIT", name: "Titus", chapters: 3 },
  { code: "PHM", name: "Philemon", chapters: 1 },
  { code: "HEB", name: "Hebrews", chapters: 13 },
  { code: "JAS", name: "James", chapters: 5 },
  { code: "1PE", name: "1 Peter", chapters: 5 },
  { code: "2PE", name: "2 Peter", chapters: 3 },
  { code: "1JN", name: "1 John", chapters: 5 },
  { code: "2JN", name: "2 John", chapters: 1 },
  { code: "3JN", name: "3 John", chapters: 1 },
  { code: "JUD", name: "Jude", chapters: 1 },
  { code: "REV", name: "Revelation", chapters: 22 },
];

const HORNER_TRACK_DEFINITIONS: readonly HornerTrackDefinition[] = [
  {
    id: "gospels",
    legacyListId: 1,
    name: "Gospels",
    summary: "Matthew, Mark, Luke, John",
    books: ["MAT", "MRK", "LUK", "JHN"],
  },
  {
    id: "law",
    legacyListId: 2,
    name: "The Law",
    summary: "Genesis through Deuteronomy",
    books: ["GEN", "EXO", "LEV", "NUM", "DEU"],
  },
  {
    id: "paul-hebrews",
    legacyListId: 3,
    name: "Paul & Hebrews",
    summary: "Romans through Hebrews",
    books: ["ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "HEB"],
  },
  {
    id: "letters",
    legacyListId: 4,
    name: "Letters",
    summary: "1 Thessalonians through Revelation",
    books: ["1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV"],
  },
  {
    id: "wisdom",
    legacyListId: 5,
    name: "Wisdom",
    summary: "Job, Ecclesiastes, Song of Solomon",
    books: ["JOB", "ECC", "SNG"],
  },
  {
    id: "psalms",
    legacyListId: 6,
    name: "Psalms",
    summary: "Psalms",
    books: ["PSA"],
  },
  {
    id: "proverbs",
    legacyListId: 7,
    name: "Proverbs",
    summary: "Proverbs",
    books: ["PRO"],
  },
  {
    id: "history",
    legacyListId: 8,
    name: "History",
    summary: "Joshua through Esther",
    books: ["JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST"],
  },
  {
    id: "prophets",
    legacyListId: 9,
    name: "Prophets",
    summary: "Isaiah through Malachi",
    books: ["ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL"],
  },
  {
    id: "acts",
    legacyListId: 10,
    name: "Acts",
    summary: "Acts",
    books: ["ACT"],
  },
];

const BOOKS_BY_CODE = new Map(BIBLE_BOOKS.map((book) => [book.code, book]));
const BOOKS_BY_NAME = new Map(BIBLE_BOOKS.map((book) => [book.name, book]));

export const wholeChapter = (bookCode: string, chapter: number): WholeChapterReference => {
  const book = BOOKS_BY_CODE.get(bookCode);
  if (!book || !Number.isInteger(chapter) || chapter < 1 || chapter > book.chapters) {
    throw new Error(`Invalid whole-chapter reference: ${bookCode}.${chapter}`);
  }
  return { bookCode, bookName: book.name, chapter };
};

const entriesForBooks = (bookCodes: readonly string[]): PlanDayEntry[] =>
  bookCodes.flatMap((bookCode) => {
    const book = BOOKS_BY_CODE.get(bookCode);
    if (!book) throw new Error(`Unknown book code in Horner schedule: ${bookCode}`);
    return Array.from({ length: book.chapters }, (_, index) => ({
      chapters: [wholeChapter(book.code, index + 1)],
    }));
  });

const canonicalChapters = (): readonly WholeChapterReference[] =>
  BIBLE_BOOKS.flatMap((book) => Array.from(
    { length: book.chapters },
    (_, index) => wholeChapter(book.code, index + 1),
  ));

const canonicalYearEntries = (): readonly PlanDayEntry[] => {
  const chapters = canonicalChapters();
  return Array.from({ length: 365 }, (_, index) => {
    const first = Math.floor(index * chapters.length / 365);
    const last = Math.floor((index + 1) * chapters.length / 365);
    const day = chapters.slice(first, last);
    return {
      chapters: day,
      label: day.map(({ bookName, chapter }) => `${bookName} ${chapter}`).join(", "),
    };
  });
};

const entriesFromSchedule = (schedule: readonly string[]): readonly PlanDayEntry[] =>
  schedule.map((label, dayIndex) => ({
    label,
    chapters: label.split("; ").flatMap((passage) => {
      const match = /^(.*) (\d+)(?:-(\d+))?$/.exec(passage);
      if (!match) throw new Error(`Invalid schedule passage on day ${dayIndex + 1}: ${passage}`);
      const [, bookName, firstText, lastText = firstText] = match;
      const book = BOOKS_BY_NAME.get(bookName);
      if (!book) throw new Error(`Unknown schedule book on day ${dayIndex + 1}: ${bookName}`);
      const first = Number(firstText);
      const last = Number(lastText);
      if (first > last || first < 1 || last > book.chapters) {
        throw new Error(`Invalid schedule range on day ${dayIndex + 1}: ${passage}`);
      }
      return Array.from({ length: last - first + 1 }, (_, index) => wholeChapter(book.code, first + index));
    }),
  }));

export const HORNER_PLAN: HornerPlan = {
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
  controls: {
    shiftDays: true,
    startingPositions: true,
    restart: false,
    checklist: true,
  },
  tracks: HORNER_TRACK_DEFINITIONS.map(({ books, ...track }) => ({
    ...track,
    kind: "repeat" as const,
    entries: entriesForBooks(books),
  })),
};

export const BIBLE_IN_A_YEAR_PLAN: FinitePlan = {
  id: "bible-in-a-year",
  name: "Bible in a Year",
  shortName: "Bible in a Year",
  kind: "finite",
  totalDays: 365,
  dailyLoad: "Three or four whole chapters each day, in canonical order.",
  duration: "365 days",
  shape: "Genesis to Revelation, once",
  blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.",
  method: ["Three or four whole chapters each day, in canonical order."],
  controls: {
    shiftDays: true,
    startingPositions: false,
    restart: true,
  },
  tracks: [{
    id: "canonical",
    name: "Bible",
    summary: "Genesis through Revelation",
    kind: "finite",
    entries: canonicalYearEntries(),
  }],
};

export const CHRONOLOGICAL_PLAN: FinitePlan = {
  id: "chronological",
  name: "Chronological Plan",
  shortName: "Chronological",
  kind: "finite",
  totalDays: 365,
  dailyLoad: "Usually three or four chapters a day.",
  duration: "365 days",
  shape: "A historical arrangement, once",
  blurb: "Follow a chronological arrangement of Scripture and watch the timeline of biblical history unfold.",
  method: [
    "This plan follows Blue Letter Bible’s chronological arrangement, placing Job with the patriarchs, Psalms with David’s life, and the Prophets alongside the kings they addressed.",
    "Biblical chronology involves editorial judgment. This schedule offers one researched arrangement rather than claiming every passage can be dated exactly.",
  ],
  attribution: "Blue Letter Bible",
  source: "https://www.blueletterbible.org/assets-v3/pdf/dbrp/1Yr_ChronologicalPlan.pdf",
  controls: { shiftDays: true, startingPositions: false, restart: true },
  tracks: [{
    id: "chronological",
    name: "Bible",
    summary: "The whole Bible in a chronological arrangement",
    kind: "finite",
    entries: entriesFromSchedule(CHRONOLOGICAL_SCHEDULE),
  }],
};

export const NINETY_DAY_PLAN: FinitePlan = {
  id: "ninety-day",
  name: "90 Day Shred",
  shortName: "90 Day Shred",
  kind: "finite",
  totalDays: 88,
  dailyLoad: "About fourteen chapters a day, with some days up to twenty-six.",
  duration: "88 reading days",
  shape: "Genesis to Revelation, fast",
  blurb: "Read the whole Bible at an immersive pace, cover to cover, with two flexible grace days for catching up.",
  method: [
    "The published schedule contains 88 reading days followed by two grace days. In the app, take those grace days whenever you need them by adjusting your place.",
    "The source divides some days inside a chapter. This chapter-based edition assigns every chapter once, beginning each day at the source schedule’s starting chapter.",
  ],
  attribution: "Christian Standard Bible",
  source: "https://csbible.com/wp-content/uploads/2018/01/CSB90-DayReadingPlan.pdf",
  controls: { shiftDays: true, startingPositions: false, restart: true },
  tracks: [{
    id: "canonical",
    name: "Bible",
    summary: "Genesis through Revelation",
    kind: "finite",
    entries: entriesFromSchedule(NINETY_DAY_SCHEDULE),
  }],
};

export const LIFE_JOURNAL_PLAN: FinitePlan = {
  id: "life-journal",
  name: "Life Journal Reading Plan",
  shortName: "Life Journal",
  kind: "finite",
  totalDays: 365,
  dailyLoad: "Usually three to five chapters a day.",
  duration: "365 days",
  shape: "Old Testament once, New Testament twice",
  blurb: "Read the Old Testament once and the New Testament twice, with daily passages chosen for reflection and journaling.",
  method: [
    "Developed for the Life Journal and SOAP practice: Scripture, Observation, Application, and Prayer.",
    "The source divides Psalm 119 across two dates. Because this reader is chapter-based, Psalm 119 appears in full on both dates.",
  ],
  attribution: "Wayne Cordeiro",
  source: "https://www.bible.com/reading-plans/3-life-journal-reading-plan",
  controls: { shiftDays: true, startingPositions: false, restart: true },
  tracks: [{
    id: "life-journal",
    name: "Life Journal",
    summary: "A daily Old and New Testament journal rhythm",
    kind: "finite",
    entries: entriesFromSchedule(LIFE_JOURNAL_SCHEDULE),
  }],
};

export const ORTHODOX_PLAN = makeOrthodoxPlan(BIBLE_BOOKS);

/** Plans offered to new readers and accepted as switch targets. */
export const PLAN_CATALOG: readonly ReadingPlan[] = [
  HORNER_PLAN,
  BIBLE_IN_A_YEAR_PLAN,
  CHRONOLOGICAL_PLAN,
  NINETY_DAY_PLAN,
  LIFE_JOURNAL_PLAN,
  ORTHODOX_PLAN,
];

const publicRepeatingCount = PLAN_CATALOG.filter(({ kind }) => kind === "repeat").length;
const publicFiniteCount = PLAN_CATALOG.length - publicRepeatingCount;
const countWord = (count: number): string => ["Zero", "One", "Two", "Three", "Four", "Five", "Six"][count] ?? String(count);
export const PLAN_CATALOG_SUMMARY = `${countWord(PLAN_CATALOG.length)} curated plans. ${publicRepeatingCount === 1 ? "One cycles" : `${countWord(publicRepeatingCount)} cycle`} indefinitely; ${publicFiniteCount === 1 ? "one has" : `${countWord(publicFiniteCount).toLowerCase()} have`} a last day.`;

export const planById = (id: string): ReadingPlan | undefined =>
  PLAN_CATALOG.find((plan) => plan.id === id);

export const publishedPlanById = (id: string): ReadingPlan | undefined =>
  PLAN_CATALOG.find((plan) => plan.id === id);

const scheduleSignature = (plan: ReadingPlan): string => [
  plan.id,
  plan.kind,
  ...plan.tracks.map((track) => [
    track.id,
    track.kind,
    ...track.entries.map((entry) => entry.chapters
      .map((p) => `${p.bookCode}.${p.chapter}${p.sources ? `:${JSON.stringify(p.sources)}` : ""}`)
      .join(",")),
  ].join("|")),
].join("||");

// A compact source-control lock for published schedules. It covers plan and
// track identity, track order, day boundaries, chapter order, and references.
// If a published schedule changes, preserve its ID and add a new plan instead.
export const planScheduleFingerprint = (plan: ReadingPlan): string => {
  let hash = 0x811c9dc5;
  for (const character of scheduleSignature(plan)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

export const PUBLISHED_PLAN_SCHEDULES: Readonly<Record<string, string>> = Object.freeze({
  horner: "e562f140",
  "bible-in-a-year": "8dee9f56",
  chronological: "bce0142c",
  "ninety-day": "4fd26026",
  "life-journal": "2cf739bc",
  "orthodox-ten-lists": "b3caa50e",
});

export class PlanCatalogValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid plan catalog:\n- ${issues.join("\n- ")}`);
    this.name = "PlanCatalogValidationError";
    this.issues = issues;
  }
}

const requiredText = (
  issues: string[],
  owner: string,
  field: string,
  value: unknown,
): void => {
  if (typeof value !== "string" || value.trim().length === 0) {
    issues.push(`${owner} has an empty ${field}`);
  }
};

export function validatePlanCatalog(
  plans: readonly ReadingPlan[],
  publishedSchedules: Readonly<Record<string, string>> = {},
): void {
  const issues: string[] = [];
  const planIds = new Set<string>();
  const schedulesAreLocked = Object.keys(publishedSchedules).length > 0;

  if (plans.length === 0) issues.push("catalog has no plans");
  for (const plan of plans) {
    const owner = `plan ${JSON.stringify(plan.id)}`;
    if (planIds.has(plan.id)) issues.push(`duplicate plan ID ${JSON.stringify(plan.id)}`);
    planIds.add(plan.id);
    for (const field of ["id", "name", "shortName", "dailyLoad", "duration", "shape", "blurb"] as const) {
      requiredText(issues, owner, field, plan[field]);
    }
    if (plan.attribution !== undefined) requiredText(issues, owner, "attribution", plan.attribution);
    if (plan.method.length === 0) issues.push(`${owner} has no method copy`);
    plan.method.forEach((paragraph, index) => requiredText(issues, owner, `method paragraph ${index + 1}`, paragraph));
    if (plan.source !== undefined) requiredText(issues, owner, "source", plan.source);
    if (typeof plan.controls !== "object" || plan.controls === null) {
      issues.push(`${owner} has invalid controls`);
    } else {
      for (const control of ["shiftDays", "startingPositions", "restart"] as const) {
        if (typeof plan.controls[control] !== "boolean") {
          issues.push(`${owner} has invalid ${control} control`);
        }
      }
    }
    if (plan.tracks.length === 0) issues.push(`${owner} has no tracks`);
    if (plan.kind === "finite" && (!Number.isInteger(plan.totalDays) || plan.totalDays < 1)) {
      issues.push(`${owner} has invalid totalDays ${plan.totalDays}`);
    }

    const trackIds = new Set<string>();
    const legacyIds = new Set<number>();
    for (const track of plan.tracks) {
      const trackOwner = `${owner}, track ${JSON.stringify(track.id)}`;
      if (trackIds.has(track.id)) issues.push(`${owner} has duplicate track ID ${JSON.stringify(track.id)}`);
      trackIds.add(track.id);
      requiredText(issues, trackOwner, "id", track.id);
      requiredText(issues, trackOwner, "name", track.name);
      requiredText(issues, trackOwner, "summary", track.summary);
      if (track.kind !== plan.kind) {
        issues.push(`${trackOwner} is ${track.kind} but its plan is ${plan.kind}`);
      }
      if (track.legacyListId !== undefined) {
        if (!Number.isInteger(track.legacyListId) || track.legacyListId < 1) {
          issues.push(`${trackOwner} has invalid legacyListId ${track.legacyListId}`);
        } else if (legacyIds.has(track.legacyListId)) {
          issues.push(`${owner} has duplicate legacyListId ${track.legacyListId}`);
        }
        legacyIds.add(track.legacyListId);
      }
      if (track.entries.length === 0) issues.push(`${trackOwner} has no day entries`);
      if (plan.kind === "finite" && track.entries.length !== plan.totalDays) {
        issues.push(`${trackOwner} has ${track.entries.length} entries; expected ${plan.totalDays}`);
      }
      track.entries.forEach((entry, entryIndex) => {
        const entryOwner = `${trackOwner}, day entry ${entryIndex + 1}`;
        if (entry.chapters.length === 0) issues.push(`${entryOwner} has no chapters`);
        entry.chapters.forEach((reference) => {
          if (reference.sources) {
            if (!reference.sources.length) issues.push(`${entryOwner} has no source passages`);
            for (const source of reference.sources) {
              const sourceBook = source.edition === "web-dc"
                ? SUPPLEMENT_BOOKS.find(b => b.code === source.bookCode)
                : BOOKS_BY_CODE.get(source.bookCode);
              if (!sourceBook || !Number.isInteger(source.chapter) || source.chapter < 1 || source.chapter > sourceBook.chapters
                || (source.edition !== undefined && source.edition !== "web-dc")
                || (source.fromVerse !== undefined && (!Number.isInteger(source.fromVerse) || source.fromVerse < 1))
                || (source.toVerse !== undefined && (!Number.isInteger(source.toVerse) || source.toVerse < (source.fromVerse ?? 1)))) {
                issues.push(`${entryOwner} has invalid source passage`);
              }
            }
          }
          const book = BOOKS_BY_CODE.get(reference.bookCode) ?? (reference.sources ? ORTHODOX_DISPLAY_BOOKS.find(b => b.code === reference.bookCode) : undefined);
          const printable = `${reference.bookCode}.${reference.chapter}`;
          if (!book) {
            issues.push(`${entryOwner} has unknown reference ${printable}`);
          } else if (
            !Number.isInteger(reference.chapter)
            || reference.chapter < 1
            || reference.chapter > book.chapters
            || reference.bookName !== book.name
          ) {
            issues.push(`${entryOwner} has invalid reference ${printable}`);
          }
        });
      });
    }

    const hasPublishedFingerprint = Object.hasOwn(publishedSchedules, plan.id);
    const publishedFingerprint = publishedSchedules[plan.id];
    if (schedulesAreLocked && !hasPublishedFingerprint) {
      issues.push(`${owner} has no published schedule fingerprint`);
    } else if (publishedFingerprint !== undefined) {
      const actualFingerprint = planScheduleFingerprint(plan);
      if (publishedFingerprint !== actualFingerprint) {
        issues.push(`${owner} changed its published schedule (${publishedFingerprint} -> ${actualFingerprint}); use a new plan ID`);
      }
    }
  }

  for (const publishedId of Object.keys(publishedSchedules)) {
    if (!planIds.has(publishedId)) issues.push(`published plan ${JSON.stringify(publishedId)} is missing from the catalog`);
  }
  if (issues.length > 0) throw new PlanCatalogValidationError(issues);
}

validatePlanCatalog(PLAN_CATALOG, PUBLISHED_PLAN_SCHEDULES);

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

deepFreeze(BIBLE_BOOKS);
deepFreeze(PLAN_CATALOG);
