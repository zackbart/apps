import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { selectTrackEntry } from "../src/plan-engine";
import { BIBLE_BOOKS, HORNER_PLAN } from "../src/plan";
import { sendPush } from "../src/push";

vi.mock("../src/push", async () => ({
  ...await vi.importActual<typeof import("../src/push")>("../src/push"),
  sendPush: vi.fn(async () => ({ ok: true as const })),
}));

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const READER_ID = "74747474-7474-4747-8747-747474747474";
const ORIGIN = "https://preview.readthebible.nyc";
const TRACK_IDS = HORNER_PLAN.tracks.map(({ id }) => id);

const meta = (changes = 0): D1Meta => ({
  changed_db: changes > 0,
  changes,
  duration: 0.1,
  last_row_id: 0,
  rows_read: changes > 0 ? 0 : 1,
  rows_written: changes,
  size_after: 1,
  served_by: "sqlite-test",
  served_by_primary: true,
  served_by_region: "WNAM",
} as D1Meta);

class SQLiteStatement {
  constructor(
    readonly owner: SQLiteDatabase,
    readonly sql: string,
    readonly values: unknown[] = [],
  ) {}

  bind(...values: unknown[]): SQLiteStatement {
    return new SQLiteStatement(this.owner, this.sql, values);
  }

  async first<T>(): Promise<T | null> {
    const row = this.owner.statement(this).get(...this.values as []) as T | undefined;
    this.owner.markRead();
    return row ?? null;
  }

  async all<T>(): Promise<D1Result<T>> {
    const results = this.owner.statement(this).all(...this.values as []) as T[];
    this.owner.markRead();
    return { success: true, results, meta: meta() } as D1Result<T>;
  }

  async run<T>(): Promise<D1Result<T>> {
    if (this.owner.failRunContaining && this.sql.includes(this.owner.failRunContaining)) {
      this.owner.failRunTimes -= 1;
      if (this.owner.failRunTimes === 0) this.owner.failRunContaining = null;
      throw new Error("injected run failure");
    }
    if (this.owner.beforeRunContaining && this.sql.includes(this.owner.beforeRunContaining)) {
      this.owner.beforeRunContaining = null;
      const beforeRun = this.owner.beforeRun;
      this.owner.beforeRun = null;
      beforeRun?.();
    }
    const result = this.owner.statement(this).run(...this.values as []);
    this.owner.markWrite();
    return { success: true, results: [], meta: meta(Number(result.changes)) } as D1Result<T>;
  }

  async raw<T>(): Promise<T[]> {
    return (await this.all<T>()).results;
  }
}

class SQLiteSession {
  private bookmark: string | null = null;

  constructor(readonly owner: SQLiteDatabase, readonly constraint: string) {}

  prepare(sql: string): SQLiteStatement {
    return new SQLiteStatement(this.owner, sql);
  }

  async batch<T>(statements: SQLiteStatement[]): Promise<D1Result<T>[]> {
    this.owner.batchCalls += 1;
    if (this.owner.beforeBatchIn !== null) {
      this.owner.beforeBatchIn -= 1;
      if (this.owner.beforeBatchIn === 0) {
        this.owner.beforeBatchIn = null;
        const beforeBatch = this.owner.beforeBatch;
        this.owner.beforeBatch = null;
        beforeBatch?.();
      }
    }
    this.owner.db.exec("BEGIN IMMEDIATE");
    const results: D1Result<T>[] = [];
    try {
      for (const [index, statement] of statements.entries()) {
        if (this.owner.beforeRunContaining && statement.sql.includes(this.owner.beforeRunContaining)) {
          this.owner.beforeRunContaining = null;
          const beforeRun = this.owner.beforeRun;
          this.owner.beforeRun = null;
          beforeRun?.();
        }
        if (
          this.owner.failBatchAt === index
          || (this.owner.failSqlContaining && statement.sql.includes(this.owner.failSqlContaining))
        ) {
          this.owner.failBatchAt = null;
          this.owner.failSqlContaining = null;
          throw new Error("injected batch failure");
        }
        const normalized = statement.sql.trim();
        if (/^(SELECT|PRAGMA|EXPLAIN)/i.test(normalized)) {
          const rows = this.owner.statement(statement).all(...statement.values as []) as T[];
          results.push({ success: true, results: rows, meta: meta() } as D1Result<T>);
        } else {
          const result = this.owner.statement(statement).run(...statement.values as []);
          results.push({ success: true, results: [], meta: meta(Number(result.changes)) } as D1Result<T>);
        }
      }
      this.owner.db.exec("COMMIT");
      this.owner.batchChanges.push(results.map(({ meta }) => meta.changes));
      this.owner.markWrite();
      this.bookmark = `bookmark-${this.owner.version}`;
      return results;
    } catch (error) {
      this.owner.db.exec("ROLLBACK");
      throw error;
    }
  }

  getBookmark(): string | null {
    return this.bookmark ?? `bookmark-${this.owner.version}`;
  }
}

class SQLiteDatabase {
  readonly constraints: string[] = [];
  version = 0;
  failBatchAt: number | null = null;
  failSqlContaining: string | null = null;
  failRunContaining: string | null = null;
  failRunTimes = 0;
  beforeBatch: (() => void) | null = null;
  beforeBatchIn: number | null = null;
  beforeRunContaining: string | null = null;
  beforeRun: (() => void) | null = null;
  readonly batchChanges: number[][] = [];
  batchCalls = 0;

  constructor(readonly db: DatabaseSync) {}

  withSession(constraint = "first-unconstrained"): SQLiteSession {
    this.constraints.push(constraint);
    return new SQLiteSession(this, constraint);
  }

  prepare(sql: string): SQLiteStatement {
    return new SQLiteStatement(this, sql);
  }

  batch<T>(statements: SQLiteStatement[]): Promise<D1Result<T>[]> {
    return new SQLiteSession(this, "scheduled-test").batch<T>(statements);
  }

  statement(value: SQLiteStatement): StatementSync {
    return this.db.prepare(value.sql);
  }

  markRead(): void {}

  markWrite(): void {
    this.version += 1;
  }
}

const applySchema = (db: DatabaseSync, through = Number.POSITIVE_INFINITY): void => {
  const migrations = join(ROOT, "migrations");
  for (const file of readdirSync(migrations).filter((name) => /^\d+_.+\.sql$/.test(name)).sort().slice(0, through)) {
    db.exec(`BEGIN IMMEDIATE;\n${readFileSync(join(migrations, file), "utf8")}\nCOMMIT;`);
  }
};

const seedVerses = (db: DatabaseSync): void => {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO verses (translation, book_code, chapter, verse, text) VALUES ('esv', ?, ?, 1, ?)",
  );
  for (const book of BIBLE_BOOKS) {
    for (let chapter = 1; chapter <= book.chapters; chapter += 1) {
      insert.run(book.code, chapter, `${book.name} ${chapter}`);
    }
  }
};

const database = (): SQLiteDatabase => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applySchema(db);
  seedVerses(db);
  return new SQLiteDatabase(db);
};

const env = (DB: SQLiteDatabase) => ({
  DB,
  ASSETS: { fetch: async () => new Response("asset") },
  AUDIO: {},
});

const request = (
  path: string,
  DB: SQLiteDatabase,
  init: RequestInit = {},
): Promise<Response> => worker.fetch(new Request(`${ORIGIN}${path}`, init), env(DB) as never, {} as never);

const mutation = (
  path: string,
  DB: SQLiteDatabase,
  body: unknown,
  origin = ORIGIN,
): Promise<Response> => request(path, DB, {
  method: "PUT",
  headers: {
    cookie: `read_the_bible_reader=${READER_ID}`,
    origin,
    "content-type": "application/json",
  },
  body: JSON.stringify(body),
});

const get = <T extends object>(db: DatabaseSync, sql: string, ...values: unknown[]): T =>
  db.prepare(sql).get(...values as []) as T;
const all = <T extends object>(db: DatabaseSync, sql: string, ...values: unknown[]): T[] =>
  db.prepare(sql).all(...values as []) as T[];
const addDays = (date: string, amount: number): string => {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10);
};

const planStateSnapshot = (DB: SQLiteDatabase): Record<string, unknown> => ({
  reader: get(DB.db, `
    SELECT active_plan_id, plan_revision, plan_write_token, plan_switch_epoch
    FROM readers WHERE id = ?
  `, READER_ID),
  plans: all(DB.db, `
    SELECT plan_id, status, started_on, day_position, anchor_date, completed_on
    FROM reader_plans WHERE reader_id = ? ORDER BY plan_id
  `, READER_ID),
  progress: all(DB.db, `
    SELECT plan_id, track_id, position, anchor_date, completed_count
    FROM reader_plan_progress WHERE reader_id = ? ORDER BY plan_id, track_id
  `, READER_ID),
  legacy: all(DB.db, `
    SELECT list_id, position, anchor_date, completed_count
    FROM progress WHERE reader_id = ? ORDER BY list_id
  `, READER_ID),
});

const insertReader = (DB: SQLiteDatabase, activePlanId = "horner"): void => {
  DB.db.prepare(
    `INSERT INTO readers (
       id, emails_enabled, font_preference, translation_preference, active_plan_id
     ) VALUES (?, 0, 'crimson-pro', 'esv', ?)`,
  ).run(READER_ID, activePlanId);
};

const bootstrap = async (DB: SQLiteDatabase): Promise<Record<string, any>> => {
  const response = await request("/api/bootstrap", DB, {
    headers: { cookie: `read_the_bible_reader=${READER_ID}` },
  });
  expect(response.status).toBe(200);
  return response.json() as Promise<Record<string, any>>;
};

describe("plan-aware Worker APIs", () => {
  let DB: SQLiteDatabase;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T20:00:00Z"));
    DB = database();
  });

  afterEach(() => {
    DB.db.close();
    vi.useRealTimers();
  });

  it("serves Orthodox verse ranges and supplements, and advances its own checklist", async () => {
    DB.db.exec(readFileSync(join(ROOT, "seed/esv.sql"), "utf8"));
    DB.db.exec(readFileSync(join(ROOT, "seed/supplements/web-dc.sql"), "utf8"));
    insertReader(DB);
    let body = await bootstrap(DB);
    const switched = await mutation("/api/profile/plan", DB, {
      planId: "orthodox-ten-lists", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(switched.status).toBe(200);
    body = await bootstrap(DB);
    expect(body.plan.controls.checklist).toBe(true);
    expect(body.readings).toHaveLength(10);
    expect(body.readings[1].verses).toHaveLength(19);
    expect(body.readings[1].audio).toBeNull();
    expect(body.readings[3].reference).toBe("Psalm 1 (LXX)");
    DB.db.prepare("UPDATE reader_plan_progress SET position = 8 WHERE plan_id = 'orthodox-ten-lists' AND track_id IN ('odes', 'psalms')").run();
    body = await bootstrap(DB);
    expect(body.readings[1].verses.map((v: any) => v.verse)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => i + 46), ...Array.from({ length: 12 }, (_, i) => i + 68),
    ]);
    expect(body.readings[3].verses).toHaveLength(38);
    expect(body.readings[3].audio).toBeNull();
    DB.db.prepare("UPDATE reader_plan_progress SET position = 6 WHERE plan_id = 'orthodox-ten-lists' AND track_id = 'odes'").run();
    DB.db.prepare("UPDATE reader_plan_progress SET position = 150 WHERE plan_id = 'orthodox-ten-lists' AND track_id = 'psalms'").run();
    body = await bootstrap(DB);
    expect(body.readings[1]).toMatchObject({ editionName: "World English Bible", audio: null });
    expect(body.readings[1].verses).toHaveLength(31);
    expect(body.readings[3]).toMatchObject({ reference: "Psalm 151 (LXX)", editionName: "World English Bible", audio: null });
    const manual = await mutation("/api/profile/checklist", DB, {
      planId: "orthodox-ten-lists", revision: body.planRevision, pacing: "manual",
    });
    expect(manual.status).toBe(200);
    body = await bootstrap(DB);
    for (const reading of body.readings) {
      const checked = await mutation("/api/profile/checklist/check", DB, {
        planId: "orthodox-ten-lists", set: body.checklist.set, trackId: reading.trackId,
        position: reading.position, bookCode: reading.bookCode, chapter: reading.chapter, checked: true,
      });
      expect(checked.status).toBe(200);
    }
    body = await bootstrap(DB);
    expect(body.checklist.canAdvance).toBe(true);
    const advance = await mutation("/api/profile/checklist/advance", DB, {
      planId: "orthodox-ten-lists", revision: body.planRevision, requestId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    });
    expect(advance.status).toBe(200);
    body = await bootstrap(DB);
    expect(body.readings[3].reference).toBe("Psalm 1 (LXX)");
    expect(body.readings[1].reference).toBe("Ode 8: Daniel 3:57-88");
    expect(body.checklist.checked).toEqual([]);
  });

  it("bootstraps a new reader with additive Horner plan and stable-track metadata", async () => {
    const response = await request("/api/bootstrap", DB);
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, any>;
    // No POSTHOG_KEY in the test env: analytics is off, but the derived
    // identity is still handed out and never resembles the cookie.
    expect(body.analytics).toMatchObject({ key: null });
    expect(body.analytics.id).toMatch(/^[0-9a-f]{32}$/);
    const reader = get<{ id: string; active_plan_id: string; plan_revision: number }>(
      DB.db,
      "SELECT id, active_plan_id, plan_revision FROM readers",
    );

    expect(body.plan).toMatchObject({ id: "horner", kind: "repeat", status: "active", dayPosition: 0, day: 1 });
    expect(body.planRevision).toBe(1);
    expect(body.profile).toMatchObject({ isNewReader: true, onboarding: null });
    expect(body.readings).toHaveLength(10);
    expect(body.readings[0]).toMatchObject({ listId: 1, planId: "horner", trackId: "gospels" });
    expect(reader).toMatchObject({ active_plan_id: "horner", plan_revision: 1 });
    expect(all(DB.db, "SELECT plan_id, status FROM reader_plans WHERE reader_id = ?", reader.id))
      .toEqual([{ plan_id: "horner", status: "active" }]);
    expect(get(DB.db, `
      SELECT started_on FROM reader_plans WHERE reader_id = ? AND plan_id = 'horner'
    `, reader.id)).toEqual({ started_on: body.date });
    expect(all(DB.db, "SELECT track_id FROM reader_plan_progress WHERE reader_id = ?", reader.id)).toHaveLength(10);
    expect(all(DB.db, "SELECT list_id FROM progress WHERE reader_id = ?", reader.id)).toHaveLength(10);

    const profileResponse = await request("/api/profile", DB, {
      headers: { cookie: `read_the_bible_reader=${reader.id}` },
    });
    expect(profileResponse.status).toBe(200);
    const profileBody = await profileResponse.json() as Record<string, any>;
    expect(profileBody).toMatchObject({ plan: { id: "horner", day: 1 }, planRevision: 1 });
    expect(profileBody.onboarding).toBeNull();
    expect(profileBody.planStates).toMatchObject([
      { id: "horner", state: "active", day: 1 },
      { id: "bible-in-a-year", state: "new", day: null },
      { id: "chronological", state: "new", day: null },
      { id: "ninety-day", state: "new", day: null },
      { id: "life-journal", state: "new", day: null },
      { id: "orthodox-ten-lists", state: "new", day: null },
    ]);
    expect(profileBody.lists).toHaveLength(10);
    expect(profileBody.lists[0]).toMatchObject({
      id: 1, trackId: "gospels", name: "Gospels", position: 0,
    });
  });

  it("pins the visible Horner set in Checklist until the reader explicitly advances", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    expect(body).toMatchObject({
      plan: { id: "horner", pacing: "calendar", controls: { checklist: true } },
      checklist: { pacing: "calendar", set: 1, checked: [], canAdvance: false },
    });
    const firstReferences = (body.readings as Record<string, any>[]).map(({ reference }) => reference);

    let response = await mutation("/api/profile/checklist", DB, {
      planId: "horner", revision: body.planRevision, pacing: "manual",
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body).toMatchObject({
      plan: { pacing: "manual", day: 1, controls: { shiftDays: false, checklist: true } },
      checklist: { pacing: "manual", set: 1, checked: [], canAdvance: false },
      rewindAvailable: 0,
    });
    expect(get(DB.db, `SELECT pacing, day_position, anchor_date FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'`, READER_ID)).toEqual({
      pacing: "manual", day_position: 0, anchor_date: "2026-01-15",
    });

    vi.setSystemTime(new Date("2026-01-18T20:00:00Z"));
    body = await bootstrap(DB);
    expect(body).toMatchObject({ plan: { pacing: "manual", day: 1 }, checklist: { set: 1 } });
    expect((body.readings as Record<string, any>[]).map(({ reference }) => reference)).toEqual(firstReferences);

    response = await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision: body.planRevision,
      requestId: "11111111-1111-4111-8111-111111111111",
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "checklist_incomplete" });

    for (const reading of body.readings as Record<string, any>[]) {
      response = await mutation("/api/profile/checklist/check", DB, {
        planId: "horner", set: 1, trackId: reading.trackId, position: reading.position,
        bookCode: reading.bookCode, chapter: reading.chapter, checked: true,
      });
      expect(response.status).toBe(200);
    }
    body = await bootstrap(DB);
    expect(body.checklist).toMatchObject({ set: 1, canAdvance: true });
    expect(body.checklist.checked).toHaveLength(10);
    const revision = body.planRevision as number;

    response = await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision,
      requestId: "22222222-2222-4222-8222-222222222222",
    });
    expect(response.status).toBe(200);
    const advanced = await response.json() as Record<string, any>;
    expect(advanced).toMatchObject({
      plan: { pacing: "manual", day: 2 },
      checklist: { pacing: "manual", set: 2, checked: [], canAdvance: false },
      planRevision: revision + 1,
    });
    expect((advanced.readings as Record<string, any>[]).map(({ reference }) => reference))
      .not.toEqual(firstReferences);
    expect(all(DB.db, "SELECT * FROM reader_plan_checks WHERE reader_id = ?", READER_ID)).toEqual([]);

    const retry = await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision,
      requestId: "22222222-2222-4222-8222-222222222222",
    });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ idempotent: true, checklist: { set: 2 } });
    const losingConcurrent = await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision,
      requestId: "22222222-2222-4222-8222-333333333333",
    });
    expect(losingConcurrent.status).toBe(409);
    expect(await losingConcurrent.json()).toMatchObject({ code: "stale_plan_state" });
    const reusedForAnotherRevision = await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision: revision + 1,
      requestId: "22222222-2222-4222-8222-222222222222",
    });
    expect(reusedForAnotherRevision.status).toBe(409);
    expect(await reusedForAnotherRevision.json()).toMatchObject({ code: "idempotency_conflict" });
    expect(get(DB.db, `SELECT day_position FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'`, READER_ID)).toEqual({ day_position: 1 });

    response = await mutation("/api/profile/checklist", DB, {
      planId: "horner", revision: revision + 1, pacing: "calendar",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      plan: { pacing: "calendar", day: 2 }, checklist: { pacing: "calendar", set: 2 },
    });
    vi.setSystemTime(new Date("2026-01-19T20:00:00Z"));
    expect(await bootstrap(DB)).toMatchObject({ plan: { pacing: "calendar", day: 3 } });
  });

  it("makes checklist checks idempotent and rejects delayed writes after the set turns", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    body = await (await mutation("/api/profile/checklist", DB, {
      planId: "horner", revision: body.planRevision, pacing: "manual",
    })).json() as Record<string, any>;
    const first = body.readings[0] as Record<string, any>;
    const check = {
      planId: "horner", set: 1, trackId: first.trackId, position: first.position,
      bookCode: first.bookCode, chapter: first.chapter, checked: true,
    };
    expect((await mutation("/api/profile/checklist/check", DB, check)).status).toBe(200);
    expect((await mutation("/api/profile/checklist/check", DB, check)).status).toBe(200);
    expect(all(DB.db, "SELECT track_id FROM reader_plan_checks WHERE reader_id = ?", READER_ID))
      .toEqual([{ track_id: first.trackId }]);
    expect(get(DB.db, "SELECT plan_revision FROM readers WHERE id = ?", READER_ID))
      .toEqual({ plan_revision: body.planRevision });

    for (const reading of (body.readings as Record<string, any>[]).slice(1)) {
      await mutation("/api/profile/checklist/check", DB, {
        planId: "horner", set: 1, trackId: reading.trackId, position: reading.position,
        bookCode: reading.bookCode, chapter: reading.chapter, checked: true,
      });
    }
    const advance = await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision: body.planRevision,
      requestId: "33333333-3333-4333-8333-333333333333",
    });
    expect(advance.status).toBe(200);
    const delayed = await mutation("/api/profile/checklist/check", DB, { ...check, checked: false });
    expect(delayed.status).toBe(409);
    expect(await delayed.json()).toMatchObject({ code: "stale_checklist" });
  });

  it("clears superseded checks and ignores stale same-set rows when advancing", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    body = await (await mutation("/api/profile/checklist", DB, {
      planId: "horner", revision: body.planRevision, pacing: "manual",
    })).json() as Record<string, any>;
    const oldFirst = body.readings[0] as Record<string, any>;
    await mutation("/api/profile/checklist/check", DB, {
      planId: "horner", set: 1, trackId: oldFirst.trackId, position: oldFirst.position,
      bookCode: oldFirst.bookCode, chapter: oldFirst.chapter, checked: true,
    });

    body = await (await mutation("/api/profile/checklist", DB, {
      planId: "horner", revision: body.planRevision, pacing: "calendar",
    })).json() as Record<string, any>;
    const positions = Object.fromEntries((body.readings as Record<string, any>[])
      .map((reading) => [reading.trackId, reading.position + 1]));
    let response = await mutation("/api/profile/positions", DB, {
      planId: "horner", revision: body.planRevision, positions,
    });
    expect(response.status).toBe(200);
    expect(all(DB.db, "SELECT * FROM reader_plan_checks WHERE reader_id = ?", READER_ID)).toEqual([]);

    body = await bootstrap(DB);
    body = await (await mutation("/api/profile/checklist", DB, {
      planId: "horner", revision: body.planRevision, pacing: "manual",
    })).json() as Record<string, any>;
    DB.db.prepare(`INSERT INTO reader_plan_checks
      (reader_id, plan_id, set_position, track_id, position, book_code, chapter)
      VALUES (?, 'horner', 0, ?, ?, ?, ?)`).run(
      READER_ID, oldFirst.trackId, oldFirst.position, oldFirst.bookCode, oldFirst.chapter,
    );
    for (const reading of body.readings as Record<string, any>[]) {
      response = await mutation("/api/profile/checklist/check", DB, {
        planId: "horner", set: 1, trackId: reading.trackId, position: reading.position,
        bookCode: reading.bookCode, chapter: reading.chapter, checked: true,
      });
      expect(response.status).toBe(200);
    }
    expect(all(DB.db, "SELECT track_id FROM reader_plan_checks WHERE reader_id = ?", READER_ID)).toHaveLength(11);
    response = await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision: body.planRevision,
      requestId: "44444444-4444-4444-8444-444444444444",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ checklist: { set: 2, checked: [], canAdvance: false } });
  });

  it("resumes a paused manual checklist without reconstructing its materialized positions", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    body = await (await mutation("/api/profile/checklist", DB, {
      planId: "horner", revision: body.planRevision, pacing: "manual",
    })).json() as Record<string, any>;
    for (const reading of body.readings as Record<string, any>[]) {
      await mutation("/api/profile/checklist/check", DB, {
        planId: "horner", set: 1, trackId: reading.trackId, position: reading.position,
        bookCode: reading.bookCode, chapter: reading.chapter, checked: true,
      });
    }
    body = await (await mutation("/api/profile/checklist/advance", DB, {
      planId: "horner", revision: body.planRevision,
      requestId: "55555555-5555-4555-8555-555555555555",
    })).json() as Record<string, any>;
    const setTwoReferences = (body.readings as Record<string, any>[]).map(({ reference }) => reference);
    const first = body.readings[0] as Record<string, any>;
    await mutation("/api/profile/checklist/check", DB, {
      planId: "horner", set: 2, trackId: first.trackId, position: first.position,
      bookCode: first.bookCode, chapter: first.chapter, checked: true,
    });

    let response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    const switched = await response.json() as Record<string, any>;
    response = await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: "bible-in-a-year", revision: switched.planRevision,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      plan: {
        id: "horner", pacing: "manual", day: 2,
        controls: { shiftDays: false, startingPositions: false, checklist: true },
      },
    });

    body = await bootstrap(DB);
    expect((body.readings as Record<string, any>[]).map(({ reference }) => reference)).toEqual(setTwoReferences);
    expect(body).toMatchObject({
      plan: { pacing: "manual", day: 2 },
      checklist: { pacing: "manual", set: 2, canAdvance: false },
    });
    expect(body.checklist.checked).toHaveLength(1);
  });

  it("boots after 0019→0020 and can start either public plan from clean state", async () => {
    DB.db.close();
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON");
    applySchema(sqlite, 19);
    seedVerses(sqlite);
    const readers = {
      restored: "10000000-0000-4000-8000-000000000001",
      extraTrack: "10000000-0000-4000-8000-000000000002",
      badPosition: "10000000-0000-4000-8000-000000000003",
      badPlanAnchor: "10000000-0000-4000-8000-000000000004",
      badTrackAnchor: "10000000-0000-4000-8000-000000000005",
      badCount: "10000000-0000-4000-8000-000000000006",
      badPlanClock: "10000000-0000-4000-8000-000000000007",
      badPlanShape: "10000000-0000-4000-8000-000000000008",
    } as const;
    const insertReaderState = sqlite.prepare(`
      INSERT INTO readers (id, created_at, translation_preference) VALUES (?, '2025-01-01', 'esv')
    `);
    const insertLegacy = sqlite.prepare(`
      INSERT INTO progress (reader_id, list_id, position, anchor_date, completed_count)
      VALUES (?, ?, 0, '2026-01-10', 0)
    `);
    for (const readerId of Object.values(readers)) {
      insertReaderState.run(readerId);
      for (let listId = 1; listId <= 10; listId += 1) insertLegacy.run(readerId, listId);
      sqlite.prepare("UPDATE reader_plans SET status = 'paused' WHERE reader_id = ? AND plan_id = 'horner'")
        .run(readerId);
      sqlite.prepare(`INSERT INTO reader_plans (reader_id, plan_id, status, started_on)
        VALUES (?, 'gospels', 'active', '2026-01-01')`).run(readerId);
      sqlite.prepare("UPDATE readers SET active_plan_id = 'gospels' WHERE id = ?").run(readerId);
    }
    sqlite.exec(`
      INSERT INTO reader_plan_progress (
        reader_id, plan_id, track_id, position, anchor_date, completed_count
      ) VALUES ('${readers.extraTrack}', 'horner', 'unknown', 0, '2026-01-10', 0);
      UPDATE reader_plan_progress SET position = 89
        WHERE reader_id = '${readers.badPosition}' AND plan_id = 'horner' AND track_id = 'gospels';
      UPDATE reader_plans SET anchor_date = '2999-01-01'
        WHERE reader_id = '${readers.badPlanAnchor}' AND plan_id = 'horner';
      UPDATE reader_plan_progress SET anchor_date = '2999-01-01'
        WHERE reader_id = '${readers.badTrackAnchor}' AND plan_id = 'horner' AND track_id = 'law';
      UPDATE reader_plan_progress SET completed_count = 1.5
        WHERE reader_id = '${readers.badCount}' AND plan_id = 'horner' AND track_id = 'acts';
      UPDATE reader_plans SET day_position = 1.5
        WHERE reader_id = '${readers.badPlanClock}' AND plan_id = 'horner';
      UPDATE reader_plans SET status = 'finished', completed_on = '2026-01-10'
        WHERE reader_id = '${readers.badPlanShape}' AND plan_id = 'horner';
    `);
    const cleanup = readFileSync(join(ROOT, "migrations/0020_remove_retired_reading_plans.sql"), "utf8");
    const checklist = readFileSync(join(ROOT, "migrations/0021_checklist_pacing.sql"), "utf8");
    sqlite.exec(`BEGIN IMMEDIATE;\n${cleanup}\n${checklist}\nCOMMIT;`);
    DB = new SQLiteDatabase(sqlite);

    for (const [shape, readerId] of Object.entries(readers)) {
      const response = await request("/api/bootstrap", DB, {
        headers: { cookie: `read_the_bible_reader=${readerId}` },
      });
      expect(response.status, shape).toBe(200);
      const body = await response.json() as Record<string, any>;
      expect(body, shape).toMatchObject({ plan: null, planRevision: 11, readings: [] });
      expect(all(sqlite, "SELECT plan_id FROM reader_plans WHERE reader_id = ?", readerId)).toEqual([]);

      const changePlan = (payload: Record<string, unknown>): Promise<Response> => request(
        "/api/profile/plan",
        DB,
        {
          method: "PUT",
          headers: {
            cookie: `read_the_bible_reader=${readerId}`,
            origin: ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify(payload),
        },
      );
      let changed = await changePlan({
        planId: "horner", expectedPlanId: null, revision: body.planRevision,
      });
      expect(changed.status, `${shape}: Horner`).toBe(200);
      let changedBody = await changed.json() as Record<string, any>;
      expect(changedBody, shape).toMatchObject({ plan: { id: "horner", day: 1 }, planRevision: 12 });
      expect(all(sqlite, `SELECT position FROM reader_plan_progress
        WHERE reader_id = ? AND plan_id = 'horner'`, readerId)).toEqual(
        Array.from({ length: 10 }, () => ({ position: 0 })),
      );

      changed = await changePlan({
        planId: "bible-in-a-year", expectedPlanId: "horner", revision: changedBody.planRevision,
      });
      expect(changed.status, `${shape}: Bible in a Year`).toBe(200);
      expect(await changed.json(), shape).toMatchObject({
        plan: { id: "bible-in-a-year", day: 1 }, planRevision: 13,
      });
    }
  });

  it("restores a no-email reader without losing its plan or treating it as new", async () => {
    insertReader(DB);
    DB.db.prepare("UPDATE readers SET onboarding = 'completed' WHERE id = ?").run(READER_ID);
    let body = await bootstrap(DB);
    const switched = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(switched.status).toBe(200);

    body = await bootstrap(DB);
    expect(body).toMatchObject({
      plan: { id: "bible-in-a-year", day: 1 },
      profile: { email: null, isNewReader: false, onboarding: "completed" },
    });
    const profileResponse = await request("/api/profile", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(await profileResponse.json()).toMatchObject({
      email: null, onboarding: "completed", plan: { id: "bible-in-a-year", day: 1 },
    });
    const restored = await request(`/r/${READER_ID}`, DB);
    expect(restored.status).toBe(200);
    expect(restored.headers.get("set-cookie")).toContain(`read_the_bible_reader=${READER_ID}`);
  });

  it("saves the shared delivery schedule independently from email settings", async () => {
    insertReader(DB, "bible-in-a-year");
    DB.db.prepare("UPDATE readers SET email = ?, time_zone = ?, delivery_hour = ? WHERE id = ?")
      .run("reader@example.com", "America/Los_Angeles", 5, READER_ID);

    const email = await mutation("/api/profile/email", DB, {
      enabled: true,
      contentPreference: "full",
    });
    expect(email.status).toBe(200);
    expect(get(DB.db, `SELECT emails_enabled, email_content_preference, time_zone, delivery_hour
      FROM readers WHERE id = ?`, READER_ID)).toEqual({
      emails_enabled: 1,
      email_content_preference: "full",
      time_zone: "America/Los_Angeles",
      delivery_hour: 5,
    });

    const legacyEmail = await mutation("/api/profile/email", DB, {
      enabled: true,
      contentPreference: "full",
      timeZone: "Pacific/Kiritimati",
      deliveryHour: 22,
    });
    expect(legacyEmail.status).toBe(200);
    expect(get(DB.db, "SELECT time_zone, delivery_hour FROM readers WHERE id = ?", READER_ID))
      .toEqual({ time_zone: "Pacific/Kiritimati", delivery_hour: 22 });

    const schedule = await mutation("/api/profile/schedule", DB, {
      timeZone: "America/New_York",
      deliveryHour: 7,
    });
    expect(schedule.status).toBe(200);
    expect(get(DB.db, "SELECT time_zone, delivery_hour FROM readers WHERE id = ?", READER_ID))
      .toEqual({ time_zone: "America/New_York", delivery_hour: 7 });
  });

  it("creates the reader and Pacific started_on correction in one retry-safe batch", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    DB.failBatchAt = 1;
    const failed = await request("/api/bootstrap", DB);
    expect(failed.status).toBe(500);
    expect(get(DB.db, "SELECT COUNT(*) AS count FROM readers")).toEqual({ count: 0 });
    expect(get(DB.db, "SELECT COUNT(*) AS count FROM reader_plans")).toEqual({ count: 0 });

    const retried = await request("/api/bootstrap", DB);
    expect(retried.status).toBe(200);
    const body = await retried.json() as Record<string, any>;
    expect(get(DB.db, `
      SELECT rp.started_on, r.plan_write_token
      FROM readers r JOIN reader_plans rp ON rp.reader_id = r.id
      WHERE rp.plan_id = 'horner'
    `)).toEqual({ started_on: body.date, plan_write_token: null });
    logged.mockRestore();
  });

  it("repairs only the known active catalog plan and leaves Horner absent", async () => {
    insertReader(DB, "bible-in-a-year");
    const body = await bootstrap(DB);

    expect(body.plan).toMatchObject({ id: "bible-in-a-year", kind: "finite", day: 1, totalDays: 365 });
    expect(body.readings).toHaveLength(3);
    expect(body.readings[0]).toMatchObject({ planId: "bible-in-a-year", trackId: "canonical", listId: 1 });
    expect(all(DB.db, "SELECT plan_id, status FROM reader_plans WHERE reader_id = ?", READER_ID))
      .toEqual([{ plan_id: "bible-in-a-year", status: "active" }]);
    expect(all(DB.db, "SELECT * FROM progress WHERE reader_id = ?", READER_ID)).toEqual([]);
    expect(all(DB.db, "SELECT plan_id FROM reader_plan_progress WHERE reader_id = ?", READER_ID))
      .toEqual([{ plan_id: "bible-in-a-year" }]);
  });

  it("reconstructs a missing Horner plan row from intact nonuniform legacy clocks", async () => {
    insertReader(DB);
    await bootstrap(DB);
    DB.db.prepare(`
      UPDATE progress SET
        position = CASE list_id WHEN 2 THEN 3 ELSE 0 END,
        anchor_date = CASE
          WHEN list_id = 1 THEN '2026-01-05'
          WHEN list_id = 2 THEN '2026-01-08'
          ELSE '2026-01-03'
        END,
        updated_at = CURRENT_TIMESTAMP
      WHERE reader_id = ?
    `).run(READER_ID);
    // This reproduces a partial migration/repair: the active pointer and old
    // Worker table survive, while the plan row (and FK-cascaded new rows) do not.
    DB.db.prepare(`
      DELETE FROM reader_plans WHERE reader_id = ? AND plan_id = 'horner'
    `).run(READER_ID);
    expect(all(DB.db, `
      SELECT plan_id FROM reader_plan_progress WHERE reader_id = ?
    `, READER_ID)).toEqual([]);

    const body = await bootstrap(DB);
    expect(body).toMatchObject({
      plan: { id: "horner", dayPosition: 7, day: 8 },
      rewindAvailable: 7,
    });
    expect((body.readings as Record<string, any>[]).find(({ trackId }) => trackId === "gospels"))
      .toMatchObject({ position: 10, reference: "Matthew 11" });
    expect((body.readings as Record<string, any>[]).find(({ trackId }) => trackId === "law"))
      .toMatchObject({ position: 10, reference: "Genesis 11" });
    expect(get(DB.db, `
      SELECT status, day_position, anchor_date FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual({ status: "active", day_position: 0, anchor_date: "2026-01-08" });
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'gospels'
    `, READER_ID)).toEqual({ position: 0, anchor_date: "2026-01-05" });
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'law'
    `, READER_ID)).toEqual({ position: 3, anchor_date: "2026-01-08" });
    expect(all(DB.db, `
      SELECT track_id FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toHaveLength(10);
  });

  it("reconstructs a missing non-Horner track from the active plan's effective day", async () => {
    insertReader(DB, "bible-in-a-year");
    DB.db.prepare(`
      INSERT INTO reader_plans (
        reader_id, plan_id, status, started_on, day_position, anchor_date
      ) VALUES (?, 'bible-in-a-year', 'active', '2026-01-01', 7, '2026-01-12')
    `).run(READER_ID);

    const body = await bootstrap(DB);
    expect(body.plan).toMatchObject({ id: "bible-in-a-year", dayPosition: 10, day: 11 });
    expect(body.readings[0]).toMatchObject({
      planId: "bible-in-a-year", trackId: "canonical", position: 10, reference: "Genesis 33",
    });
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year' AND track_id = 'canonical'
    `, READER_ID)).toEqual({ position: 0, anchor_date: "2026-01-05" });
  });

  it("rebuilds null non-Horner plan and track anchors from one canonical day", async () => {
    insertReader(DB, "bible-in-a-year");
    DB.db.prepare(`
      INSERT INTO reader_plans (
        reader_id, plan_id, status, started_on, day_position, anchor_date
      ) VALUES (?, 'bible-in-a-year', 'active', '2026-01-01', 7, NULL)
    `).run(READER_ID);
    DB.db.prepare(`
      INSERT INTO reader_plan_progress (
        reader_id, plan_id, track_id, position, anchor_date
      ) VALUES (?, 'bible-in-a-year', 'canonical', 42, NULL)
    `).run(READER_ID);

    const body = await bootstrap(DB);
    expect(body).toMatchObject({
      plan: { id: "bible-in-a-year", dayPosition: 7, day: 8 }, rewindAvailable: 7,
    });
    expect(body.readings[0]).toMatchObject({ trackId: "canonical", position: 7, reference: "Genesis 23" });
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year' AND track_id = 'canonical'
    `, READER_ID)).toEqual({ position: 0, anchor_date: "2026-01-08" });
  });

  it("rebuilds a valid independent finite track when only the plan anchor is null", async () => {
    insertReader(DB, "bible-in-a-year");
    DB.db.prepare(`
      INSERT INTO reader_plans (
        reader_id, plan_id, status, started_on, day_position, anchor_date
      ) VALUES (?, 'bible-in-a-year', 'active', '2026-01-01', 7, NULL)
    `).run(READER_ID);
    DB.db.prepare(`
      INSERT INTO reader_plan_progress (
        reader_id, plan_id, track_id, position, anchor_date
      ) VALUES (?, 'bible-in-a-year', 'canonical', 20, '2026-01-15')
    `).run(READER_ID);

    const body = await bootstrap(DB);
    expect(body).toMatchObject({
      plan: { id: "bible-in-a-year", dayPosition: 7, day: 8 }, rewindAvailable: 7,
    });
    expect(body.readings[0]).toMatchObject({ trackId: "canonical", position: 7, reference: "Genesis 23" });
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year' AND track_id = 'canonical'
    `, READER_ID)).toEqual({ position: 0, anchor_date: "2026-01-08" });
  });

  it("anchors plan days to the reader's local ISO date across leap and DST boundaries", async () => {
    vi.setSystemTime(new Date("2028-02-29T07:30:00Z")); // Feb 28, 23:30 Pacific
    insertReader(DB, "bible-in-a-year");
    let body = await bootstrap(DB);
    expect(body).toMatchObject({ date: "2028-02-28", plan: { day: 1 } });
    expect(body.readings[0]).toMatchObject({ reference: "Genesis 1", position: 0 });

    vi.setSystemTime(new Date("2028-02-29T08:30:00Z")); // Feb 29, 00:30 Pacific
    body = await bootstrap(DB);
    expect(body).toMatchObject({ date: "2028-02-29", plan: { day: 2 } });
    expect(body.readings[0]).toMatchObject({ reference: "Genesis 4", position: 1 });

    vi.setSystemTime(new Date("2028-03-12T09:30:00Z")); // 01:30 before spring-forward
    const beforeJump = await bootstrap(DB);
    vi.setSystemTime(new Date("2028-03-12T10:30:00Z")); // 03:30 after spring-forward
    const afterJump = await bootstrap(DB);
    expect(afterJump.date).toBe(beforeJump.date);
    expect(afterJump.plan.day).toBe(beforeJump.plan.day);
    expect(afterJump.readings[0].position).toBe(beforeJump.readings[0].position);
  });

  it("rebases a thawed Horner Day 412 clock when a timezone change crosses local dates", async () => {
    vi.setSystemTime(new Date("2026-01-01T10:30:00Z"));
    insertReader(DB);
    let body = await bootstrap(DB);
    const today = body.date as string;
    const day412 = HORNER_PLAN.tracks.map((track) => selectTrackEntry(track, 0, 411));
    for (const [index, track] of HORNER_PLAN.tracks.entries()) {
      const selected = day412[index];
      if (selected.status !== "active") throw new Error("Horner unexpectedly completed");
      DB.db.prepare(`
        UPDATE progress SET position = ?, anchor_date = ?
        WHERE reader_id = ? AND list_id = ?
      `).run(selected.position, today, READER_ID, track.legacyListId);
    }
    DB.db.prepare(`
      UPDATE reader_plans SET day_position = 411, anchor_date = ?
      WHERE reader_id = ? AND plan_id = 'horner'
    `).run(today, READER_ID);
    body = await bootstrap(DB);
    let response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    response = await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: "bible-in-a-year", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body).toMatchObject({ date: "2026-01-01", plan: { day: 412 } });
    body = await bootstrap(DB);
    expect(body).toMatchObject({ date: "2026-01-01", plan: { day: 412 }, rewindAvailable: 411 });

    response = await mutation("/api/profile/schedule", DB, {
      timeZone: "Pacific/Kiritimati",
      deliveryHour: 7,
    });
    expect(response.status).toBe(200);
    let after = await bootstrap(DB);
    expect(after).toMatchObject({ date: "2026-01-02", plan: { day: 412 }, rewindAvailable: 411 });
    for (const reading of after.readings as Record<string, any>[]) {
      const index = HORNER_PLAN.tracks.findIndex(({ id }) => id === reading.trackId);
      expect(reading.position).toBe((day412[index] as { position: number }).position);
    }
    expect(get(DB.db, `
      SELECT day_position, anchor_date FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual({ day_position: 411, anchor_date: "2026-01-02" });

    response = await mutation("/api/profile/schedule", DB, {
      timeZone: "Etc/GMT+12",
      deliveryHour: 7,
    });
    expect(response.status).toBe(200);
    after = await bootstrap(DB);
    expect(after).toMatchObject({ date: "2025-12-31", plan: { day: 412 }, rewindAvailable: 411 });
    expect(get(DB.db, `
      SELECT day_position, anchor_date FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual({ day_position: 411, anchor_date: "2025-12-31" });
  });

  it("freezes Horner day 412, leaves it dormant for 47 days, and resumes day 412/tomorrow 413", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    const today = body.date as string;
    const hornerStartedOn = get<{ started_on: string }>(DB.db, `
      SELECT started_on FROM reader_plans WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID).started_on;
    const day412 = HORNER_PLAN.tracks.map((track) => selectTrackEntry(track, 0, 411));
    for (const [index, track] of HORNER_PLAN.tracks.entries()) {
      const selection = day412[index];
      if (selection.status !== "active") throw new Error("Horner unexpectedly completed");
      DB.db.prepare(
        "UPDATE reader_plan_progress SET position = ?, anchor_date = ? WHERE reader_id = ? AND plan_id = 'horner' AND track_id = ?",
      ).run(selection.position, today, READER_ID, track.id);
      DB.db.prepare(
        "UPDATE progress SET position = ?, anchor_date = ? WHERE reader_id = ? AND list_id = ?",
      ).run(selection.position, today, READER_ID, track.legacyListId);
    }
    DB.db.prepare(
      "UPDATE reader_plans SET day_position = 411, anchor_date = ? WHERE reader_id = ? AND plan_id = 'horner'",
    ).run(today, READER_ID);
    // Legacy progress writes advance the OCC revision. Refresh the same
    // primary snapshot a real client would hold before requesting a switch.
    body = await bootstrap(DB);
    expect(body.plan).toMatchObject({ id: "horner", day: 412, dayPosition: 411 });

    let response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body.plan).toMatchObject({ id: "bible-in-a-year", day: 1, dayPosition: 0 });
    expect(get(DB.db, `
      SELECT started_on, anchor_date FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `, READER_ID)).toEqual({ started_on: today, anchor_date: today });
    const frozenHorner = all<{ track_id: string; position: number; anchor_date: string }>(DB.db, `
      SELECT track_id, position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' ORDER BY track_id
    `, READER_ID);
    expect(get(DB.db, `
      SELECT status, day_position, anchor_date, started_on FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toMatchObject({
      status: "paused", day_position: 411, anchor_date: today, started_on: hornerStartedOn,
    });

    vi.setSystemTime(new Date("2026-03-03T20:00:00Z"));
    response = await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: "bible-in-a-year", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body.plan).toMatchObject({ id: "horner", day: 412, dayPosition: 411 });
    expect(all(DB.db, `
      SELECT DISTINCT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual([{ position: 0, anchor_date: "2025-01-16" }]);
    expect(get(DB.db, `
      SELECT status, day_position FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `, READER_ID)).toEqual({ status: "paused", day_position: 47 });

    const bootstrapped = await bootstrap(DB);
    expect(bootstrapped).toMatchObject({
      plan: { id: "horner", day: 412 },
      rewindAvailable: 411,
    });
    const frozenByTrack = new Map(frozenHorner.map((row) => [row.track_id, row.position]));
    for (const reading of bootstrapped.readings as Record<string, any>[]) {
      expect(reading.position).toBe(frozenByTrack.get(reading.trackId));
    }
    const tomorrow = addDays(bootstrapped.date, 1);
    const tomorrowResponse = await request(`/api/readings?date=${tomorrow}`, DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    const tomorrowBody = await tomorrowResponse.json() as Record<string, any>;
    expect(tomorrowBody.plan).toMatchObject({ id: "horner", day: 413 });

    response = await mutation("/api/profile/progress", DB, {
      planId: "horner", revision: bootstrapped.planRevision, days: -1,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body).toMatchObject({
      plan: { id: "horner", dayPosition: 410, day: 411 },
      rewindAvailable: 410,
    });

    response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      plan: { id: "bible-in-a-year", dayPosition: 47, day: 48 },
    });
  });

  it("keeps finite position/day clocks coherent, bounds Day 1…N, and explicitly finishes", async () => {
    insertReader(DB, "bible-in-a-year");
    let body = await bootstrap(DB);
    expect(body.plan).toMatchObject({ id: "bible-in-a-year", dayPosition: 0, day: 1 });
    expect(body.readings[0]).toMatchObject({ trackId: "canonical", position: 0, reference: "Genesis 1" });
    let response = await mutation("/api/profile/positions", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, positions: { canonical: 5 },
      controls: { startingPositions: true },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "plan_control_unavailable",
      details: { planId: "bible-in-a-year", control: "startingPositions" },
    });
    body = await bootstrap(DB);
    expect(body).toMatchObject({
      plan: {
        id: "bible-in-a-year", dayPosition: 0, day: 1,
        controls: { shiftDays: true, startingPositions: false, restart: true },
      },
      rewindAvailable: 0,
    });
    expect(body.readings[0]).toMatchObject({ trackId: "canonical", position: 0, reference: "Genesis 1" });

    response = await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 364,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body.plan).toMatchObject({ id: "bible-in-a-year", dayPosition: 364, day: 365, status: "active" });
    expect(body.readings.map(({ reference }: { reference: string }) => reference))
      .toEqual(["Revelation 19", "Revelation 20", "Revelation 21", "Revelation 22"]);

    response = await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 1,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "plan_boundary" });
    let unchanged = await bootstrap(DB);
    expect(unchanged.plan).toMatchObject({ dayPosition: 364, day: 365 });

    response = await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: unchanged.planRevision, days: -364,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body.plan).toMatchObject({ dayPosition: 0, day: 1 });
    expect(body.readings[0]).toMatchObject({ position: 0, reference: "Genesis 1" });
    response = await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: -1,
    });
    expect(response.status).toBe(400);

    response = await mutation("/api/profile/positions", DB, { positions: [0] });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "plan_control_unavailable",
      details: { planId: "bible-in-a-year", control: "startingPositions" },
    });

    vi.setSystemTime(new Date("2027-01-15T20:00:00Z"));
    body = await bootstrap(DB);
    expect(body).toMatchObject({ plan: { id: "bible-in-a-year", status: "complete" }, readings: [] });
    expect(get(DB.db, "SELECT active_plan_id FROM readers WHERE id = ?", READER_ID))
      .toEqual({ active_plan_id: "bible-in-a-year" });
    response = await mutation("/api/profile/plan", DB, {
      planId: null, expectedPlanId: "bible-in-a-year", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ plan: null });
    body = await bootstrap(DB);
    expect(body).toMatchObject({ plan: null, readings: [], rewindAvailable: 0 });
    const profileResponse = await request("/api/profile", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(profileResponse.status).toBe(200);
    expect(await profileResponse.json()).toMatchObject({
      plan: null,
      planRevision: body.planRevision,
      lists: [],
      planStates: [
        { id: "horner", state: "new", day: null, completedOn: null },
        { id: "bible-in-a-year", state: "finished", day: 365, completedOn: body.date },
        { id: "chronological", state: "new", day: null, completedOn: null },
        { id: "ninety-day", state: "new", day: null, completedOn: null },
        { id: "life-journal", state: "new", day: null, completedOn: null },
        { id: "orthodox-ten-lists", state: "new", day: null, completedOn: null },
      ],
    });
    expect(get(DB.db, "SELECT active_plan_id FROM readers WHERE id = ?", READER_ID))
      .toEqual({ active_plan_id: null });
    expect(get(DB.db, `
      SELECT status, completed_on FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `, READER_ID)).toMatchObject({ status: "finished", completed_on: body.date });

    const preference = await mutation("/api/profile/preferences", DB, { fontPreference: "lexend" });
    expect(preference.status).toBe(200);
    expect(get(DB.db, "SELECT active_plan_id FROM readers WHERE id = ?", READER_ID))
      .toEqual({ active_plan_id: null });

    response = await mutation("/api/profile/plan", DB, {
      planId: "psalms", expectedPlanId: null, revision: body.planRevision,
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "unknown_plan", details: { planId: "psalms" } });
    response = await mutation("/api/profile/plan", DB, {
      planId: "gospels", expectedPlanId: null, revision: body.planRevision,
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "unknown_plan", details: { planId: "gospels" } });
  });

  it("switches through every added plan and serves its first chapter-based reading day", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    let currentPlanId = "horner";
    const cases = [
      {
        id: "chronological",
        totalDays: 365,
        references: ["Genesis 1", "Genesis 2", "Genesis 3"],
      },
      {
        id: "ninety-day",
        totalDays: 88,
        references: Array.from({ length: 16 }, (_, index) => `Genesis ${index + 1}`),
      },
      {
        id: "life-journal",
        totalDays: 365,
        references: ["Genesis 1", "Genesis 2", "Luke 1"],
      },
    ];

    for (const plan of cases) {
      const response = await mutation("/api/profile/plan", DB, {
        planId: plan.id,
        expectedPlanId: currentPlanId,
        revision: body.planRevision,
      });
      expect(response.status).toBe(200);
      const switched = await response.json() as Record<string, any>;
      expect(switched.plan).toMatchObject({
        id: plan.id,
        kind: "finite",
        totalDays: plan.totalDays,
        dayPosition: 0,
        day: 1,
        controls: { shiftDays: true, startingPositions: false, restart: true },
      });
      body = await bootstrap(DB);
      expect(body.readings.map(({ reference }: { reference: string }) => reference)).toEqual(plan.references);
      const profileResponse = await request("/api/profile", DB, {
        headers: { cookie: `read_the_bible_reader=${READER_ID}` },
      });
      expect(profileResponse.status).toBe(200);
      const profile = await profileResponse.json() as Record<string, any>;
      expect(profile.lists).toHaveLength(1);
      expect(profile.lists[0].options).toEqual([]);
      expect(get(DB.db, "SELECT active_plan_id FROM readers WHERE id = ?", READER_ID))
        .toEqual({ active_plan_id: plan.id });
      currentPlanId = plan.id;
    }
  });

  it("uses revision CAS so concurrent switches, write-vs-switch, and ABA stale requests lose cleanly", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    const originalRevision = body.planRevision as number;
    const first = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: originalRevision,
    });
    expect(first.status).toBe(200);
    const losingConcurrent = await mutation("/api/profile/plan", DB, {
      planId: null, expectedPlanId: "horner", revision: originalRevision,
    });
    expect(losingConcurrent.status).toBe(409);
    expect(await losingConcurrent.json()).toMatchObject({ code: "stale_plan_state" });

    body = await first.json() as Record<string, any>;
    const write = await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 1,
    });
    expect(write.status).toBe(200);
    const switchLoses = await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: "bible-in-a-year", revision: body.planRevision,
    });
    expect(switchLoses.status).toBe(409);

    body = await bootstrap(DB);
    const back = await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: "bible-in-a-year", revision: body.planRevision,
    });
    expect(back.status).toBe(200);
    const staleAfterAba = await mutation("/api/profile/plan", DB, {
      planId: null, expectedPlanId: "horner", revision: originalRevision,
    });
    expect(staleAfterAba.status).toBe(409);
    expect(all(DB.db, "SELECT plan_id FROM reader_plans WHERE reader_id = ? AND status = 'active'", READER_ID))
      .toEqual([{ plan_id: "horner" }]);
  });

  it("rolls back an injected mid-switch SQL failure and makes a committed retry idempotent", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    insertReader(DB);
    const body = await bootstrap(DB);
    const before = planStateSnapshot(DB);
    DB.failSqlContaining = "INSERT INTO reader_plan_progress";
    let response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(500);
    expect(planStateSnapshot(DB)).toEqual(before);

    response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    const committed = planStateSnapshot(DB);
    const retry = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ ok: true, idempotent: true, plan: { id: "bible-in-a-year" } });
    expect(planStateSnapshot(DB)).toEqual(committed);
    expect(all(DB.db, "SELECT plan_id FROM reader_plans WHERE reader_id = ? AND status = 'active'", READER_ID))
      .toEqual([{ plan_id: "bible-in-a-year" }]);
    logged.mockRestore();
  });

  it("mirrors rollback-Worker Horner writes only while Horner is active", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    const positions = Object.fromEntries(TRACK_IDS.map((trackId, index) => [trackId, index + 1]));
    let response = await mutation("/api/profile/positions", DB, {
      planId: "horner", revision: body.planRevision, positions,
    });
    expect(response.status).toBe(200);
    expect(all(DB.db, `
      SELECT list_id, position FROM progress WHERE reader_id = ? ORDER BY list_id
    `, READER_ID)).toEqual(TRACK_IDS.map((_, index) => ({ list_id: index + 1, position: index + 1 })));
    expect(all(DB.db, `
      SELECT track_id, position FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' ORDER BY track_id
    `, READER_ID).map(({ track_id, position }) => [track_id, position]).sort())
      .toEqual(TRACK_IDS.map((trackId, index) => [trackId, index + 1]).sort());

    body = await bootstrap(DB);
    response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    const switched = await response.json() as Record<string, any>;
    const frozen = get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'gospels'
    `, READER_ID);
    DB.db.prepare(
      "UPDATE progress SET position = 44, anchor_date = '2025-01-01' WHERE reader_id = ? AND list_id = 1",
    ).run(READER_ID);
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'gospels'
    `, READER_ID)).toEqual(frozen);

    response = await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: "bible-in-a-year", revision: switched.planRevision,
    });
    expect(response.status).toBe(200);
    const resumedRevision = get<{ plan_revision: number }>(
      DB.db,
      "SELECT plan_revision FROM readers WHERE id = ?",
      READER_ID,
    ).plan_revision;
    DB.db.prepare(`
      UPDATE progress SET position = 55, anchor_date = '2026-01-15'
      WHERE reader_id = ? AND list_id = 1
    `).run(READER_ID);
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'gospels'
    `, READER_ID)).toEqual({ position: 55, anchor_date: "2026-01-15" });
    expect(get(DB.db, "SELECT plan_revision FROM readers WHERE id = ?", READER_ID))
      .toEqual({ plan_revision: resumedRevision + 1 });
    const afterRollbackWrite = await bootstrap(DB);
    expect((afterRollbackWrite.readings as Record<string, any>[]).find(({ trackId }) => trackId === "gospels"))
      .toMatchObject({ position: 55 });
    expect((await mutation("/api/profile/positions", DB, {
      positions: TRACK_IDS.map(() => 0),
    })).status).toBe(409);
    expect((await mutation("/api/profile/progress", DB, { days: 1 })).status).toBe(409);
  });

  it("canonicalizes the plan clock after an old Worker advances thawed Horner Day 412", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    const today = body.date as string;
    const day412 = HORNER_PLAN.tracks.map((track) => selectTrackEntry(track, 0, 411));
    for (const [index, track] of HORNER_PLAN.tracks.entries()) {
      const selected = day412[index];
      if (selected.status !== "active") throw new Error("Horner unexpectedly completed");
      DB.db.prepare(`
        UPDATE progress SET position = ?, anchor_date = ?
        WHERE reader_id = ? AND list_id = ?
      `).run(selected.position, today, READER_ID, track.legacyListId);
    }
    DB.db.prepare(`
      UPDATE reader_plans SET day_position = 411, anchor_date = ?
      WHERE reader_id = ? AND plan_id = 'horner'
    `).run(today, READER_ID);
    body = await bootstrap(DB);

    let response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    response = await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: "bible-in-a-year", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(body).toMatchObject({ plan: { id: "horner", day: 412 } });
    body = await bootstrap(DB);
    expect(body).toMatchObject({ plan: { id: "horner", day: 412 }, rewindAvailable: 411 });

    const originAnchor = get<{ anchor_date: string }>(DB.db, `
      SELECT anchor_date FROM progress
      WHERE reader_id = ? AND list_id = 1
    `, READER_ID).anchor_date;
    DB.db.prepare(`
      UPDATE progress SET anchor_date = date(anchor_date, '-1 day'),
        updated_at = CURRENT_TIMESTAMP
      WHERE reader_id = ?
    `).run(READER_ID);
    const advancedAnchor = addDays(originAnchor, -1);
    expect(get(DB.db, `
      SELECT day_position, anchor_date FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual({ day_position: 0, anchor_date: advancedAnchor });
    expect(all(DB.db, `
      SELECT DISTINCT position, anchor_date FROM progress WHERE reader_id = ?
    `, READER_ID)).toEqual([{ position: 0, anchor_date: advancedAnchor }]);
    expect(all(DB.db, `
      SELECT DISTINCT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual([{ position: 0, anchor_date: advancedAnchor }]);

    const advanced = await bootstrap(DB);
    expect(advanced).toMatchObject({
      plan: { id: "horner", dayPosition: 412, day: 413 },
      rewindAvailable: 412,
    });
    for (const reading of advanced.readings as Record<string, any>[]) {
      const track = HORNER_PLAN.tracks.find(({ id }) => id === reading.trackId)!;
      const selected = selectTrackEntry(track, 0, 412);
      if (selected.status !== "active") throw new Error("Horner unexpectedly completed");
      expect(reading.position).toBe(selected.position);
    }
  });

  it("shifts Horner's plan and track clocks exactly once in either direction", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    let response = await mutation("/api/profile/progress", DB, {
      planId: "horner", revision: body.planRevision, days: 3,
    });
    expect(response.status).toBe(200);
    body = await response.json() as Record<string, any>;
    expect(get(DB.db, `
      SELECT day_position, anchor_date FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual({ day_position: 3, anchor_date: "2026-01-15" });
    expect(all(DB.db, `
      SELECT DISTINCT anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual([{ anchor_date: "2026-01-12" }]);
    expect(all(DB.db, `
      SELECT DISTINCT anchor_date FROM progress WHERE reader_id = ?
    `, READER_ID)).toEqual([{ anchor_date: "2026-01-12" }]);

    response = await mutation("/api/profile/progress", DB, {
      planId: "horner", revision: body.planRevision, days: -2,
    });
    expect(response.status).toBe(200);
    expect(get(DB.db, `
      SELECT day_position, anchor_date FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual({ day_position: 1, anchor_date: "2026-01-15" });
    expect(all(DB.db, `
      SELECT DISTINCT anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner'
    `, READER_ID)).toEqual([{ anchor_date: "2026-01-14" }]);
  });

  it("makes every switch write a no-op after a snapshot-interleaved legacy update", async () => {
    insertReader(DB);
    const body = await bootstrap(DB);
    const beforeRevision = body.planRevision as number;
    DB.beforeBatchIn = 3; // reader snapshot, target preflight, then token-acquisition batch
    DB.beforeBatch = () => {
      DB.db.prepare(`
        UPDATE progress SET position = 12, anchor_date = '2026-01-10'
        WHERE reader_id = ? AND list_id = 1
      `).run(READER_ID);
    };

    const response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: beforeRevision,
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "stale_plan_state" });
    expect(DB.batchChanges.at(-1)?.every((changes) => changes === 0)).toBe(true);
    expect(get(DB.db, `
      SELECT active_plan_id, plan_revision, plan_write_token
      FROM readers WHERE id = ?
    `, READER_ID)).toEqual({
      active_plan_id: "horner", plan_revision: beforeRevision + 1, plan_write_token: null,
    });
    expect(get(DB.db, `
      SELECT position, anchor_date FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'gospels'
    `, READER_ID)).toEqual({ position: 12, anchor_date: "2026-01-10" });
    expect(all(DB.db, "SELECT plan_id FROM reader_plans WHERE reader_id = ? AND status = 'active'", READER_ID))
      .toEqual([{ plan_id: "horner" }]);
    expect(all(DB.db, "SELECT plan_id FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'", READER_ID))
      .toEqual([]);
  });

  it("makes every switch write a no-op after a snapshot-interleaved legacy delete", async () => {
    insertReader(DB);
    const body = await bootstrap(DB);
    const beforeRevision = body.planRevision as number;
    DB.beforeBatchIn = 3;
    DB.beforeBatch = () => {
      DB.db.prepare("DELETE FROM progress WHERE reader_id = ? AND list_id = 1").run(READER_ID);
    };

    const response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: beforeRevision,
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "stale_plan_state" });
    expect(DB.batchChanges.at(-1)?.every((changes) => changes === 0)).toBe(true);
    expect(get(DB.db, `
      SELECT active_plan_id, plan_revision, plan_write_token
      FROM readers WHERE id = ?
    `, READER_ID)).toEqual({
      active_plan_id: "horner", plan_revision: beforeRevision + 1, plan_write_token: null,
    });
    expect(all(DB.db, "SELECT * FROM progress WHERE reader_id = ? AND list_id = 1", READER_ID)).toEqual([]);
    expect(all(DB.db, `
      SELECT * FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'gospels'
    `, READER_ID)).toEqual([]);
    expect(all(DB.db, "SELECT plan_id FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'", READER_ID))
      .toEqual([]);
  });

  it("advances the authoritative non-Horner plan through the preview debug route", async () => {
    insertReader(DB, "bible-in-a-year");
    const before = await bootstrap(DB);
    expect(before.plan).toMatchObject({ day: 1 });
    const response = await worker.fetch(new Request(`${ORIGIN}/api/debug/advance-day`, {
      method: "POST",
      headers: {
        cookie: `read_the_bible_reader=${READER_ID}`,
        origin: ORIGIN,
      },
    }), { ...env(DB), DEBUG_TOOLS: "1" } as never, {} as never);
    expect(response.status).toBe(200);
    const after = await bootstrap(DB);
    expect(after.plan).toMatchObject({ id: "bible-in-a-year", dayPosition: 1, day: 2 });
    expect(after.readings[0]).toMatchObject({ position: 1, reference: "Genesis 4" });
  });

  it("rejects malformed known dormant plan rows while omitting unknown retired plans", async () => {
    insertReader(DB);
    await bootstrap(DB);
    DB.db.exec("PRAGMA ignore_check_constraints = ON");
    DB.db.prepare(`
      INSERT INTO reader_plans (
        reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on
      ) VALUES (?, 'retired-plan', 'corrupt', '2026-01-15', -9, NULL, NULL)
    `).run(READER_ID);
    let response = await request("/api/profile", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(response.status).toBe(200);
    expect((await response.json() as Record<string, any>).planStates).toHaveLength(6);

    DB.db.prepare(`
      INSERT INTO reader_plans (
        reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on
      ) VALUES (?, 'bible-in-a-year', 'paused', '2026-01-15', 2, '2026-01-15', NULL)
    `).run(READER_ID);
    const malformedRows = [
      "status = 'paused', day_position = -2, anchor_date = '2026-01-15', completed_on = NULL",
      "status = 'paused', day_position = 1.5, anchor_date = '2026-01-15', completed_on = NULL",
      "status = 'paused', day_position = 2, anchor_date = NULL, completed_on = NULL",
      "status = 'finished', day_position = 364, anchor_date = '2026-01-15', completed_on = NULL",
      "status = 'finished', day_position = 363, anchor_date = '2026-01-15', completed_on = '2026-01-15'",
      "status = 'corrupt', day_position = 2, anchor_date = '2026-01-15', completed_on = NULL",
    ];
    for (const update of malformedRows) {
      DB.db.exec(`UPDATE reader_plans SET ${update} WHERE reader_id = '${READER_ID}' AND plan_id = 'bible-in-a-year'`);
      response = await request("/api/profile", DB, {
        headers: { cookie: `read_the_bible_reader=${READER_ID}` },
      });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        code: "malformed_progress",
        details: { planId: "bible-in-a-year" },
      });
    }
  });

  it("returns the committed switch without a fallible post-commit D1 refresh", async () => {
    insertReader(DB);
    const before = await bootstrap(DB);
    const callsBefore = DB.batchCalls;
    const response = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: before.planRevision,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      plan: { id: "bible-in-a-year", day: 1 },
      planRevision: before.planRevision + 1,
    });
    expect(DB.batchCalls - callsBefore).toBe(3);
    expect(get(DB.db, "SELECT active_plan_id, plan_revision FROM readers WHERE id = ?", READER_ID))
      .toEqual({ active_plan_id: "bible-in-a-year", plan_revision: before.planRevision + 1 });
  });

  it("rejects future plan and track anchors instead of clamping them to today", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    DB.db.prepare(`
      UPDATE reader_plans SET anchor_date = '2099-01-01'
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `).run(READER_ID);
    let response = await request("/api/bootstrap", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "malformed_progress" });

    DB.db.prepare(`
      UPDATE reader_plans SET anchor_date = '2026-01-15'
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `).run(READER_ID);
    DB.db.prepare(`
      UPDATE reader_plan_progress SET anchor_date = '2099-01-01'
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year' AND track_id = 'canonical'
    `).run(READER_ID);
    response = await request("/api/bootstrap", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "malformed_progress" });
  });

  it("returns structured 400/403/404/409 errors and does not guess corrupt stored status", async () => {
    insertReader(DB);
    let body = await bootstrap(DB);
    expect((await mutation("/api/profile/plan", DB, {
      planId: "unknown", expectedPlanId: "horner", revision: body.planRevision,
    })).status).toBe(404);
    expect((await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: -1,
    })).status).toBe(400);
    const crossOrigin = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    }, "https://evil.example");
    expect(crossOrigin.status).toBe(403);
    expect(await crossOrigin.json()).toMatchObject({ code: "cross_origin" });
    expect((await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "unknown-plan", revision: body.planRevision,
    })).status).toBe(409);

    DB.db.prepare(`
      INSERT INTO reader_plans (
        reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on
      ) VALUES (?, 'bible-in-a-year', 'finished', '2025-01-01', 364, '2025-03-30', '2025-03-30')
    `).run(READER_ID);
    const finished = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(finished.status).toBe(409);
    expect(await finished.json()).toMatchObject({ code: "plan_already_finished" });

    DB.db.exec("PRAGMA foreign_keys = OFF");
    DB.db.prepare(
      "UPDATE reader_plans SET status = 'paused' WHERE reader_id = ? AND plan_id = 'horner'",
    ).run(READER_ID);
    const corrupt = await request("/api/bootstrap", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(corrupt.status).toBe(409);
    expect(await corrupt.json()).toMatchObject({ code: "inconsistent_plan_state" });
    expect(get(DB.db, "SELECT status FROM reader_plans WHERE reader_id = ? AND plan_id = 'horner'", READER_ID))
      .toEqual({ status: "paused" });

    DB.db.prepare("UPDATE reader_plans SET status = 'active' WHERE reader_id = ? AND plan_id = 'horner'")
      .run(READER_ID);
    DB.db.prepare("UPDATE readers SET active_plan_id = 'retired-plan' WHERE id = ?").run(READER_ID);
    const unknownStored = await request("/api/bootstrap", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(unknownStored.status).toBe(409);
    expect(await unknownStored.json()).toMatchObject({ code: "unknown_active_plan" });

    DB.db.prepare("UPDATE readers SET active_plan_id = 'horner' WHERE id = ?").run(READER_ID);
    DB.db.prepare(`
      UPDATE reader_plan_progress SET position = 999
      WHERE reader_id = ? AND plan_id = 'horner' AND track_id = 'gospels'
    `).run(READER_ID);
    const malformed = await request("/api/bootstrap", DB, {
      headers: { cookie: `read_the_bible_reader=${READER_ID}` },
    });
    expect(malformed.status).toBe(409);
    expect(await malformed.json()).toMatchObject({ code: "malformed_progress" });
  });

  it("exposes startedOn and atomically restarts a finite plan with OCC and retry semantics", async () => {
    insertReader(DB, "bible-in-a-year");
    let body = await bootstrap(DB);
    expect(body.plan.startedOn).toBe(body.date);
    let response = await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 12,
    });
    body = await response.json() as Record<string, any>;
    const restartRevision = body.planRevision;
    const requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    response = await mutation("/api/profile/plan/restart", DB, {
      planId: "bible-in-a-year", revision: restartRevision, requestId,
    });
    expect(response.status).toBe(200);
    const restarted = await response.json() as Record<string, any>;
    expect(restarted).toMatchObject({ plan: { id: "bible-in-a-year", day: 1, startedOn: body.date } });
    expect(get(DB.db, `SELECT started_on, day_position, anchor_date, status FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'`, READER_ID)).toEqual({
      started_on: body.date, day_position: 0, anchor_date: body.date, status: "active",
    });
    expect(all(DB.db, `SELECT position, anchor_date, completed_count FROM reader_plan_progress
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'`, READER_ID)).toEqual([
      { position: 0, anchor_date: body.date, completed_count: 0 },
    ]);
    const retry = await mutation("/api/profile/plan/restart", DB, {
      planId: "bible-in-a-year", revision: restartRevision, requestId,
    });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ idempotent: true, planRevision: restarted.planRevision });
    const stale = await mutation("/api/profile/plan/restart", DB, {
      planId: "bible-in-a-year", revision: Math.max(0, restartRevision - 1),
      requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "stale_plan_state" });
  });

  it("atomically pauses a different active plan while restarting a finished plan", async () => {
    insertReader(DB, "horner");
    let body = await bootstrap(DB);
    body = await (await mutation("/api/profile/progress", DB, {
      planId: "horner", revision: body.planRevision, days: 5,
    })).json() as Record<string, any>;
    body = await (await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    })).json() as Record<string, any>;
    body = await (await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 364,
    })).json() as Record<string, any>;
    body = await (await mutation("/api/profile/plan/finish", DB, {
      planId: "bible-in-a-year", revision: body.planRevision,
      requestId: "12121212-1212-4212-8212-121212121212",
    })).json() as Record<string, any>;
    body = await (await mutation("/api/profile/plan", DB, {
      planId: "horner", expectedPlanId: null, revision: body.planRevision,
    })).json() as Record<string, any>;
    expect(body.plan).toMatchObject({ id: "horner", day: 6 });

    const restartRevision = body.planRevision;
    const requestId = "13131313-1313-4313-8313-131313131313";
    const response = await mutation("/api/profile/plan/restart", DB, {
      planId: "bible-in-a-year", revision: restartRevision, requestId,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      plan: { id: "bible-in-a-year", day: 1 }, planRevision: restartRevision + 1,
    });
    expect(all(DB.db, `SELECT plan_id, status, day_position, completed_on FROM reader_plans
      WHERE reader_id = ? ORDER BY plan_id`, READER_ID)).toEqual([
      { plan_id: "bible-in-a-year", status: "active", day_position: 0, completed_on: null },
      { plan_id: "horner", status: "paused", day_position: 5, completed_on: null },
    ]);
    expect(get(DB.db, `SELECT active_plan_id, plan_revision, plan_switch_epoch, plan_write_token
      FROM readers WHERE id = ?`, READER_ID)).toEqual({
      active_plan_id: "bible-in-a-year", plan_revision: restartRevision + 1,
      plan_switch_epoch: 3, plan_write_token: null,
    });

    const retry = await mutation("/api/profile/plan/restart", DB, {
      planId: "bible-in-a-year", revision: restartRevision, requestId,
    });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ idempotent: true, planRevision: restartRevision + 1 });
  });

  it("bounds shared outgoing materialization when a finite plan has completed", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    vi.setSystemTime(new Date("2027-01-15T20:00:00Z"));
    const body = await bootstrap(DB);
    expect(body.plan).toMatchObject({ id: "bible-in-a-year", status: "complete" });

    const response = await mutation("/api/profile/plan", DB, {
      planId: null, expectedPlanId: "bible-in-a-year", revision: body.planRevision,
    });
    expect(response.status).toBe(200);
    expect(get(DB.db, `SELECT status, day_position, completed_on FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'`, READER_ID)).toEqual({
      status: "finished", day_position: 364, completed_on: body.date,
    });
  });

  it.each(["gospels", "psalms"])("does not resolve retired plan %s on restart", async (retiredPlanId) => {
    insertReader(DB);
    const body = await bootstrap(DB);
    const before = planStateSnapshot(DB);
    const response = await mutation("/api/profile/plan/restart", DB, {
      planId: retiredPlanId,
      revision: body.planRevision,
      requestId: "71717171-7171-4717-8717-717171717171",
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      code: "unknown_plan", details: { planId: retiredPlanId },
    });
    expect(planStateSnapshot(DB)).toEqual(before);
    expect(all(DB.db, "SELECT * FROM plan_restart_receipts WHERE reader_id = ?", READER_ID)).toEqual([]);
  });

  it("does not let request capabilities enable restart for Horner", async () => {
    insertReader(DB, "horner");
    const body = await bootstrap(DB);
    const before = planStateSnapshot(DB);
    const response = await mutation("/api/profile/plan/restart", DB, {
      planId: "horner",
      revision: body.planRevision,
      requestId: "81818181-8181-4818-8818-818181818181",
      controls: { restart: true },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "plan_control_unavailable",
      details: { planId: "horner", control: "restart" },
    });
    expect(planStateSnapshot(DB)).toEqual(before);
    expect(all(DB.db, "SELECT * FROM plan_restart_receipts WHERE reader_id = ?", READER_ID)).toEqual([]);
  });

  it("returns a committed restart receipt before enforcing the current plan capability", async () => {
    insertReader(DB, "horner");
    const body = await bootstrap(DB);
    const requestId = "91919191-9191-4919-8919-919191919191";
    DB.db.prepare(`
      INSERT INTO plan_restart_receipts (
        reader_id, request_id, plan_id, expected_revision, resulting_revision, committed_on
      ) VALUES (?, ?, 'horner', ?, ?, ?)
    `).run(READER_ID, requestId, body.planRevision, body.planRevision + 1, body.date);
    const before = planStateSnapshot(DB);

    const response = await mutation("/api/profile/plan/restart", DB, {
      planId: "horner", revision: body.planRevision, requestId,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      idempotent: true,
      date: body.date,
      planRevision: body.planRevision + 1,
    });
    expect(planStateSnapshot(DB)).toEqual(before);
  });

  it("finishes only the authoritative final day and makes retries and competing IDs converge", async () => {
    insertReader(DB, "bible-in-a-year");
    let body = await bootstrap(DB);
    let response = await mutation("/api/profile/plan/finish", DB, {
      planId: "bible-in-a-year", revision: body.planRevision,
      requestId: "10101010-1010-4010-8010-101010101010",
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "not_final_day" });
    body = await (await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 364,
    })).json() as Record<string, any>;
    expect(body.plan).toMatchObject({ day: 365, isFinalDay: true });
    const revision = body.planRevision;
    const requestId = "20202020-2020-4020-8020-202020202020";
    response = await mutation("/api/profile/plan/finish", DB, { planId: "bible-in-a-year", revision, requestId });
    expect(response.status).toBe(200);
    const finished = await response.json() as Record<string, any>;
    expect(finished).toMatchObject({ plan: null, planRevision: revision + 1,
      finale: { id: "bible-in-a-year", stats: { days: 365, chapters: 1_189, uniqueBooks: 66 } } });
    const retry = await mutation("/api/profile/plan/finish", DB, { planId: "bible-in-a-year", revision, requestId });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ idempotent: true, planRevision: revision + 1 });
    const competing = await mutation("/api/profile/plan/finish", DB, { planId: "bible-in-a-year", revision,
      requestId: "30303030-3030-4030-8030-303030303030" });
    expect(competing.status).toBe(409);
    expect(all(DB.db, "SELECT request_id FROM plan_finish_receipts WHERE reader_id = ?", READER_ID))
      .toEqual([{ request_id: requestId }]);
    expect(await bootstrap(DB)).toMatchObject({ plan: null, readings: [], finale: { id: "bible-in-a-year" } });
  });

  it("rejects unknown dormant tracks without writes and repairs a missing catalog track on finished restart", async () => {
    insertReader(DB, "bible-in-a-year");
    let body = await bootstrap(DB);
    body = await (await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 364,
    })).json() as Record<string, any>;
    const finish = await mutation("/api/profile/plan/finish", DB, { planId: "bible-in-a-year", revision: body.planRevision,
      requestId: "40404040-4040-4040-8040-404040404040" });
    expect(finish.status).toBe(200);
    body = await finish.json() as Record<string, any>;
    DB.db.prepare(`INSERT INTO reader_plan_progress
      (reader_id, plan_id, track_id, position, anchor_date, completed_count)
      VALUES (?, 'bible-in-a-year', 'unknown-stale-track', 0, ?, 0)`).run(READER_ID, body.date);
    const before = get(DB.db, "SELECT active_plan_id, plan_revision, plan_write_token FROM readers WHERE id = ?", READER_ID);
    let response = await mutation("/api/profile/plan/restart", DB, { planId: "bible-in-a-year", revision: body.planRevision,
      requestId: "50505050-5050-4050-8050-505050505050" });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "malformed_progress", details: { trackId: "unknown-stale-track" } });
    expect(get(DB.db, "SELECT active_plan_id, plan_revision, plan_write_token FROM readers WHERE id = ?", READER_ID)).toEqual(before);
    expect(all(DB.db, "SELECT * FROM plan_restart_receipts WHERE reader_id = ?", READER_ID)).toEqual([]);
    DB.db.prepare("DELETE FROM reader_plan_progress WHERE reader_id = ? AND plan_id = 'bible-in-a-year'").run(READER_ID);
    response = await mutation("/api/profile/plan/restart", DB, { planId: "bible-in-a-year", revision: body.planRevision,
      requestId: "60606060-6060-4060-8060-606060606060" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ plan: { id: "bible-in-a-year", day: 1 } });
    const restarted = await bootstrap(DB);
    expect(restarted.plan).toMatchObject({ id: "bible-in-a-year", day: 1 });
    expect(restarted.readings[0]).toMatchObject({ reference: "Genesis 1" });
  });

  it("does not alias an intervening day shift to a restart retry", async () => {
    insertReader(DB, "bible-in-a-year");
    const body = await bootstrap(DB);
    const response = await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 1,
    });
    expect(response.status).toBe(200);
    const stale = await mutation("/api/profile/plan/restart", DB, {
      planId: "bible-in-a-year", revision: body.planRevision,
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "stale_plan_state" });
    expect(all(DB.db, "SELECT * FROM plan_restart_receipts WHERE reader_id = ?", READER_ID)).toEqual([]);
  });

  it("allows only one of two concurrent restart operation IDs to commit", async () => {
    insertReader(DB, "bible-in-a-year");
    let body = await bootstrap(DB);
    body = await (await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 3,
    })).json() as Record<string, any>;
    const [first, second] = await Promise.all([
      mutation("/api/profile/plan/restart", DB, { planId: "bible-in-a-year", revision: body.planRevision,
        requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }),
      mutation("/api/profile/plan/restart", DB, { planId: "bible-in-a-year", revision: body.planRevision,
        requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(all(DB.db, "SELECT request_id FROM plan_restart_receipts WHERE reader_id = ?", READER_ID)).toHaveLength(1);
  });

  it("rolls back restart state and its receipt when the atomic batch fails", async () => {
    insertReader(DB, "bible-in-a-year");
    let body = await bootstrap(DB);
    body = await (await mutation("/api/profile/progress", DB, {
      planId: "bible-in-a-year", revision: body.planRevision, days: 4,
    })).json() as Record<string, any>;
    DB.failSqlContaining = "INSERT INTO plan_restart_receipts";
    const response = await mutation("/api/profile/plan/restart", DB, {
      planId: "bible-in-a-year", revision: body.planRevision,
      requestId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    });
    expect(response.status).toBe(500);
    expect(get(DB.db, "SELECT plan_revision, plan_write_token FROM readers WHERE id = ?", READER_ID))
      .toEqual({ plan_revision: body.planRevision, plan_write_token: null });
    expect(get(DB.db, `SELECT day_position FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'`, READER_ID))
      .toEqual({ day_position: 4 });
    expect(all(DB.db, "SELECT * FROM plan_restart_receipts WHERE reader_id = ?", READER_ID)).toEqual([]);
  });
});

describe("plan-aware scheduled delivery", () => {
  let DB: SQLiteDatabase;
  let messages: Array<{ to: string; subject: string; text: string; html: string; attachments?: unknown[] }>;
  let emailSend: () => Promise<void>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T20:00:00Z"));
    DB = database();
    messages = [];
    emailSend = async () => undefined;
    vi.mocked(sendPush).mockReset().mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    DB.db.close();
    vi.useRealTimers();
  });

  const enableEmail = (): void => {
    DB.db.prepare(`
      UPDATE readers SET email = 'reader@example.com', emails_enabled = 1,
        delivery_hour = 7, time_zone = 'America/Los_Angeles'
      WHERE id = ?
    `).run(READER_ID);
  };

  const deliver = async (scheduledTime: number): Promise<void> => {
    await worker.scheduled({ scheduledTime } as ScheduledController, {
      ...env(DB),
      EMAIL_FROM: "from@readthebible.nyc",
      APP_URL: "https://readthebible.nyc",
      EMAIL: {
        send: async (message: { to: string; subject: string; text: string; html: string; attachments?: unknown[] }) => {
          messages.push(message);
          await emailSend();
          return { messageId: String(messages.length) };
        },
      },
    } as never);
  };

  const deliverPush = async (scheduledTime: number): Promise<void> => {
    await worker.scheduled({ scheduledTime } as ScheduledController, {
      ...env(DB),
      VAPID_PUBLIC_KEY: "public",
      VAPID_PRIVATE_KEY: "private",
    } as never);
  };

  const gate = (): { entered: Promise<void>; release: () => void; wait: () => Promise<void> } => {
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    return { entered, release, wait: async () => { enter(); await released; } };
  };

  it("keeps repeating Horner delivery and follows a switched finite plan", async () => {
    insertReader(DB);
    await bootstrap(DB);
    enableEmail();
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toContain("Grant Horner’s Ten Lists · Day 1");
    expect(messages[0].text).toContain("Gospels  Matthew 1");

    DB.db.prepare("UPDATE readers SET active_plan_id = 'bible-in-a-year', last_emailed_on = NULL WHERE id = ?").run(READER_ID);
    DB.db.prepare("UPDATE reader_plans SET status = 'paused' WHERE reader_id = ? AND plan_id = 'horner'").run(READER_ID);
    DB.db.prepare(`
      INSERT INTO reader_plans (reader_id, plan_id, status, started_on, day_position, anchor_date)
      VALUES (?, 'bible-in-a-year', 'active', '2026-01-15', 0, '2026-01-15')
    `).run(READER_ID);
    DB.db.prepare(`
      INSERT INTO reader_plan_progress (reader_id, plan_id, track_id, position, anchor_date)
      VALUES (?, 'bible-in-a-year', 'canonical', 0, '2026-01-15')
    `).run(READER_ID);
    await deliver(Date.parse("2026-01-16T16:00:00Z"));
    expect(messages).toHaveLength(2);
    expect(messages[1].text).toContain("Bible in a Year · Day 2 of 365");
    expect(messages[1].text).not.toContain("Today's ten");
  });

  it("delivers the finite final day, then finishes and claims one completion email", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    enableEmail();
    DB.db.prepare(`
      UPDATE reader_plan_progress SET position = 364, anchor_date = '2026-01-15'
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `).run(READER_ID);
    DB.db.prepare(`
      UPDATE reader_plans SET day_position = 364, anchor_date = '2026-01-15'
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `).run(READER_ID);

    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toContain("Day 365 of 365");
    expect(messages[0].text).toContain("Revelation 22");

    await deliver(Date.parse("2026-01-16T16:00:00Z"));
    await deliver(Date.parse("2026-01-16T17:00:00Z"));
    expect(messages).toHaveLength(2);
    expect(messages[1].subject).toBe("You finished Bible in a Year");
    expect(get(DB.db, "SELECT active_plan_id FROM readers WHERE id = ?", READER_ID)).toEqual({ active_plan_id: null });
    expect(get(DB.db, `
      SELECT status, completed_on, completion_notified_on FROM reader_plans
      WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `, READER_ID)).toEqual({ status: "finished", completed_on: "2026-01-16", completion_notified_on: "2026-01-16" });
  });

  it("durably claims email before concurrent cron provider calls", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    enableEmail();
    const blocked = gate();
    emailSend = blocked.wait;

    const first = deliver(Date.parse("2026-01-15T16:00:00Z"));
    await blocked.entered;
    const second = deliver(Date.parse("2026-01-15T16:00:00Z"));
    await vi.waitFor(() => expect(get(DB.db, `
      SELECT COUNT(*) AS count FROM delivery_claims WHERE surface = 'email'
    `)).toEqual({ count: 1 }));
    blocked.release();
    await Promise.all([first, second]);

    expect(messages).toHaveLength(1);
    expect(get(DB.db, `
      SELECT plan_id, status FROM delivery_claims WHERE surface = 'email'
    `)).toEqual({ plan_id: "bible-in-a-year", status: "sent" });
  });

  it("blocks a plan switch from claim through the provider decision", async () => {
    insertReader(DB);
    const body = await bootstrap(DB);
    enableEmail();
    const blocked = gate();
    emailSend = blocked.wait;

    const sending = deliver(Date.parse("2026-01-15T16:00:00Z"));
    await blocked.entered;
    const switched = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(switched.status).toBe(409);
    expect(get(DB.db, "SELECT active_plan_id FROM readers WHERE id = ?", READER_ID))
      .toEqual({ active_plan_id: "horner" });
    blocked.release();
    await sending;
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toContain("Grant Horner’s Ten Lists");
  });

  it("rejects a stale snapshot when a pause lands immediately before its claim", async () => {
    insertReader(DB);
    await bootstrap(DB);
    enableEmail();
    DB.beforeRunContaining = "INSERT INTO delivery_claims";
    DB.beforeRun = () => {
      DB.db.prepare("UPDATE reader_plans SET status = 'paused' WHERE reader_id = ? AND plan_id = 'horner'").run(READER_ID);
      DB.db.prepare("UPDATE readers SET active_plan_id = NULL, plan_revision = plan_revision + 1 WHERE id = ?").run(READER_ID);
    };
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toEqual([]);
    expect(all(DB.db, "SELECT * FROM delivery_claims")).toEqual([]);
  });

  it("reclaims one expired pre-send reservation across concurrent crons", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    enableEmail();
    DB.failSqlContaining = "UPDATE delivery_claims SET status = 'attempted'";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toEqual([]);
    expect(get(DB.db, `
      SELECT status FROM delivery_claims WHERE surface = 'email'
    `)).toEqual({ status: "reserved" });
    expect(get(DB.db, "SELECT last_emailed_on FROM readers WHERE id = ?", READER_ID))
      .toEqual({ last_emailed_on: null });

    await deliver(Date.parse("2026-01-15T17:00:00Z"));
    expect(messages).toEqual([]);
    DB.db.prepare("UPDATE delivery_claims SET lease_expires_at = '2000-01-01 00:00:00'").run();
    const blocked = gate();
    emailSend = blocked.wait;
    const first = deliver(Date.parse("2026-01-15T18:00:00Z"));
    await blocked.entered;
    const second = deliver(Date.parse("2026-01-15T18:00:00Z"));
    blocked.release();
    await Promise.all([first, second]);

    expect(messages).toHaveLength(1);
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'email'"))
      .toEqual({ status: "sent" });
    logged.mockRestore();
  });

  it("expires abandoned attempt locks without retrying an ambiguous send", async () => {
    insertReader(DB);
    const body = await bootstrap(DB);
    enableEmail();
    DB.failRunContaining = "UPDATE delivery_claims SET status = ?";
    DB.failRunTimes = 2;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toHaveLength(1);
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'email'"))
      .toEqual({ status: "attempted" });
    await deliver(Date.parse("2026-01-15T17:00:00Z"));
    expect(messages).toHaveLength(1);

    const blockedSwitch = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(blockedSwitch.status).toBe(409);
    DB.db.prepare("UPDATE delivery_claims SET lease_expires_at = '2000-01-01 00:00:00'").run();
    const switched = await mutation("/api/profile/plan", DB, {
      planId: "bible-in-a-year", expectedPlanId: "horner", revision: body.planRevision,
    });
    expect(switched.status).toBe(200);
    expect(messages).toHaveLength(1);
    logged.mockRestore();
  });

  it("reset delivery markers clears terminal same-day claims before another run", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    enableEmail();
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toHaveLength(1);

    const reset = await worker.fetch(new Request(`${ORIGIN}/api/debug/reset-deliveries`, {
      method: "POST",
    }), { ...env(DB), DEBUG_TOOLS: "1" } as never, {} as never);
    expect(reset.status).toBe(200);
    expect(all(DB.db, "SELECT * FROM delivery_claims WHERE surface = 'email'")).toEqual([]);
    await deliver(Date.parse("2026-01-15T17:00:00Z"));
    expect(messages).toHaveLength(2);
  });

  it("reset delivery markers preserves a live provider attempt", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    enableEmail();
    const blocked = gate();
    emailSend = blocked.wait;
    const sending = deliver(Date.parse("2026-01-15T16:00:00Z"));
    await blocked.entered;

    const reset = await worker.fetch(new Request(`${ORIGIN}/api/debug/reset-deliveries`, {
      method: "POST",
    }), { ...env(DB), DEBUG_TOOLS: "1" } as never, {} as never);
    expect(reset.status).toBe(200);
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'email'"))
      .toEqual({ status: "attempted" });
    expect(get(DB.db, "SELECT last_emailed_on FROM readers WHERE id = ?", READER_ID))
      .toEqual({ last_emailed_on: "2026-01-15" });
    blocked.release();
    await sending;
    await deliver(Date.parse("2026-01-15T17:00:00Z"));
    expect(messages).toHaveLength(1);
  });

  it("claims Kindle per destination across concurrent crons and renders the active plan", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    DB.db.prepare(`
      UPDATE readers SET kindle_enabled = 1, kindle_sender_confirmed = 1,
        delivery_hour = 7, time_zone = 'America/Los_Angeles' WHERE id = ?
    `).run(READER_ID);
    DB.db.prepare("INSERT INTO kindle_addresses (reader_id, email) VALUES (?, 'reader@kindle.com')").run(READER_ID);
    const blocked = gate();
    emailSend = blocked.wait;

    const first = deliver(Date.parse("2026-01-15T16:00:00Z"));
    await blocked.entered;
    const second = deliver(Date.parse("2026-01-15T16:00:00Z"));
    blocked.release();
    await Promise.all([first, second]);

    expect(messages).toHaveLength(1);
    expect(messages[0].attachments).toHaveLength(1);
    const attachment = messages[0].attachments![0] as { content: ArrayBuffer };
    expect(new TextDecoder().decode(attachment.content)).toContain("Bible in a Year · Day 1 of 365");
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'kindle'"))
      .toEqual({ status: "sent" });
  });

  it("claims push per subscription across concurrent crons and uses active-plan copy", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    DB.db.prepare(`
      INSERT INTO push_subscriptions (id, reader_id, endpoint, p256dh, auth)
      VALUES ('device-1', ?, 'https://push.example/device-1', 'key', 'auth')
    `).run(READER_ID);
    const blocked = gate();
    vi.mocked(sendPush).mockImplementation(async () => { await blocked.wait(); return { ok: true }; });

    const first = deliverPush(Date.parse("2026-01-15T16:00:00Z"));
    await blocked.entered;
    const second = deliverPush(Date.parse("2026-01-15T16:00:00Z"));
    blocked.release();
    await Promise.all([first, second]);

    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendPush).mock.calls[0][1]).toMatchObject({
      title: "Bible in a Year is ready",
      body: "Genesis 1, Genesis 2, Genesis 3",
    });
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'push'"))
      .toEqual({ status: "sent" });
  });

  it("does not retry ambiguous Kindle or push provider failures", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    DB.db.prepare(`
      UPDATE readers SET kindle_enabled = 1, kindle_sender_confirmed = 1,
        delivery_hour = 7, time_zone = 'America/Los_Angeles' WHERE id = ?
    `).run(READER_ID);
    DB.db.prepare("INSERT INTO kindle_addresses (reader_id, email) VALUES (?, 'reader@kindle.com')").run(READER_ID);
    emailSend = async () => { throw new Error("Kindle outcome unknown"); };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    await deliver(Date.parse("2026-01-15T17:00:00Z"));
    expect(messages).toHaveLength(1);
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'kindle'"))
      .toEqual({ status: "failed" });

    DB.db.prepare(`
      INSERT INTO push_subscriptions (id, reader_id, endpoint, p256dh, auth)
      VALUES ('device-1', ?, 'https://push.example/device-1', 'key', 'auth')
    `).run(READER_ID);
    vi.mocked(sendPush).mockRejectedValue(new Error("Push outcome unknown"));
    await deliverPush(Date.parse("2026-01-15T16:00:00Z"));
    await deliverPush(Date.parse("2026-01-15T17:00:00Z"));
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'push'"))
      .toEqual({ status: "failed" });
    logged.mockRestore();
  });

  it("does not retry an ambiguous provider failure after its durable claim", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    enableEmail();
    emailSend = async () => { throw new Error("provider outcome unknown"); };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    await deliver(Date.parse("2026-01-15T17:00:00Z"));
    expect(messages).toHaveLength(1);
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'email'"))
      .toEqual({ status: "failed" });
    expect(get(DB.db, "SELECT last_emailed_on FROM readers WHERE id = ?", READER_ID))
      .toEqual({ last_emailed_on: "2026-01-15" });
    logged.mockRestore();
  });

  it("skips stale completion after a replacement plan becomes active", async () => {
    insertReader(DB);
    await bootstrap(DB);
    enableEmail();
    DB.db.prepare(`
      INSERT INTO reader_plans (
        reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on
      ) VALUES (?, 'bible-in-a-year', 'finished', '2025-01-01', 88, '2025-03-30', '2025-03-30')
    `).run(READER_ID);
    DB.db.prepare("UPDATE readers SET last_emailed_on = '2026-01-15' WHERE id = ?").run(READER_ID);
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toEqual([]);
    expect(get(DB.db, `
      SELECT completion_notified_on FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `, READER_ID)).toEqual({ completion_notified_on: null });
  });

  it("records completion before provider failure and never retries it", async () => {
    insertReader(DB, "bible-in-a-year");
    await bootstrap(DB);
    enableEmail();
    DB.db.prepare("UPDATE reader_plans SET status = 'finished', completed_on = '2026-01-14' WHERE reader_id = ? AND plan_id = 'bible-in-a-year'").run(READER_ID);
    DB.db.prepare("UPDATE readers SET active_plan_id = NULL, plan_revision = plan_revision + 1 WHERE id = ?").run(READER_ID);
    emailSend = async () => { throw new Error("completion provider outcome unknown"); };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    await deliver(Date.parse("2026-01-15T17:00:00Z"));
    expect(messages).toHaveLength(1);
    expect(get(DB.db, `
      SELECT completion_notified_on FROM reader_plans WHERE reader_id = ? AND plan_id = 'bible-in-a-year'
    `, READER_ID)).toEqual({ completion_notified_on: "2026-01-15" });
    expect(get(DB.db, "SELECT status FROM delivery_claims WHERE surface = 'completion'"))
      .toEqual({ status: "failed" });
    logged.mockRestore();
  });

  it("does not deliver a paused plan", async () => {
    insertReader(DB);
    await bootstrap(DB);
    enableEmail();
    DB.db.prepare("UPDATE reader_plans SET status = 'paused' WHERE reader_id = ? AND plan_id = 'horner'").run(READER_ID);
    DB.db.prepare("UPDATE readers SET active_plan_id = NULL WHERE id = ?").run(READER_ID);
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toEqual([]);
  });

  it("does not deliver when the reader has no plan history", async () => {
    insertReader(DB);
    await bootstrap(DB);
    enableEmail();
    DB.db.prepare("DELETE FROM reader_plan_progress WHERE reader_id = ?").run(READER_ID);
    DB.db.prepare("DELETE FROM reader_plans WHERE reader_id = ?").run(READER_ID);
    DB.db.prepare("UPDATE readers SET active_plan_id = NULL WHERE id = ?").run(READER_ID);
    await deliver(Date.parse("2026-01-15T16:00:00Z"));
    expect(messages).toEqual([]);
  });
});
