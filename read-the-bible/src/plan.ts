export type Chapter = {
  bookCode: string;
  bookName: string;
  chapter: number;
};

type Book = [code: string, name: string, chapters: number];

export type ReadingList = {
  id: number;
  name: string;
  chapters: Chapter[];
};

const expand = (books: Book[]): Chapter[] =>
  books.flatMap(([bookCode, bookName, count]) =>
    Array.from({ length: count }, (_, index) => ({
      bookCode,
      bookName,
      chapter: index + 1,
    })),
  );

export const LISTS: ReadingList[] = [
  {
    id: 1,
    name: "Gospels",
    chapters: expand([
      ["MAT", "Matthew", 28], ["MRK", "Mark", 16],
      ["LUK", "Luke", 24], ["JHN", "John", 21],
    ]),
  },
  {
    id: 2,
    name: "The Law",
    chapters: expand([
      ["GEN", "Genesis", 50], ["EXO", "Exodus", 40],
      ["LEV", "Leviticus", 27], ["NUM", "Numbers", 36],
      ["DEU", "Deuteronomy", 34],
    ]),
  },
  {
    id: 3,
    name: "Paul & Hebrews",
    chapters: expand([
      ["ROM", "Romans", 16], ["1CO", "1 Corinthians", 16],
      ["2CO", "2 Corinthians", 13], ["GAL", "Galatians", 6],
      ["EPH", "Ephesians", 6], ["PHP", "Philippians", 4],
      ["COL", "Colossians", 4], ["HEB", "Hebrews", 13],
    ]),
  },
  {
    id: 4,
    name: "Letters",
    chapters: expand([
      ["1TH", "1 Thessalonians", 5], ["2TH", "2 Thessalonians", 3],
      ["1TI", "1 Timothy", 6], ["2TI", "2 Timothy", 4],
      ["TIT", "Titus", 3], ["PHM", "Philemon", 1],
      ["JAS", "James", 5], ["1PE", "1 Peter", 5],
      ["2PE", "2 Peter", 3], ["1JN", "1 John", 5],
      ["2JN", "2 John", 1], ["3JN", "3 John", 1],
      ["JUD", "Jude", 1], ["REV", "Revelation", 22],
    ]),
  },
  {
    id: 5,
    name: "Wisdom",
    chapters: expand([
      ["JOB", "Job", 42], ["ECC", "Ecclesiastes", 12],
      ["SNG", "Song of Solomon", 8],
    ]),
  },
  { id: 6, name: "Psalms", chapters: expand([["PSA", "Psalm", 150]]) },
  { id: 7, name: "Proverbs", chapters: expand([["PRO", "Proverbs", 31]]) },
  {
    id: 8,
    name: "History",
    chapters: expand([
      ["JOS", "Joshua", 24], ["JDG", "Judges", 21], ["RUT", "Ruth", 4],
      ["1SA", "1 Samuel", 31], ["2SA", "2 Samuel", 24],
      ["1KI", "1 Kings", 22], ["2KI", "2 Kings", 25],
      ["1CH", "1 Chronicles", 29], ["2CH", "2 Chronicles", 36],
      ["EZR", "Ezra", 10], ["NEH", "Nehemiah", 13], ["EST", "Esther", 10],
    ]),
  },
  {
    id: 9,
    name: "Prophets",
    chapters: expand([
      ["ISA", "Isaiah", 66], ["JER", "Jeremiah", 52],
      ["LAM", "Lamentations", 5], ["EZK", "Ezekiel", 48],
      ["DAN", "Daniel", 12], ["HOS", "Hosea", 14], ["JOL", "Joel", 3],
      ["AMO", "Amos", 9], ["OBA", "Obadiah", 1], ["JON", "Jonah", 4],
      ["MIC", "Micah", 7], ["NAM", "Nahum", 3], ["HAB", "Habakkuk", 3],
      ["ZEP", "Zephaniah", 3], ["HAG", "Haggai", 2],
      ["ZEC", "Zechariah", 14], ["MAL", "Malachi", 4],
    ]),
  },
  { id: 10, name: "Acts", chapters: expand([["ACT", "Acts", 28]]) },
];

