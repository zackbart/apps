/** A source chapter, or an inclusive verse range within it. */
export type SourceSlice = {
  readonly bookCode: string;
  readonly chapter: number;
  readonly fromVerse?: number;
  readonly toVerse?: number;
  readonly edition?: "web-dc";
};

export type PassageReference = {
  readonly bookCode: string;
  readonly bookName: string;
  readonly chapter: number;
  readonly reference?: string;
  readonly sources?: readonly SourceSlice[];
};

export const passageSources = (passage: Pick<PassageReference, "bookCode" | "chapter" | "sources">): readonly SourceSlice[] =>
  passage.sources ?? [{ bookCode: passage.bookCode, chapter: passage.chapter }];

export const passageReference = (passage: PassageReference): string =>
  passage.reference ?? `${passage.bookName} ${passage.chapter}`;

export const sourceStorageCode = (source: SourceSlice): string =>
  source.edition ? `${source.edition}/${source.bookCode}` : source.bookCode;

export const sliceVerses = <T extends { verse: number }>(verses: readonly T[], source: SourceSlice): T[] =>
  verses.filter(({ verse }) => verse >= (source.fromVerse ?? 1) && verse <= (source.toVerse ?? Infinity));

export const passageEdition = (sources?: readonly SourceSlice[]): string | undefined =>
  sources?.some(({ edition }) => edition === "web-dc") ? "World English Bible" : undefined;
