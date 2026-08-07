import { BIBLE_IN_A_YEAR_PLAN, HORNER_PLAN } from "./plan";

// This function is never called. Keeping it in the normal tsc input makes the
// public declaration's immutability part of `npm run check`: if a future
// refactor exposes mutable arrays again, the unused @ts-expect-error fails.
const assertReadonlyHornerSurface = (): void => {
  // @ts-expect-error published plan method copy is readonly
  HORNER_PLAN.method.push("Mutable");
  // @ts-expect-error published track order is readonly
  HORNER_PLAN.tracks.reverse();
  // @ts-expect-error a published track's schedule is readonly
  HORNER_PLAN.tracks[0].entries.push({ chapters: [] });
  // @ts-expect-error a published day entry is readonly
  HORNER_PLAN.tracks[0].entries[0].chapters.push({ bookCode: "GEN", bookName: "Genesis", chapter: 1 });
  // @ts-expect-error stable track identity cannot be reassigned
  HORNER_PLAN.tracks[0].id = "changed";
};

void assertReadonlyHornerSurface;

const assertReadonlyFiniteSurface = (): void => {
  // @ts-expect-error the canonical schedule is readonly
  BIBLE_IN_A_YEAR_PLAN.tracks[0].entries[0].chapters.push({ bookCode: "GEN", bookName: "Genesis", chapter: 4 });
  // @ts-expect-error the canonical plan duration is readonly
  BIBLE_IN_A_YEAR_PLAN.totalDays = 366;
};

void assertReadonlyFiniteSurface;
