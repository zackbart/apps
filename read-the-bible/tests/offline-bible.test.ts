import "fake-indexeddb/auto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Bootstrap } from "../src/client/shared";
import { wholeChapter, type FinitePlan } from "../src/plan";

const FINITE_PLAN: FinitePlan = {
  id: "offline-fixture",
  name: "Offline fixture",
  shortName: "Fixture",
  kind: "finite",
  totalDays: 2,
  dailyLoad: "1–2 chapters",
  duration: "2 days",
  shape: "Finite",
  blurb: "",
  method: [],
  attribution: "Tests",
  tracks: [{
    id: "story",
    name: "Story",
    summary: "",
    kind: "finite",
    entries: [
      { chapters: [wholeChapter("GEN", 1)] },
      { chapters: [wholeChapter("GEN", 2), wholeChapter("EXO", 1)] },
    ],
  }],
};

vi.mock("../src/plan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/plan")>();
  return {
    ...actual,
    planById: (id: string) => id === FINITE_PLAN.id ? FINITE_PLAN : actual.planById(id),
  };
});

const profile: Bootstrap["profile"] = {
  email: null,
  fontPreference: "crimson-pro",
  translationPreference: "esv",
  timeZone: "America/Los_Angeles",
  deliveryHour: 5,
};

const open = (name: string, version?: number): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const request = indexedDB.open(name, version);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const complete = (tx: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
});

describe("plan-aware IndexedDB reconstruction", () => {
  beforeAll(async () => {
    vi.stubGlobal("dispatchEvent", vi.fn());
    vi.stubGlobal("CustomEvent", class { constructor(public type: string, public init?: unknown) {} });

    // Install the exact v1 shape shipped before plan-aware anchors. Opening the
    // module upgrades a valid Horner record and drops malformed legacy data.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("read-the-bible-offline", 1);
      request.onupgradeneeded = () => {
        const created = request.result;
        const chapters = created.createObjectStore("chapters", { keyPath: ["translation", "bookCode", "chapter"] });
        chapters.createIndex("translation", "translation");
        created.createObjectStore("corpora", { keyPath: "id" });
        created.createObjectStore("anchors", { keyPath: "scope" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(["anchors", "corpora"], "readwrite");
    tx.objectStore("anchors").put({
      scope: "legacy", date: "2026-08-07", rewindAvailable: 0,
      profile: {
        hasProfile: false, fontPreference: profile.fontPreference,
        translationPreference: profile.translationPreference, timeZone: profile.timeZone,
        deliveryHour: profile.deliveryHour,
      },
      readings: (await import("../src/plan")).HORNER_PLAN.tracks.map((track) => ({
        listId: track.legacyListId, listName: track.name, position: 0, listLength: track.entries.length,
      })),
    });
    tx.objectStore("anchors").put({ scope: "bad-legacy", date: "2026-08-07", profile: {}, readings: [] });
    tx.objectStore("corpora").put({ id: "esv", hash: "test", installedAt: "2026-08-07" });
    await complete(tx);
    db.close();
  });

  it("migrates Horner, switches and pauses safely, and observes a finite final boundary", async () => {
    const { buildOfflineToday, installedEditions, rememberOfflineAnchor } = await import("../src/client/offline-bible");
    // Trigger the v2 upgrade, then supply just the chapters used by the cases.
    expect(await installedEditions()).toHaveLength(1);
    const db = await open("read-the-bible-offline", 2);
    const chapterTx = db.transaction("chapters", "readwrite");
    const chapters = chapterTx.objectStore("chapters");
    const { HORNER_PLAN } = await import("../src/plan");
    const wanted = [
      ...HORNER_PLAN.tracks.map((track) => track.entries[0].chapters[0]),
      wholeChapter("GEN", 1), wholeChapter("GEN", 2), wholeChapter("EXO", 1),
    ];
    for (const { bookCode, chapter } of wanted) {
      chapters.put({ translation: "esv", bookCode, chapter, verses: [{ verse: 1, text: `${bookCode} ${chapter}` }] });
    }
    await complete(chapterTx);
    db.close();

    const legacy = await buildOfflineToday("legacy", "2026-08-07");
    expect(legacy?.plan?.id).toBe("horner");
    expect(legacy?.readings[0]).toMatchObject({ trackId: "gospels", reference: "Matthew 1" });
    expect(await buildOfflineToday("bad-legacy", "2026-08-07")).toBeNull();

    const manual: Bootstrap = {
      ...legacy!,
      profile,
      plan: {
        ...legacy!.plan!, pacing: "manual",
        controls: { shiftDays: false, startingPositions: false, restart: false, checklist: true },
      },
      checklist: {
        pacing: "manual", set: 1,
        checked: [{ trackId: "gospels", position: 0, bookCode: "MAT", chapter: 1 }],
        canAdvance: false,
      },
      planRevision: 6,
    };
    await rememberOfflineAnchor(manual, "manual");
    const manualTomorrow = await buildOfflineToday("manual", "2026-08-08");
    expect(manualTomorrow?.readings.map(({ reference }) => reference))
      .toEqual(manual.readings.map(({ reference }) => reference));
    expect(manualTomorrow).toMatchObject({
      date: "2026-08-08",
      rewindAvailable: 0,
      plan: {
        id: "horner", pacing: "manual", day: 1,
        controls: { shiftDays: false, startingPositions: false, checklist: true },
      },
      checklist: { pacing: "manual", set: 1, canAdvance: false },
    });
    expect(manualTomorrow?.checklist?.checked).toHaveLength(1);

    const active: Bootstrap = {
      date: "2026-08-10", dateLabel: "August 10, 2026", rewindAvailable: 0,
      translation: { id: "esv", shortName: "ESV", name: "ESV", note: "", href: "/" },
      profile,
      readings: [{
        listId: 1, listName: "Story", listLength: 2, planId: FINITE_PLAN.id,
        trackId: "story", trackName: "Story", position: 0, reference: "Genesis 1",
        bookCode: "GEN", chapter: 1, verses: [{ verse: 1, text: "GEN 1" }], audio: null,
      }],
      plan: {
        id: FINITE_PLAN.id, name: FINITE_PLAN.name, shortName: FINITE_PLAN.shortName,
        kind: "finite", dailyLoad: FINITE_PLAN.dailyLoad, duration: FINITE_PLAN.duration,
        shape: FINITE_PLAN.shape, blurb: "", method: [], attribution: "Tests", source: null,
        status: "active", dayPosition: 0, day: 1, totalDays: 2,
        tracks: [{ id: "story", name: "Story", summary: "", kind: "finite", length: 2 }],
      },
      planRevision: 7,
    };
    await rememberOfflineAnchor(active, "reader");
    const final = await buildOfflineToday("reader", "2026-08-11");
    expect(final?.readings.map(({ reference }) => reference)).toEqual(["Genesis 2", "Exodus 1"]);
    expect(final?.plan).toMatchObject({ id: FINITE_PLAN.id, status: "active", day: 2 });
    expect(final?.planRevision).toBe(7);

    const exhausted = await buildOfflineToday("reader", "2026-08-12");
    expect(exhausted?.readings).toEqual([]);
    expect(exhausted?.plan).toMatchObject({ status: "complete", day: 2 });

    await rememberOfflineAnchor({ ...active, date: "2026-08-12", readings: [], plan: null, planRevision: 8 }, "reader");
    const paused = await buildOfflineToday("reader", "2026-08-20");
    expect(paused).toMatchObject({ readings: [], plan: null, planRevision: 8 });
    // The Scripture corpus is independent of plan state and survives switches.
    expect((await installedEditions()).map(({ id }) => id)).toEqual(["esv"]);

    await rememberOfflineAnchor({ ...active, date: "2026-08-20", planRevision: 9 }, "reader");
    const resumed = await buildOfflineToday("reader", "2026-08-21");
    expect(resumed?.readings.map(({ reference }) => reference)).toEqual(["Genesis 2", "Exodus 1"]);

    // Model an old asynchronous bootstrap that began earlier but reaches IDB
    // only after a newer pause/no-active payload has committed.
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((resolve) => { releaseOld = resolve; });
    const staleWrite = (async () => {
      await oldGate;
      await rememberOfflineAnchor({ ...active, date: "2026-08-22", planRevision: 10 }, "race");
    })();
    await rememberOfflineAnchor({
      ...active, date: "2026-08-22", readings: [], plan: null, planRevision: 11,
    }, "race");
    releaseOld();
    await staleWrite;
    expect(await buildOfflineToday("race", "2026-08-23")).toMatchObject({
      plan: null, planRevision: 11, readings: [],
    });

    // Equal revisions with different plan identities are inconsistent and
    // cannot replace the first committed state. A later revision may resume,
    // including an ABA switch back to an earlier plan identity.
    await rememberOfflineAnchor({ ...active, date: "2026-08-24", planRevision: 12 }, "race");
    await rememberOfflineAnchor({
      ...active, date: "2026-08-24", readings: [], plan: null, planRevision: 12,
    }, "race");
    expect((await buildOfflineToday("race", "2026-08-24"))?.plan?.id).toBe(FINITE_PLAN.id);
    await rememberOfflineAnchor({
      ...active, date: "2026-08-25", readings: [], plan: null, planRevision: 13,
    }, "race");
    expect(await buildOfflineToday("race", "2026-08-25")).toMatchObject({ plan: null, planRevision: 13 });
  });
  it("reconstructs Orthodox compound passages and bundled supplements without mixing editions", async () => {
    const { ORTHODOX_PLAN } = await import("../src/plan");
    const { passageSources, sourceStorageCode, passageReference } = await import("../src/passages");
    const { buildOfflineToday, rememberOfflineAnchor } = await import("../src/client/offline-bible");
    const positions = ORTHODOX_PLAN.tracks.map(t => t.id === "odes" ? 8 : t.id === "psalms" ? 150 : 0);
    const readings = ORTHODOX_PLAN.tracks.map((t, i) => ({
      listId: i + 1, listName: t.name, planId: ORTHODOX_PLAN.id, trackId: t.id, trackName: t.name,
      position: positions[i], reference: passageReference(t.entries[positions[i]].chapters[0]),
      ...t.entries[positions[i]].chapters[0], verses: [], audio: null,
    }));
    const db = await open("read-the-bible-offline", 2);
    const tx = db.transaction("chapters", "readwrite");
    for (const reading of readings) for (const source of passageSources(reading)) {
      tx.objectStore("chapters").put({ translation: "esv", bookCode: sourceStorageCode(source), chapter: source.chapter,
        verses: Array.from({ length: 80 }, (_, i) => ({ verse: i + 1, text: `${source.edition ?? "esv"} ${source.bookCode} ${i + 1}` })),
      });
    }
    await complete(tx); db.close();
    await rememberOfflineAnchor({
      date: "2026-08-07", dateLabel: "August 7", rewindAvailable: 0, profile,
      translation: { id: "esv", name: "ESV", shortName: "ESV", note: "", href: "" },
      planRevision: 2, readings,
      plan: { ...ORTHODOX_PLAN, source: null, status: "active", startedOn: "2026-08-07", pacing: "manual", day: 1,
        dayPosition: 0, totalDays: null, tracks: ORTHODOX_PLAN.tracks.map(t => ({ ...t, length: t.entries.length })),
      },
      checklist: { pacing: "manual", set: 1, checked: [], canAdvance: false },
    }, "orthodox");
    const offline = await buildOfflineToday("orthodox", "2026-08-10");
    expect(offline?.readings).toHaveLength(10);
    expect(offline?.readings[1].verses.map(v => v.verse)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => i + 46), ...Array.from({ length: 12 }, (_, i) => i + 68),
    ]);
    expect(offline?.readings[3]).toMatchObject({ reference: "Psalm 151 (LXX)", editionName: "World English Bible" });
    expect(offline?.readings[3].verses[0].text).toBe("web-dc PSX 1");
    expect(offline?.checklist?.pacing).toBe("manual");
  });

});
