import { selectTrackEntry } from "../plan-engine";
import { HORNER_PLAN } from "../plan";
import { TRANSLATIONS, type TranslationPreference } from "../translations";
import { addDays, dateInTimeZone } from "./reading-cache";
import type { Bootstrap, BootstrapProfile, Verse } from "./shared";

const DB_NAME = "read-the-bible-offline";
const DB_VERSION = 1;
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

type AnchorReading = {
  listId: number;
  listName: string;
  position: number;
  listLength: number;
};
type Anchor = {
  scope: string;
  date: string;
  rewindAvailable: number;
  profile: Omit<BootstrapProfile, "email"> & { hasProfile: boolean };
  readings: AnchorReading[];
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
    opening.addEventListener("upgradeneeded", () => {
      const db = opening.result;
      if (!db.objectStoreNames.contains(CHAPTERS)) {
        const chapters = db.createObjectStore(CHAPTERS, { keyPath: ["translation", "bookCode", "chapter"] });
        chapters.createIndex("translation", "translation");
      }
      if (!db.objectStoreNames.contains(CORPORA)) db.createObjectStore(CORPORA, { keyPath: "id" });
      if (!db.objectStoreNames.contains(ANCHORS)) db.createObjectStore(ANCHORS, { keyPath: "scope" });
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
  const readings = data.readings.map((reading) => ({
    listId: reading.listId,
    listName: reading.listName,
    position: reading.position as number,
    listLength: reading.listLength as number,
  }));
  if (readings.length !== HORNER_PLAN.tracks.length || readings.some((reading) =>
    !Number.isInteger(reading.position) || !Number.isInteger(reading.listLength))) return;
  try {
    const db = await openDatabase();
    const tx = db.transaction(ANCHORS, "readwrite");
    const store = tx.objectStore(ANCHORS);
    store.put({
      scope,
      date: data.date,
      rewindAvailable: data.rewindAvailable,
      profile: {
        hasProfile: Boolean(data.profile.email),
        fontPreference: data.profile.fontPreference,
        translationPreference: data.profile.translationPreference,
        timeZone: data.profile.timeZone,
        deliveryHour: data.profile.deliveryHour,
      },
      readings,
    } satisfies Anchor);
    const cursor = store.openKeyCursor();
    cursor.addEventListener("success", () => {
      const existing = cursor.result;
      if (!existing) return;
      if (existing.primaryKey !== scope) store.delete(existing.primaryKey);
      existing.continue();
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

export const buildOfflineToday = async (scope: string, wantedDate?: string): Promise<Bootstrap | null> => {
  try {
    const db = await openDatabase();
    const anchor = await request(db.transaction(ANCHORS).objectStore(ANCHORS).get(scope)) as Anchor | undefined;
    if (!anchor) return null;
    const date = wantedDate ?? dateInTimeZone(anchor.profile.timeZone);
    const elapsed = daysBetween(anchor.date, date);
    if (elapsed < 0) return null;
    const installed = await request(
      db.transaction(CORPORA).objectStore(CORPORA).get(anchor.profile.translationPreference),
    ) as InstalledEdition | undefined;
    if (!installed) return null;

    const selections = anchor.readings.map((reading) => {
      const track = HORNER_PLAN.tracks.find(({ legacyListId }) => legacyListId === reading.listId);
      if (!track || reading.listLength !== track.entries.length) return null;
      const selection = selectTrackEntry(track, reading.position, elapsed);
      if (selection.status === "complete" || selection.entry.chapters.length !== 1) return null;
      return { track, position: selection.position, chapter: selection.entry.chapters[0] };
    });
    if (selections.some((selection) => !selection)) return null;

    const tx = db.transaction(CHAPTERS);
    const store = tx.objectStore(CHAPTERS);
    const records = await Promise.all(selections.map((selection) => request(store.get([
      anchor.profile.translationPreference,
      selection!.chapter.bookCode,
      selection!.chapter.chapter,
    ])) as Promise<ChapterRecord | undefined>));
    if (records.some((record) => !record)) return null;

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
      },
      readings: selections.map((selection, index) => ({
        listId: selection!.track.legacyListId,
        listName: selection!.track.name,
        listLength: selection!.track.entries.length,
        position: selection!.position,
        reference: `${selection!.chapter.bookName} ${selection!.chapter.chapter}`,
        bookCode: selection!.chapter.bookCode,
        chapter: selection!.chapter.chapter,
        verses: records[index]!.verses,
        audio: null,
      })),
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
