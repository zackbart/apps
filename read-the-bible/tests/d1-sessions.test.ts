import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { D1_BOOKMARK_COOKIE, withD1Session } from "../src/d1-session";

type Profile = {
  id: string;
  email: string | null;
  emails_enabled: number;
  font_preference: string;
  translation_preference: string;
  email_content_preference: string;
  kindle_enabled: number;
  kindle_sender_confirmed: number;
  time_zone: string;
  delivery_hour: number;
  active_plan_id: string | null;
  plan_revision: number;
  plan_write_token: string | null;
  plan_switch_epoch: number;
};

type Progress = { list_id: number; position: number; anchor_date: string | null; completed_count: number };
type ReaderPlan = {
  plan_id: string;
  status: "active" | "paused" | "finished";
  started_on: string;
  day_position: number;
  anchor_date: string | null;
  completed_on: string | null;
  pacing: "calendar" | "manual";
};
type PlanProgress = { track_id: string; position: number; anchor_date: string | null; completed_count: number };
type State = {
  readers: Map<string, Profile>;
  progress: Map<string, Progress[]>;
  readerPlans: Map<string, ReaderPlan[]>;
  planProgress: Map<string, PlanProgress[]>;
};

const TRACK_IDS = [
  "gospels", "law", "paul-hebrews", "letters", "wisdom",
  "psalms", "proverbs", "history", "prophets", "acts",
] as const;

const profile = (id: string, translation = "esv"): Profile => ({
  id,
  email: null,
  emails_enabled: 0,
  font_preference: "crimson-pro",
  translation_preference: translation,
  email_content_preference: "link",
  kindle_enabled: 0,
  kindle_sender_confirmed: 0,
  time_zone: "America/Los_Angeles",
  delivery_hour: 5,
  active_plan_id: "horner",
  plan_revision: 0,
  plan_write_token: null,
  plan_switch_epoch: 0,
});

const fullProgress = (anchorDate = "2026-08-06"): Progress[] => Array.from({ length: 10 }, (_, index) => ({
  list_id: index + 1,
  position: 0,
  anchor_date: anchorDate,
  completed_count: 0,
}));

const cloneState = (state: State): State => ({
  readers: new Map([...state.readers].map(([id, row]) => [id, { ...row }])),
  progress: new Map([...state.progress].map(([id, rows]) => [id, rows.map((row) => ({ ...row }))])),
  readerPlans: new Map([...state.readerPlans].map(([id, rows]) => [id, rows.map((row) => ({ ...row }))])),
  planProgress: new Map([...state.planProgress].map(([id, rows]) => [id, rows.map((row) => ({ ...row }))])),
});

const makeState = (
  readers: Map<string, Profile> = new Map(),
  progress: Map<string, Progress[]> = new Map(),
): State => ({
  readers,
  progress,
  readerPlans: new Map([...readers].map(([id, reader]) => [id, reader.active_plan_id ? [{
    plan_id: reader.active_plan_id,
    status: "active" as const,
    started_on: "2026-08-06",
    day_position: 0,
    anchor_date: progress.get(id)?.find(({ anchor_date }) => anchor_date)?.anchor_date ?? "2026-08-06",
    completed_on: null,
    pacing: "calendar",
  }] : []])),
  planProgress: new Map([...readers].flatMap(([id, reader]) => reader.active_plan_id ? [[`${id}:${reader.active_plan_id}`,
    (progress.get(id) ?? []).map((row) => ({
      track_id: TRACK_IDS[row.list_id - 1],
      position: row.position,
      anchor_date: row.anchor_date,
      completed_count: row.completed_count,
    })),
  ] as const] : [])),
});

const meta = (primary: boolean, changes = 0): D1Meta => ({
  changed_db: changes > 0,
  changes,
  duration: 0.2,
  last_row_id: 0,
  rows_read: changes > 0 ? 0 : 1,
  rows_written: changes,
  size_after: 1,
  served_by: "test",
  served_by_primary: primary,
  served_by_region: primary ? "WNAM" : "APAC",
} as D1Meta);

class FakeStatement {
  constructor(
    readonly session: FakeSession,
    readonly sql: string,
    readonly values: unknown[] = [],
  ) {}

  bind(...values: unknown[]): FakeStatement {
    return new FakeStatement(this.session, this.sql, values);
  }

  async first<T>(): Promise<T | null> {
    const result = this.session.execute(this);
    return (result.results[0] as T | undefined) ?? null;
  }

  async all<T>(): Promise<D1Result<T>> {
    return this.session.execute(this) as D1Result<T>;
  }

  async run<T>(): Promise<D1Result<T>> {
    return this.session.execute(this) as D1Result<T>;
  }

  async raw<T>(): Promise<T[]> {
    return this.session.execute(this).results as T[];
  }
}

class FakeSession {
  private state: State;
  private primary: boolean;
  private bookmark: string | null = null;

  constructor(readonly owner: FakeDatabase, readonly constraint: string) {
    this.primary = constraint === "first-primary" || owner.bookmarks.has(constraint);
    this.state = this.primary ? owner.primary : owner.replica;
    if (owner.bookmarks.has(constraint)) this.bookmark = constraint;
  }

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }

  async batch<T>(statements: FakeStatement[]): Promise<D1Result<T>[]> {
    const writes = statements.some((statement) => /^\s*(INSERT|UPDATE|DELETE)/i.test(statement.sql));
    if (writes) this.moveToPrimary();
    const results = statements.map((statement) => this.execute(statement) as D1Result<T>);
    if (writes) this.advanceBookmark();
    else this.ensureBookmark();
    return results;
  }

  getBookmark(): string | null {
    return this.bookmark;
  }

  execute(statement: FakeStatement): D1Result {
    if (this.owner.rejectedOperationConstraints.has(this.constraint)) {
      throw new Error(`D1 rejected operation for ${this.constraint}`);
    }
    const sql = statement.sql.replace(/\s+/g, " ").trim();
    const values = statement.values;
    const isWrite = /^(INSERT|UPDATE|DELETE)/i.test(sql);
    if (isWrite) this.moveToPrimary();
    let results: unknown[] = [];
    let changes = 0;

    if (sql.startsWith("INSERT OR IGNORE INTO readers")) {
      const [id, font, translation, creationToken] = values as [string, string, string, string];
      if (!this.state.readers.has(id)) {
        const row = profile(id, translation);
        row.font_preference = font;
        row.plan_write_token = creationToken;
        this.state.readers.set(id, row);
        const anchor = "2026-08-07";
        const legacy = fullProgress(anchor);
        this.state.progress.set(id, legacy);
        this.state.readerPlans.set(id, [{
          plan_id: "horner",
          status: "active",
          started_on: anchor,
          day_position: 0,
          anchor_date: anchor,
          completed_on: null,
          pacing: "calendar",
        }]);
        this.state.planProgress.set(`${id}:horner`, legacy.map((progress) => ({
          track_id: TRACK_IDS[progress.list_id - 1],
          position: progress.position,
          anchor_date: progress.anchor_date,
          completed_count: progress.completed_count,
        })));
        changes = 1;
      }
    } else if (sql.startsWith("INSERT OR IGNORE INTO progress")) {
      const [id, listId, anchorDate] = values as [string, number, string];
      const rows = this.state.progress.get(id) ?? [];
      if (!rows.some((row) => row.list_id === listId)) {
        rows.push({ list_id: listId, position: 0, anchor_date: anchorDate, completed_count: 0 });
        this.state.progress.set(id, rows);
        changes = 1;
      }
    } else if (sql.startsWith("UPDATE progress SET anchor_date = ?") && sql.includes("anchor_date IS NULL")) {
      const [anchorDate, id] = values as [string, string];
      for (const row of this.state.progress.get(id) ?? []) {
        if (row.anchor_date === null) {
          row.anchor_date = anchorDate;
          changes += 1;
        }
      }
    } else if (sql.startsWith("UPDATE reader_plans SET started_on = ?")) {
      const [startedOn, id, readerId, creationToken] = values as [string, string, string, string];
      const row = this.state.readerPlans.get(id)?.find(({ plan_id }) => plan_id === "horner");
      if (row && this.state.readers.get(readerId)?.plan_write_token === creationToken) {
        row.started_on = startedOn;
        changes = 1;
      }
    } else if (sql.startsWith("UPDATE readers SET plan_write_token = NULL")) {
      const [id, creationToken] = values as [string, string];
      const row = this.state.readers.get(id);
      if (row?.plan_write_token === creationToken) {
        row.plan_write_token = null;
        changes = 1;
      }
    } else if (sql.startsWith("UPDATE readers SET font_preference")) {
      const [font, id] = values as [string, string];
      const row = this.state.readers.get(id);
      if (row) {
        row.font_preference = font;
        changes = 1;
      }
    } else if (sql.startsWith("UPDATE readers SET translation_preference")) {
      const [translation, id] = values as [string, string];
      const row = this.state.readers.get(id);
      if (row) {
        row.translation_preference = translation;
        changes = 1;
      }
    } else if (sql.startsWith("SELECT plan_id, status, started_on, day_position, anchor_date, completed_on, pacing FROM reader_plans")) {
      const id = String(values[0]);
      const activeId = this.state.readers.get(id)?.active_plan_id;
      results = (this.state.readerPlans.get(id) ?? [])
        .filter((row) => row.status === "active" || row.plan_id === activeId)
        .map((row) => ({ ...row }));
    } else if (sql.startsWith("SELECT track_id, position, anchor_date, completed_count FROM reader_plan_progress")) {
      const id = String(values[0]);
      const planId = sql.includes("SELECT active_plan_id FROM readers")
        ? this.state.readers.get(id)?.active_plan_id
        : String(values[1]);
      results = planId ? (this.state.planProgress.get(`${id}:${planId}`) ?? []).map((row) => ({ ...row })) : [];
    } else if (sql.startsWith("SELECT set_position, track_id, position, book_code, chapter FROM reader_plan_checks")) {
      results = [];
    } else if (sql.startsWith("SELECT list_id, position, anchor_date, completed_count FROM progress")) {
      results = [...(this.state.progress.get(String(values[0])) ?? [])]
        .sort((a, b) => a.list_id - b.list_id)
        .map((row) => ({ ...row }));
    } else if (sql.includes("FROM readers WHERE id = ?")) {
      const row = this.state.readers.get(String(values[0]));
      results = row ? [{ ...row }] : [];
    } else if (sql.startsWith("SELECT list_id, position, anchor_date FROM progress")) {
      results = [...(this.state.progress.get(String(values[0])) ?? [])]
        .sort((a, b) => a.list_id - b.list_id)
        .map((row) => ({ ...row }));
    } else if (sql.startsWith("SELECT verse, text FROM verses")) {
      results = [{ verse: 1, text: `Verse ${values[1]} ${values[2]}` }];
    } else if (sql.startsWith("SELECT COUNT(*) AS n FROM readers")) {
      results = [{ n: sql.includes("emails_enabled = 1")
        ? [...this.state.readers.values()].filter((row) => row.emails_enabled === 1 && row.email).length
        : this.state.readers.size }];
    } else if (sql.startsWith("SELECT COUNT(*) AS n FROM push_subscriptions")
      || sql.startsWith("SELECT COUNT(*) AS n FROM kindle_addresses")) {
      results = [{ n: 0 }];
    } else {
      throw new Error(`Fake D1 did not expect SQL: ${sql}`);
    }

    if (isWrite) this.advanceBookmark();
    else this.ensureBookmark();
    return { success: true, results, meta: meta(this.primary, changes) } as D1Result;
  }

  private moveToPrimary(): void {
    this.primary = true;
    this.state = this.owner.primary;
  }

  private ensureBookmark(): void {
    if (!this.bookmark) {
      this.bookmark = `bookmark-${this.owner.version}`;
      this.owner.bookmarks.add(this.bookmark);
    }
  }

  private advanceBookmark(): void {
    this.owner.version += 1;
    this.bookmark = `bookmark-${this.owner.version}`;
    this.owner.bookmarks.add(this.bookmark);
  }
}

class FakeDatabase {
  readonly sessions: FakeSession[] = [];
  readonly bookmarks = new Set<string>();
  readonly attemptedConstraints: string[] = [];
  readonly rejectedConstraints = new Set<string>();
  readonly rejectedOperationConstraints = new Set<string>();
  version = 0;
  replica: State;

  constructor(readonly primary: State) {
    this.replica = cloneState(primary);
  }

  withSession(constraint = "first-unconstrained"): FakeSession {
    this.attemptedConstraints.push(constraint);
    if (this.rejectedConstraints.has(constraint)) throw new Error("Invalid bookmark");
    const session = new FakeSession(this, constraint);
    this.sessions.push(session);
    return session;
  }
}

const env = (DB: FakeDatabase) => ({
  DB,
  ASSETS: { fetch: async () => new Response("asset") },
  AUDIO: {},
});

const dispatch = (request: Request, DB: FakeDatabase): Promise<Response> =>
  worker.fetch(request, env(DB) as never, {} as never);

const readerCookie = (id: string): string => `read_the_bible_reader=${id}`;
const bookmarkFrom = (response: Response): string => {
  const match = response.headers.get("set-cookie")?.match(
    new RegExp(`${D1_BOOKMARK_COOKIE}=([^;,]+)`),
  );
  if (!match) throw new Error("Bookmark cookie missing");
  return decodeURIComponent(match[1]);
};

const callsAndStatements = (response: Response): [number, number] => {
  const match = response.headers.get("server-timing")?.match(/desc="(\d+) calls \/ (\d+) statements"/);
  if (!match) throw new Error("D1 count timing missing");
  return [Number(match[1]), Number(match[2])];
};

const timing = (response: Response, metric: string): number => {
  const match = response.headers.get("server-timing")?.match(new RegExp(`(?:^|, )${metric};dur=([0-9.]+)`));
  if (!match) throw new Error(`${metric} timing missing`);
  return Number(match[1]);
};

describe("D1 Sessions request envelope", () => {
  it("reports the staged BSB corpus through the session-scoped debug environment", async () => {
    const DB = new FakeDatabase(makeState());
    const response = await worker.fetch(
      new Request("https://preview.readthebible.nyc/api/debug/info"),
      {
        ...env(DB),
        DEBUG_TOOLS: "1",
        BSB_AUDIO_R2_PREFIX: "issue-43/20260807-32k/bsb/",
      } as never,
      {} as never,
    );
    const body = await response.json() as { audioCorpus: unknown };

    expect(response.status).toBe(200);
    expect(body.audioCorpus).toEqual({ bsb: "staged", id: "issue-43-20260807-32k" });
  });

  it("propagates a mutation bookmark and bootstrap reads the mutation", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const state = makeState(
      new Map([[id, profile(id)]]),
      new Map([[id, fullProgress()]]),
    );
    const DB = new FakeDatabase(state);
    DB.bookmarks.add("stale-mutation-bookmark");

    const saved = await dispatch(new Request("https://preview.readthebible.nyc/api/profile/preferences", {
      method: "PUT",
      headers: {
        cookie: `${readerCookie(id)}; ${D1_BOOKMARK_COOKIE}=stale-mutation-bookmark`,
        origin: "https://preview.readthebible.nyc",
        "content-type": "application/json",
      },
      body: JSON.stringify({ translationPreference: "bsb" }),
    }), DB);
    expect(saved.status).toBe(200);
    expect(DB.sessions[0].constraint).toBe("first-primary");
    expect(callsAndStatements(saved)).toEqual([2, 4]);

    const bookmark = bookmarkFrom(saved);
    // Leave the simulated replica stale. The bookmark, rather than accidental
    // replication speed, must carry the subsequent request to the write.
    expect(DB.replica.readers.get(id)?.translation_preference).toBe("esv");
    const bootstrapped = await dispatch(new Request("https://preview.readthebible.nyc/api/bootstrap", {
      headers: { cookie: `${readerCookie(id)}; ${D1_BOOKMARK_COOKIE}=${encodeURIComponent(bookmark)}` },
    }), DB);
    const body = await bootstrapped.json() as { profile: { translationPreference: string } };

    expect(DB.sessions[1].constraint).toBe(bookmark);
    expect(body.profile.translationPreference).toBe("bsb");
    expect(callsAndStatements(bootstrapped)).toEqual([2, 15]);
  });

  it("does not retry first-primary session construction for a mutation", async () => {
    const DB = new FakeDatabase(makeState());
    DB.rejectedConstraints.add("first-primary");
    let handlerInvocations = 0;

    await expect(withD1Session(new Request("https://preview.readthebible.nyc/api/test", {
      headers: { cookie: `${D1_BOOKMARK_COOKIE}=prior-bookmark` },
    }), DB as unknown as D1Database, "primary", async () => {
      handlerInvocations += 1;
      return new Response("unreachable");
    })).rejects.toThrow("Invalid bookmark");

    expect(DB.attemptedConstraints).toEqual(["first-primary"]);
    expect(handlerInvocations).toBe(0);
  });

  it("creates a complete new reader in bounded session batches", async () => {
    const DB = new FakeDatabase(makeState());
    const response = await dispatch(new Request("https://preview.readthebible.nyc/api/bootstrap"), DB);
    const body = await response.json() as { readings: unknown[]; profile: { translationPreference: string } };
    const cookies = response.headers.get("set-cookie") ?? "";

    expect(response.status).toBe(200);
    expect(DB.sessions[0].constraint).toBe("first-unconstrained");
    expect(DB.primary.readers.size).toBe(1);
    expect([...DB.primary.progress.values()][0]).toHaveLength(10);
    expect(body.readings).toHaveLength(10);
    expect(body.profile.translationPreference).toBe("esv");
    expect(callsAndStatements(response)).toEqual([3, 18]);
    expect(cookies).toContain("read_the_bible_reader=");
    expect(cookies).toContain(`${D1_BOOKMARK_COOKIE}=`);
    expect(cookies).toContain("HttpOnly");
    expect(cookies).toContain("SameSite=Lax");
    expect(cookies).toContain("Secure");
    expect(JSON.stringify(body)).not.toContain("bookmark-");
  });

  it("loads an existing plan-aware reader in two bounded D1 calls", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const partial = fullProgress();
    const DB = new FakeDatabase(makeState(
      new Map([[id, profile(id)]]),
      new Map([[id, partial]]),
    ));
    const response = await dispatch(new Request("https://preview.readthebible.nyc/api/bootstrap", {
      headers: { cookie: readerCookie(id) },
    }), DB);
    const body = await response.json() as { readings: unknown[] };

    expect(response.status).toBe(200);
    expect(body.readings).toHaveLength(10);
    expect(DB.primary.progress.get(id)).toHaveLength(10);
    expect(DB.primary.progress.get(id)?.every((row) => row.anchor_date !== null)).toBe(true);
    expect(callsAndStatements(response)).toEqual([2, 15]);
  });

  it("ignores malformed or oversized bookmark cookies and never exposes them", async () => {
    const id = "33333333-3333-4333-8333-333333333333";
    const DB = new FakeDatabase(makeState(
      new Map([[id, profile(id)]]),
      new Map([[id, fullProgress()]]),
    ));
    const attackerValue = "x".repeat(1_025);
    const response = await dispatch(new Request("https://preview.readthebible.nyc/api/bootstrap?probe=1", {
      headers: { cookie: `${readerCookie(id)}; ${D1_BOOKMARK_COOKIE}=${attackerValue}` },
    }), DB);
    const text = await response.text();

    expect(DB.sessions[0].constraint).toBe("first-unconstrained");
    expect(text).not.toContain(attackerValue);
    expect(response.headers.get("server-timing")).toMatch(/app;dur=.*d1;dur=.*d1-sql;dur=.*worker;dur=/);
    expect(response.headers.get("server-timing")).toContain('d1-region;desc="APAC"');
  });

  it("falls back before execution when D1 synchronously rejects a corrupt bookmark", async () => {
    const id = "55555555-5555-4555-8555-555555555555";
    const DB = new FakeDatabase(makeState(
      new Map([[id, profile(id)]]),
      new Map([[id, fullProgress()]]),
    ));
    DB.rejectedConstraints.add("corrupt-bookmark");
    const response = await dispatch(new Request("https://preview.readthebible.nyc/api/bootstrap", {
      headers: {
        cookie: `${readerCookie(id)}; ${D1_BOOKMARK_COOKIE}=corrupt-bookmark`,
      },
    }), DB);

    expect(response.status).toBe(200);
    expect(DB.attemptedConstraints).toEqual(["corrupt-bookmark", "first-unconstrained"]);
    expect(callsAndStatements(response)).toEqual([2, 15]);
  });

  it("expires a failed async bookmark without retrying the handler, then falls back", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const id = "66666666-6666-4666-8666-666666666666";
    const priorBookmark = "private-prior-bookmark";
    const DB = new FakeDatabase(makeState(
      new Map([[id, profile(id)]]),
      new Map([[id, fullProgress()]]),
    ));
    DB.bookmarks.add(priorBookmark);
    DB.rejectedOperationConstraints.add(priorBookmark);
    let handlerInvocations = 0;

    const failed = await withD1Session(new Request("https://preview.readthebible.nyc/api/test", {
      headers: { cookie: `${D1_BOOKMARK_COOKIE}=${priorBookmark}` },
    }), DB as unknown as D1Database, "replica-ok", async (session) => {
      handlerInvocations += 1;
      await session.prepare("SELECT * FROM readers WHERE id = ?").bind(id).first();
      return new Response("unreachable");
    });

    expect(handlerInvocations).toBe(1);
    expect(failed.status).toBe(500);
    expect(failed.headers.get("cache-control")).toBe("no-store");
    expect(failed.headers.get("set-cookie")).toContain(`${D1_BOOKMARK_COOKIE}=;`);
    expect(failed.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(logged).toHaveBeenCalledWith("D1-backed request failed.");
    expect(JSON.stringify(logged.mock.calls)).not.toContain(priorBookmark);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("D1 rejected operation");

    DB.rejectedOperationConstraints.delete(priorBookmark);
    const recovered = await withD1Session(
      new Request("https://preview.readthebible.nyc/api/test"),
      DB as unknown as D1Database,
      "replica-ok",
      async (session) => Response.json(await session.prepare("SELECT * FROM readers WHERE id = ?").bind(id).first()),
    );
    expect(recovered.status).toBe(200);
    expect(DB.attemptedConstraints).toEqual([priorBookmark, "first-unconstrained"]);
    logged.mockRestore();
  });

  it("preserves a usable newer bookmark when later D1 work fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const priorBookmark = "prior-bookmark";
    const newerBookmark = "newer-bookmark";
    let currentBookmark = priorBookmark;
    let operations = 0;
    const session = {
      prepare: () => ({
        run: async () => {
          operations += 1;
          if (operations === 1) {
            currentBookmark = newerBookmark;
            return { success: true, results: [], meta: meta(true, 1) };
          }
          throw new Error("later D1 failure");
        },
      }),
      batch: async () => [],
      getBookmark: () => currentBookmark,
    };
    const database = { withSession: () => session };
    let handlerInvocations = 0;

    const response = await withD1Session(new Request("https://preview.readthebible.nyc/api/test", {
      headers: { cookie: `${D1_BOOKMARK_COOKIE}=${priorBookmark}` },
    }), database as unknown as D1Database, "primary", async (DB) => {
      handlerInvocations += 1;
      await DB.prepare("write").run();
      await DB.prepare("fail").run();
      return new Response("unreachable");
    });

    expect(handlerInvocations).toBe(1);
    expect(response.status).toBe(500);
    expect(response.headers.get("set-cookie")).toContain(`${D1_BOOKMARK_COOKIE}=${newerBookmark}`);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=3600");
    expect(response.headers.get("set-cookie")).not.toContain("Max-Age=0");
    logged.mockRestore();
  });

  it("counts overlapping D1 calls as one union of awaited wall intervals", async () => {
    const clock = vi.spyOn(performance, "now");
    const times = [0, 10, 20, 30, 40, 50];
    clock.mockImplementation(() => times.shift() ?? 50);

    const deferred = () => {
      let resolve!: (result: D1Result) => void;
      const promise = new Promise<D1Result>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const first = deferred();
    const second = deferred();
    const statements = [first, second];
    let prepared = 0;
    const session = {
      prepare: () => ({ all: () => statements[prepared++].promise }),
      batch: async () => [],
      getBookmark: () => null,
    };
    const database = { withSession: () => session };

    const response = await withD1Session(
      new Request("https://preview.readthebible.nyc/api/test"),
      database as unknown as D1Database,
      "replica-ok",
      async (DB) => {
        const firstCall = DB.prepare("first").all();
        const secondCall = DB.prepare("second").all();
        first.resolve({ success: true, results: [], meta: meta(false) });
        await firstCall;
        second.resolve({ success: true, results: [], meta: meta(false) });
        await secondCall;
        return new Response(null, { status: 204 });
      },
    );

    expect(timing(response, "app")).toBe(40);
    expect(timing(response, "d1")).toBe(20);
    expect(timing(response, "worker")).toBe(20);
    expect(callsAndStatements(response)).toEqual([2, 2]);
    clock.mockRestore();
  });

  it("returns a bookmark even when response work fails after a write", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const DB = new FakeDatabase(makeState());
    const request = new Request("https://preview.readthebible.nyc/api/test", { method: "POST" });
    const response = await withD1Session(request, DB as unknown as D1Database, "primary", async (session) => {
      await session.batch([
        session.prepare(
          "INSERT OR IGNORE INTO readers (id, emails_enabled, font_preference, translation_preference) VALUES (?, 0, ?, ?)",
        ).bind("44444444-4444-4444-8444-444444444444", "crimson-pro", "esv"),
      ]);
      throw new Error("downstream response failed");
    });

    expect(response.status).toBe(500);
    expect(response.headers.get("set-cookie")).toContain(`${D1_BOOKMARK_COOKIE}=`);
    expect(callsAndStatements(response)).toEqual([1, 1]);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("reset explicitly expires reader and bookmark cookies", async () => {
    const DB = new FakeDatabase(makeState());
    const response = await dispatch(new Request("https://preview.readthebible.nyc/reset"), DB);
    const cookies = response.headers.get("set-cookie") ?? "";

    expect(cookies).toContain("read_the_bible_reader=");
    expect(cookies).toContain(`${D1_BOOKMARK_COOKIE}=`);
    expect(cookies.match(/Max-Age=0/g)).toHaveLength(2);
  });
});
