import { passageSources, passageReference, passageEdition, sliceVerses, sourceStorageCode } from "../passages";
import { track } from "./analytics";
import { selectPlanDay, type TrackProgress } from "../plan-engine";
import { HORNER_PLAN, planById, type ReadingPlan } from "../plan";
import { TRANSLATIONS, type TranslationPreference } from "../translations";
import { addDays, dateInTimeZone } from "./reading-cache";
import type { Bootstrap, BootstrapProfile, ChecklistState, Verse } from "./shared";

const DB_NAME = "read-the-bible-offline";
const DB_VERSION = 2;
const CHAPTERS = "chapters";
const CORPORA = "corpora";
const ANCHORS = "anchors";
const DATABASE_CHANNEL = "read-the-bible-offline-database";

export const OFFLINE_OFFERED_KEY = "read-the-bible-offline-offered";
export const OFFLINE_OFFER_RESOLVED_EVENT = "read-the-bible:offline-offer-resolved";
export const OFFLINE_CHANGED_EVENT = "read-the-bible:offline-changed";

export type OfflineEditionManifest = {
  id: TranslationPreference;
  schema: number;
  hash: string;
  url: string;
  compressedBytes: number;
  expandedBytes: number;
  books: number;
  chapters: number;
  verses: number;
};

export type OfflineManifest = { schema: number; editions: OfflineEditionManifest[] };

export type InstalledEdition = {
  id: TranslationPreference;
  hash: string;
  compressedBytes: number;
  expandedBytes: number;
  installedAt: string;
};

type Corpus = {
  schema: number;
  translation: TranslationPreference;
  books: Record<string, Array<Array<[number, string]>>>;
};

type ChapterRecord = {
  translation: TranslationPreference;
  bookCode: string;
  chapter: number;
  verses: Verse[];
};

type AnchorProgress = {
  trackId: string;
  position: number;
  anchorDate: string;
};
type Anchor = {
  schema: 2;
  scope: string;
  date: string;
  rewindAvailable: number;
  profile: Omit<BootstrapProfile, "email"> & { hasProfile: boolean };
  planId: string | null;
  planRevision: number;
  dayPosition: number;
  startedOn?: string;
  pacing?: "calendar" | "manual";
  checklist?: ChecklistState | null;
  progress: AnchorProgress[];
};

type LegacyAnchor = Omit<Anchor, "schema" | "planId" | "planRevision" | "dayPosition" | "progress"> & {
  readings: Array<{ listId: number; position: number; listLength: number }>;
};

const migrateLegacyAnchor = (legacy: LegacyAnchor): Anchor | null => {
  if (!legacy || typeof legacy.scope !== "string" || typeof legacy.date !== "string"
    || !Array.isArray(legacy.readings) || legacy.readings.length !== HORNER_PLAN.tracks.length) return null;
  const progress = HORNER_PLAN.tracks.map((track) => {
    const reading = legacy.readings.find(({ listId }) => listId === track.legacyListId);
    if (!reading || reading.listLength !== track.entries.length
      || !Number.isInteger(reading.position) || reading.position < 0 || reading.position >= track.entries.length) return null;
    return { trackId: track.id, position: reading.position, anchorDate: legacy.date };
  });
  if (progress.some((row) => row === null)) return null;
  return {
    schema: 2,
    scope: legacy.scope,
    date: legacy.date,
    rewindAvailable: legacy.rewindAvailable,
    profile: legacy.profile,
    planId: "horner",
    planRevision: 0,
    // The old record did not persist a plan day clock; do not pretend its
    // capped rewind window was that clock.
    dayPosition: 0,
    pacing: "calendar",
    progress: progress as AnchorProgress[],
  };
};

let databaseChannel: BroadcastChannel | null = null;
const listenForDatabaseClose = (): void => {
  if (databaseChannel || !("BroadcastChannel" in globalThis)) return;
  databaseChannel = new BroadcastChannel(DATABASE_CHANNEL);
  databaseChannel.addEventListener("message", (event) => {
    if (event.data !== "close") return;
    void database?.then((db) => db.close()).catch(() => {});
    database = null;
  });
};

const request = <T>(value: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  value.addEventListener("success", () => resolve(value.result));
  value.addEventListener("error", () => reject(value.error ?? new Error("Device storage failed")));
});

const transaction = (value: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  value.addEventListener("complete", () => resolve());
  value.addEventListener("abort", () => reject(value.error ?? new Error("Device storage was interrupted")));
  value.addEventListener("error", () => reject(value.error ?? new Error("Device storage failed")));
});

let database: Promise<IDBDatabase> | null = null;
const openDatabase = (): Promise<IDBDatabase> => {
  if (!("indexedDB" in globalThis)) return Promise.reject(new Error("Offline storage is not supported"));
  listenForDatabaseClose();
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB_NAME, DB_VERSION);
    opening.addEventListener("upgradeneeded", (event) => {
      const db = opening.result;
      if (!db.objectStoreNames.contains(CHAPTERS)) {
        const chapters = db.createObjectStore(CHAPTERS, { keyPath: ["translation", "bookCode", "chapter"] });
        chapters.createIndex("translation", "translation");
      }
      if (!db.objectStoreNames.contains(CORPORA)) db.createObjectStore(CORPORA, { keyPath: "id" });
      if (!db.objectStoreNames.contains(ANCHORS)) {
        db.createObjectStore(ANCHORS, { keyPath: "scope" });
      } else if ((event as IDBVersionChangeEvent).oldVersion < 2) {
        const store = opening.transaction!.objectStore(ANCHORS);
        const cursor = store.openCursor();
        cursor.addEventListener("success", () => {
          const entry = cursor.result;
          if (!entry) return;
          const migrated = migrateLegacyAnchor(entry.value as LegacyAnchor);
          if (migrated) entry.update(migrated);
          else entry.delete();
          entry.continue();
        });
      }
    });
    opening.addEventListener("success", () => {
      opening.result.addEventListener("versionchange", () => opening.result.close());
      resolve(opening.result);
    });
    opening.addEventListener("error", () => reject(opening.error ?? new Error("Offline storage could not open")));
  });
  return database;
};

export const formatMegabytes = (bytes: number): string => {
  const megabytes = bytes / 1_000_000;
  return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
};

export const loadOfflineManifest = async (): Promise<OfflineManifest> => {
  const response = await fetch("/offline/manifest.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("Download information is unavailable");
  const manifest = await response.json() as OfflineManifest;
  if (manifest.schema !== 1 || !Array.isArray(manifest.editions)) throw new Error("Download information is invalid");
  return manifest;
};

export const installedEditions = async (): Promise<InstalledEdition[]> => {
  try {
    const db = await openDatabase();
    return await request(db.transaction(CORPORA).objectStore(CORPORA).getAll()) as InstalledEdition[];
  } catch {
    return [];
  }
};

const bytesFromResponse = async (
  response: Response,
  total: number,
  onProgress?: (received: number, total: number) => void,
): Promise<Uint8Array<ArrayBuffer>> => {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.(bytes.byteLength, total);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onProgress?.(received, total);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

const hex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)]
  .map((byte) => byte.toString(16).padStart(2, "0")).join("");

const decodeCorpus = async (bytes: Uint8Array<ArrayBuffer>): Promise<Corpus> => {
  if (!("DecompressionStream" in globalThis)) throw new Error("This device cannot unpack the download");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).json() as Corpus;
};

export const downloadEdition = async (
  edition: OfflineEditionManifest,
  onProgress?: (received: number, total: number) => void,
): Promise<void> => {
  track("offline_bible_download_started", { edition: edition.id });
  const response = await fetch(edition.url, { cache: "no-store" });
  if (!response.ok) throw new Error("The Bible version could not be downloaded");
  const bytes = await bytesFromResponse(response, edition.compressedBytes, onProgress);
  const digest = hex(await crypto.subtle.digest("SHA-256", bytes));
  if (digest !== edition.hash) throw new Error("The download was incomplete. Try again.");
  const corpus = await decodeCorpus(bytes);
  if (
    corpus.schema !== edition.schema
    || corpus.translation !== edition.id
    || Object.keys(corpus.books).length !== edition.books
  ) throw new Error("The downloaded Bible version is invalid");

  const records: ChapterRecord[] = [];
  for (const [bookCode, chapters] of Object.entries(corpus.books)) {
    chapters.forEach((verses, index) => {
      if (!verses) return;
      records.push({
        translation: edition.id,
        bookCode,
        chapter: index + 1,
        verses: verses.map(([verse, text]) => ({ verse, text })),
      });
    });
  }
  if (records.length !== edition.chapters) throw new Error("The downloaded Bible version is incomplete");

  const db = await openDatabase();
  const tx = db.transaction([CHAPTERS, CORPORA], "readwrite");
  const chapters = tx.objectStore(CHAPTERS);
  const cursor = chapters.index("translation").openKeyCursor(IDBKeyRange.only(edition.id));
  cursor.addEventListener("success", () => {
    const existing = cursor.result;
    if (existing) {
      chapters.delete(existing.primaryKey);
      existing.continue();
      return;
    }
    for (const record of records) chapters.put(record);
    tx.objectStore(CORPORA).put({
      id: edition.id,
      hash: edition.hash,
      compressedBytes: edition.compressedBytes,
      expandedBytes: edition.expandedBytes,
      installedAt: new Date().toISOString(),
    } satisfies InstalledEdition);
  });
  await transaction(tx);
  dispatchEvent(new CustomEvent(OFFLINE_CHANGED_EVENT, { detail: { translation: edition.id } }));
};

export const removeEdition = async (translation: TranslationPreference): Promise<void> => {
  const db = await openDatabase();
  const tx = db.transaction([CHAPTERS, CORPORA], "readwrite");
  const chapters = tx.objectStore(CHAPTERS);
  const cursor = chapters.index("translation").openKeyCursor(IDBKeyRange.only(translation));
  cursor.addEventListener("success", () => {
    const existing = cursor.result;
    if (existing) {
      chapters.delete(existing.primaryKey);
      existing.continue();
      return;
    }
    tx.objectStore(CORPORA).delete(translation);
  });
  await transaction(tx);
  dispatchEvent(new CustomEvent(OFFLINE_CHANGED_EVENT, { detail: { translation } }));
};

export const rememberOfflineAnchor = async (data: Bootstrap, scope: string): Promise<void> => {
  if (!("plan" in data) || !("planRevision" in data) || !Number.isInteger(data.planRevision)) return;
  const plan = data.plan?.id ? planById(data.plan.id) : undefined;
  if (data.plan && !plan) return;
  const readingsByTrack = new Map(data.readings.map((reading) => [reading.trackId, reading]));
  const progress = plan?.tracks.map((track) => {
    const reading = readingsByTrack.get(track.id);
    // A finite track disappears from the flattened readings once exhausted.
    // Anchor its final entry one day earlier so the shared engine reproduces
    // the completed state without inventing an out-of-range position.
    if (!reading && track.kind === "finite") {
      return { trackId: track.id, position: track.entries.length - 1, anchorDate: addDays(data.date, -1) };
    }
    if (!reading || !Number.isInteger(reading.position)) return null;
    return { trackId: track.id, position: reading.position!, anchorDate: data.date };
  }) ?? [];
  if (progress.some((row) => row === null)) return;
  const nextAnchor: Anchor = {
    schema: 2,
    scope,
    date: data.date,
    rewindAvailable: data.rewindAvailable,
    profile: {
      hasProfile: Boolean(data.profile.email),
      fontPreference: data.profile.fontPreference,
      translationPreference: data.profile.translationPreference,
      timeZone: data.profile.timeZone,
      deliveryHour: data.profile.deliveryHour,
      onboarding: data.profile.onboarding,
      isNewReader: data.profile.isNewReader,
    },
    planId: plan?.id ?? null,
    planRevision: data.planRevision,
    dayPosition: data.plan?.dayPosition ?? 0,
    startedOn: data.plan?.startedOn,
    pacing: data.plan?.pacing ?? "calendar",
    checklist: data.checklist,
    progress: progress as AnchorProgress[],
  };
  try {
    const db = await openDatabase();
    const tx = db.transaction(ANCHORS, "readwrite");
    const store = tx.objectStore(ANCHORS);
    const currentRequest = store.get(scope);
    currentRequest.addEventListener("success", () => {
      const current = currentRequest.result as Anchor | undefined;
      const accepted = !current
        || nextAnchor.planRevision > current.planRevision
        || (nextAnchor.planRevision === current.planRevision
          && nextAnchor.planId === current.planId
          && nextAnchor.date >= current.date);
      if (!accepted) return;
      store.put(nextAnchor);
      const cursor = store.openKeyCursor();
      cursor.addEventListener("success", () => {
        const existing = cursor.result;
        if (!existing) return;
        if (existing.primaryKey !== scope) store.delete(existing.primaryKey);
        existing.continue();
      });
    });
    await transaction(tx);
  } catch {
    // Daily snapshots still provide the normal best-effort offline path.
  }
};

const daysBetween = (start: string, end: string): number => {
  let cursor = start;
  let days = 0;
  while (cursor < end && days <= 36500) {
    cursor = addDays(cursor, 1);
    days += 1;
  }
  return cursor === end ? days : -1;
};

const dateLabel = (date: string): string => new Intl.DateTimeFormat("en-US", {
  month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
}).format(new Date(`${date}T00:00:00Z`));

const planPayload = (
  plan: ReadingPlan,
  dayPosition: number,
  status: "active" | "complete",
  startedOn: string,
  pacing: "calendar" | "manual",
) => {
  const controls = plan.controls ?? {
    shiftDays: true,
    startingPositions: plan.kind === "repeat",
    restart: plan.kind === "finite",
  };
  return ({
  id: plan.id,
  name: plan.name,
  shortName: plan.shortName,
  kind: plan.kind,
  dailyLoad: plan.dailyLoad,
  duration: plan.duration,
  shape: plan.shape,
  blurb: plan.blurb,
  method: plan.method,
  attribution: plan.attribution,
  source: plan.source ?? null,
  pacing,
  status,
  startedOn,
  dayPosition,
  day: dayPosition + 1,
  totalDays: plan.kind === "finite" ? plan.totalDays : null,
  controls: {
    ...controls,
    shiftDays: pacing === "calendar" && controls.shiftDays,
    startingPositions: pacing === "calendar" && controls.startingPositions,
  },
  isFinalDay: plan.kind === "finite" && status === "active" && dayPosition === plan.totalDays - 1,
  tracks: plan.tracks.map((track) => ({
    id: track.id,
    name: track.name,
    summary: track.summary,
    kind: track.kind,
    length: track.entries.length,
  })),
  });
};

export const buildOfflineToday = async (scope: string, wantedDate?: string): Promise<Bootstrap | null> => {
  try {
    const db = await openDatabase();
    const anchor = await request(db.transaction(ANCHORS).objectStore(ANCHORS).get(scope)) as Anchor | undefined;
    if (!anchor || anchor.schema !== 2) return null;
    const date = wantedDate ?? dateInTimeZone(anchor.profile.timeZone);
    const pacing = anchor.pacing ?? "calendar";
    const elapsed = pacing === "manual" ? 0 : daysBetween(anchor.date, date);
    if (elapsed < 0) return null;
    if (anchor.planId === null) {
      return {
        date,
        dateLabel: dateLabel(date),
        rewindAvailable: 0,
        translation: TRANSLATIONS[anchor.profile.translationPreference],
        profile: {
          email: anchor.profile.hasProfile ? "saved-on-this-device" : null,
          fontPreference: anchor.profile.fontPreference,
          translationPreference: anchor.profile.translationPreference,
          timeZone: anchor.profile.timeZone,
          deliveryHour: anchor.profile.deliveryHour,
          onboarding: anchor.profile.onboarding ?? null,
          isNewReader: anchor.profile.isNewReader ?? false,
        },
        readings: [],
        plan: null,
        planRevision: anchor.planRevision,
      };
    }
    const installed = await request(
      db.transaction(CORPORA).objectStore(CORPORA).get(anchor.profile.translationPreference),
    ) as InstalledEdition | undefined;
    if (!installed) return null;
    const plan = planById(anchor.planId);
    if (!plan) return null;
    const selection = selectPlanDay(
      plan,
      anchor.progress satisfies TrackProgress[],
      pacing === "manual" ? anchor.date : date,
    );

    const selections = selection.entries.flatMap(({ entry, position, trackIndex }) => {
      const track = plan.tracks[trackIndex];
      return entry.chapters.map((chapter) => ({ track, trackIndex, position, chapter }));
    });

    const tx = db.transaction(CHAPTERS);
    const store = tx.objectStore(CHAPTERS);
    const records = await Promise.all(selections.map(async selected => {
      const sources = passageSources(selected.chapter);
      const parts = await Promise.all(sources.map(async source => {
        const record = await request(store.get([
          anchor.profile.translationPreference, sourceStorageCode(source), source.chapter,
        ])) as ChapterRecord | undefined;
        return record ? sliceVerses(record.verses, source) : null;
      }));
      return parts.some(part => !part?.length) ? null : parts.flatMap(part => part!);
    }));
    if (records.some(record => !record)) return null;

    return {
      date,
      dateLabel: dateLabel(date),
      rewindAvailable: anchor.rewindAvailable + elapsed,
      translation: TRANSLATIONS[anchor.profile.translationPreference],
      profile: {
        email: anchor.profile.hasProfile ? "saved-on-this-device" : null,
        fontPreference: anchor.profile.fontPreference,
        translationPreference: anchor.profile.translationPreference,
        timeZone: anchor.profile.timeZone,
        deliveryHour: anchor.profile.deliveryHour,
        onboarding: anchor.profile.onboarding ?? null,
        isNewReader: anchor.profile.isNewReader ?? false,
      },
      readings: selections.map((selected, index) => ({
        listId: selected.track.legacyListId ?? selected.trackIndex + 1,
        listName: selected.track.name,
        listLength: selected.track.entries.length,
        planId: plan.id,
        trackId: selected.track.id,
        trackName: selected.track.name,
        position: selected.position,
        reference: passageReference(selected.chapter),
        sources: selected.chapter.sources,
        editionName: passageEdition(selected.chapter.sources),
        bookCode: selected.chapter.bookCode,
        chapter: selected.chapter.chapter,
        verses: records[index]!,
        audio: null,
      })),
      plan: planPayload(
        plan,
        plan.kind === "finite" ? Math.min(anchor.dayPosition + elapsed, plan.totalDays - 1) : anchor.dayPosition + elapsed,
        selection.status,
        anchor.startedOn ?? anchor.date,
        pacing,
      ),
      checklist: plan.controls?.checklist === true
        ? anchor.checklist ?? {
          pacing,
          set: anchor.dayPosition + elapsed + 1,
          checked: [],
          canAdvance: false,
        }
        : null,
      planRevision: anchor.planRevision,
    };
  } catch {
    return null;
  }
};

export const markOfflineOffered = (): void => {
  try { localStorage.setItem(OFFLINE_OFFERED_KEY, "1"); } catch { /* private mode */ }
  dispatchEvent(new Event(OFFLINE_OFFER_RESOLVED_EVENT));
};

export const offlineOffered = (): boolean => {
  try { return localStorage.getItem(OFFLINE_OFFERED_KEY) !== null; } catch { return false; }
};
