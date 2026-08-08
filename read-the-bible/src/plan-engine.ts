import type { PlanDayEntry, PlanTrack, ReadingPlan } from "./plan";

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export class PlanSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanSelectionError";
  }
}

const dateValue = (date: string): number => {
  const match = ISO_DATE.exec(date);
  if (!match) throw new PlanSelectionError(`Invalid calendar date ${JSON.stringify(date)}`);
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const value = Date.UTC(year, month - 1, day);
  const normalized = new Date(value).toISOString().slice(0, 10);
  if (normalized !== date) throw new PlanSelectionError(`Invalid calendar date ${JSON.stringify(date)}`);
  return value;
};

/** Calendar-day distance, clamped at zero to preserve a reader's start boundary. */
export const calendarDaysBetween = (start: string, end: string): number =>
  Math.max(0, Math.round((dateValue(end) - dateValue(start)) / DAY_MS));

export type TrackProgress = {
  readonly trackId: string;
  readonly position: number;
  readonly anchorDate: string;
};

export type SelectedTrackEntry = {
  readonly trackId: string;
  readonly trackName: string;
  readonly trackIndex: number;
  readonly position: number;
  readonly entry: PlanDayEntry;
};

export type PlanDaySelection = {
  readonly planId: string;
  readonly status: "active" | "complete";
  readonly entries: readonly SelectedTrackEntry[];
  readonly completedTrackIds: readonly string[];
  readonly isFinalDay: boolean;
};

export type TrackEntrySelection = {
  readonly status: "active";
  readonly position: number;
  readonly entry: PlanDayEntry;
} | {
  readonly status: "complete";
};

export function selectTrackEntry(
  track: PlanTrack,
  startingPosition: number,
  elapsedDays: number,
): TrackEntrySelection {
  if (!Number.isInteger(startingPosition) || startingPosition < 0 || startingPosition >= track.entries.length) {
    throw new PlanSelectionError(`Invalid starting position ${startingPosition} for track ${JSON.stringify(track.id)}`);
  }
  if (!Number.isInteger(elapsedDays) || elapsedDays < 0) {
    throw new PlanSelectionError(`Invalid elapsed day count ${elapsedDays} for track ${JSON.stringify(track.id)}`);
  }

  const absolutePosition = startingPosition + elapsedDays;
  if (track.kind === "finite" && absolutePosition >= track.entries.length) return { status: "complete" };
  const position = track.kind === "repeat"
    ? absolutePosition % track.entries.length
    : absolutePosition;
  return { status: "active", position, entry: track.entries[position] };
}

/** Selects every active track for a plan without reading or mutating persistence. */
export function selectPlanDay(
  plan: ReadingPlan,
  progress: readonly TrackProgress[],
  date: string,
): PlanDaySelection {
  const progressByTrack = new Map<string, TrackProgress>();
  for (const row of progress) {
    if (progressByTrack.has(row.trackId)) {
      throw new PlanSelectionError(`Duplicate progress for track ${JSON.stringify(row.trackId)}`);
    }
    progressByTrack.set(row.trackId, row);
  }

  const planTrackIds = new Set(plan.tracks.map((track) => track.id));
  const unknownTrack = progress.find((row) => !planTrackIds.has(row.trackId));
  if (unknownTrack) throw new PlanSelectionError(`Unknown track ${JSON.stringify(unknownTrack.trackId)} for plan ${JSON.stringify(plan.id)}`);

  const entries: SelectedTrackEntry[] = [];
  const completedTrackIds: string[] = [];
  plan.tracks.forEach((track, trackIndex) => {
    const row = progressByTrack.get(track.id);
    if (!row) throw new PlanSelectionError(`Missing progress for track ${JSON.stringify(track.id)}`);
    const selection = selectTrackEntry(track, row.position, calendarDaysBetween(row.anchorDate, date));
    if (selection.status === "complete") {
      completedTrackIds.push(track.id);
    } else {
      entries.push({
        trackId: track.id,
        trackName: track.name,
        trackIndex,
        position: selection.position,
        entry: selection.entry,
      });
    }
  });

  return {
    planId: plan.id,
    status: entries.length === 0 ? "complete" : "active",
    entries,
    completedTrackIds,
    isFinalDay: entries.length > 0 && entries.every(({ position, trackIndex }) =>
      plan.tracks[trackIndex].kind === "finite"
      && position === plan.tracks[trackIndex].entries.length - 1),
  };
}
