import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { unstable_splitSqlQuery } from "wrangler";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MIGRATIONS = join(ROOT, "migrations");
const WRANGLER = join(ROOT, "node_modules", ".bin", "wrangler");
const TRACK_IDS = [
  "gospels", "law", "paul-hebrews", "letters", "wisdom",
  "psalms", "proverbs", "history", "prophets", "acts",
] as const;

const migrationFiles = (): string[] => readdirSync(MIGRATIONS)
  .filter((file) => /^\d+_.+\.sql$/.test(file))
  .sort();

const applyMigrations = (
  database: DatabaseSync,
  through = migrationFiles().length,
  from = 0,
): void => {
  for (const file of migrationFiles().slice(from, through)) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8");
    try {
      database.exec(`BEGIN IMMEDIATE;\n${sql}\nCOMMIT;`);
    } catch (error) {
      try { database.exec("ROLLBACK"); } catch { /* SQLite already rolled it back. */ }
      throw new Error(`Migration ${file} failed`, { cause: error });
    }
  }
};

const database = (): DatabaseSync => {
  const value = new DatabaseSync(":memory:");
  value.exec("PRAGMA foreign_keys = ON");
  return value;
};

const rows = <T extends object>(value: DatabaseSync, sql: string, ...parameters: unknown[]): T[] =>
  value.prepare(sql).all(...parameters as []) as T[];

type LegacyProgress = {
  reader_id: string;
  list_id: number;
  position: number;
  completed_count: number;
  anchor_date: string | null;
  updated_at: string;
};

describe("reading-plan migration", () => {
  it("keeps pending migrations separable by Wrangler's remote D1 parser", () => {
    for (const file of migrationFiles().slice(13)) {
      const migration = readFileSync(join(MIGRATIONS, file), "utf8");
      const ledger = `INSERT INTO d1_migrations (name) VALUES ('${file}');`;
      const statements = unstable_splitSqlQuery(`${migration}\n${ledger}`);

      // Wrangler/D1 only recognizes a nested CASE terminator when END is
      // separated from the following comma or semicolon by whitespace.
      expect(migration, file).not.toMatch(/\bEND,/);
      expect(migration, file).not.toMatch(/^\s+END;/m);
      expect(statements.at(-1), file).toBe(
        `INSERT INTO d1_migrations (name) VALUES ('${file}')`,
      );
    }
  });

  it("converts legacy in-flight claims to terminal attempted leases", () => {
    const db = database();
    try {
      const files = migrationFiles();
      const leaseIndex = files.findIndex((file) => file.startsWith("0017_"));
      expect(leaseIndex).toBeGreaterThan(0);
      applyMigrations(db, leaseIndex);
      db.exec(`
        INSERT INTO readers (id) VALUES ('leased-reader');
        INSERT INTO delivery_claims (
          surface, destination_id, delivery_date, reader_id, plan_id, plan_revision,
          status, claimed_at
        ) VALUES (
          'email', 'leased-reader', '2026-08-07', 'leased-reader', 'horner', 3,
          'claimed', '2026-08-07 12:00:00'
        );
      `);
      applyMigrations(db, files.length, leaseIndex);
      expect(rows(db, `
        SELECT status, claimed_at, lease_expires_at, finished_at FROM delivery_claims
      `)).toEqual([{
        status: "attempted",
        claimed_at: "2026-08-07 12:00:00",
        lease_expires_at: "2026-08-07 12:10:00",
        finished_at: null,
      }]);
    } finally {
      db.close();
    }
  });

  it("builds a fresh schema and mirrors old-Worker Horner writes", () => {
    const db = database();
    try {
      applyMigrations(db);

      const activePlan = rows<{ notnull: number; dflt_value: string }>(db, `
        SELECT "notnull", dflt_value FROM pragma_table_info('readers')
        WHERE name = 'active_plan_id'
      `)[0];
      expect(activePlan).toEqual({ notnull: 0, dflt_value: "'horner'" });
      expect(rows<{ notnull: number; dflt_value: string }>(db, `
        SELECT "notnull", dflt_value FROM pragma_table_info('readers')
        WHERE name = 'plan_revision'
      `)).toEqual([{ notnull: 1, dflt_value: "0" }]);
      expect(rows<{ name: string; notnull: number; dflt_value: string | null }>(db, `
        SELECT name, "notnull", dflt_value FROM pragma_table_info('readers')
        WHERE name IN ('plan_write_token', 'plan_switch_epoch') ORDER BY name
      `)).toEqual([
        { name: "plan_switch_epoch", notnull: 1, dflt_value: "0" },
        { name: "plan_write_token", notnull: 0, dflt_value: null },
      ]);
      expect(rows(db, `
        SELECT name FROM pragma_table_info('reader_plans')
        WHERE name = 'completion_notified_on'
      `)).toEqual([{ name: "completion_notified_on" }]);
      expect(rows(db, `
        SELECT name FROM sqlite_master
        WHERE type = 'index' AND name = 'reader_plans_completion_delivery'
      `)).toEqual([{ name: "reader_plans_completion_delivery" }]);
      expect(rows(db, `
        SELECT name FROM sqlite_master
        WHERE name IN ('delivery_claims', 'delivery_claims_reader_inflight') ORDER BY name
      `)).toEqual([
        { name: "delivery_claims" },
        { name: "delivery_claims_reader_inflight" },
      ]);
      expect(rows<{ type: string; name: string }>(db, `
        SELECT type, name FROM sqlite_master
        WHERE name IN (
          'reader_plans', 'reader_plan_progress',
          'reader_plans_active_reader', 'readers_active_plan',
          'readers_active_plan_email_delivery',
          'readers_default_horner_plan', 'progress_insert_horner_plan',
          'progress_update_horner_plan', 'progress_delete_horner_plan',
          'progress_insert_plan_revision', 'progress_update_plan_revision',
          'progress_delete_plan_revision'
        ) ORDER BY name
      `)).toEqual([
        { type: "trigger", name: "progress_delete_horner_plan" },
        { type: "trigger", name: "progress_delete_plan_revision" },
        { type: "trigger", name: "progress_insert_horner_plan" },
        { type: "trigger", name: "progress_insert_plan_revision" },
        { type: "trigger", name: "progress_update_horner_plan" },
        { type: "trigger", name: "progress_update_plan_revision" },
        { type: "table", name: "reader_plan_progress" },
        { type: "table", name: "reader_plans" },
        { type: "index", name: "reader_plans_active_reader" },
        { type: "index", name: "readers_active_plan" },
        { type: "index", name: "readers_active_plan_email_delivery" },
        { type: "trigger", name: "readers_default_horner_plan" },
      ]);

      // These are the writes issued by the deployed Worker. It names neither
      // new table and does not provide active_plan_id.
      db.exec(`
        INSERT INTO readers (id, created_at) VALUES ('gap-reader', '2026-08-07 09:30:00');
        INSERT INTO progress (
          reader_id, list_id, position, completed_count, anchor_date, updated_at
        ) VALUES ('gap-reader', 1, 12, 4, '2026-07-01', '2026-08-07 09:31:00');
      `);
      expect(rows(db, `
        SELECT id, active_plan_id, plan_revision FROM readers WHERE id = 'gap-reader'
      `)).toEqual([{ id: "gap-reader", active_plan_id: "horner", plan_revision: 1 }]);
      expect(rows(db, `
        SELECT reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on
        FROM reader_plans WHERE reader_id = 'gap-reader'
      `)).toEqual([{
        reader_id: "gap-reader",
        plan_id: "horner",
        status: "active",
        started_on: "2026-08-07",
        day_position: 0,
        anchor_date: "2026-07-01",
        completed_on: null,
      }]);
      expect(rows(db, `
        SELECT reader_id, plan_id, track_id, position, anchor_date, completed_count, updated_at
        FROM reader_plan_progress WHERE reader_id = 'gap-reader'
      `)).toEqual([{
        reader_id: "gap-reader",
        plan_id: "horner",
        track_id: "gospels",
        position: 12,
        anchor_date: "2026-07-01",
        completed_count: 4,
        updated_at: "2026-08-07 09:31:00",
      }]);

      db.exec(`
        UPDATE progress SET position = 13, completed_count = 5,
          anchor_date = '2026-07-02', updated_at = '2026-08-07 09:32:00'
        WHERE reader_id = 'gap-reader' AND list_id = 1;
      `);
      expect(rows(db, `
        SELECT position, anchor_date, completed_count, updated_at
        FROM reader_plan_progress
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner' AND track_id = 'gospels'
      `)).toEqual([{
        position: 13,
        anchor_date: "2026-07-02",
        completed_count: 5,
        updated_at: "2026-08-07 09:32:00",
      }]);
      expect(rows(db, `
        SELECT day_position, anchor_date FROM reader_plans
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner'
      `)).toEqual([{ day_position: 0, anchor_date: "2026-07-02" }]);
      expect(rows(db, "SELECT plan_revision FROM readers WHERE id = 'gap-reader'"))
        .toEqual([{ plan_revision: 2 }]);

      // A new-Worker batch holds a request token while it mirrors its own
      // legacy write, so the batch's final CAS remains the single revision
      // and the Worker-owned split plan clock is not overwritten.
      db.exec(`
        UPDATE reader_plans SET day_position = 7, anchor_date = '2026-08-07'
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner';
        UPDATE readers SET plan_write_token = 'request-1' WHERE id = 'gap-reader';
        UPDATE progress SET position = 14 WHERE reader_id = 'gap-reader' AND list_id = 1;
      `);
      expect(rows(db, "SELECT plan_revision FROM readers WHERE id = 'gap-reader'"))
        .toEqual([{ plan_revision: 2 }]);
      expect(rows(db, `
        SELECT day_position, anchor_date FROM reader_plans
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner'
      `)).toEqual([{ day_position: 7, anchor_date: "2026-08-07" }]);
      db.exec("UPDATE readers SET plan_write_token = NULL WHERE id = 'gap-reader'");

      db.exec("DELETE FROM progress WHERE reader_id = 'gap-reader' AND list_id = 1");
      expect(rows(db, `
        SELECT * FROM reader_plan_progress WHERE reader_id = 'gap-reader'
      `)).toEqual([]);
      expect(rows(db, `
        SELECT anchor_date FROM reader_plans
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner'
      `)).toEqual([{ anchor_date: null }]);
      expect(rows(db, "SELECT plan_revision FROM readers WHERE id = 'gap-reader'"))
        .toEqual([{ plan_revision: 3 }]);

      db.exec(`
        UPDATE reader_plans SET status = 'paused'
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner';
        UPDATE readers SET active_plan_id = NULL WHERE id = 'gap-reader';
        INSERT INTO progress (reader_id, list_id, position, anchor_date)
        VALUES ('gap-reader', 2, 7, '2026-08-07');
        UPDATE progress SET position = 8 WHERE reader_id = 'gap-reader' AND list_id = 2;
        DELETE FROM progress WHERE reader_id = 'gap-reader' AND list_id = 2;
      `);
      expect(rows(db, "SELECT plan_revision FROM readers WHERE id = 'gap-reader'"))
        .toEqual([{ plan_revision: 3 }]);

      // Rollback safety wins over distinguishing an old deployed Worker from
      // a stale old tab: while Horner is active, the bridge remains
      // authoritative even after A -> B -> A.
      db.exec(`
        UPDATE reader_plans SET status = 'active'
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner';
        UPDATE reader_plans SET day_position = 411, anchor_date = '2026-08-07'
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner';
        UPDATE readers SET active_plan_id = 'horner', plan_switch_epoch = 1
        WHERE id = 'gap-reader';
        INSERT INTO progress (reader_id, list_id, position, anchor_date)
        VALUES ('gap-reader', 2, 41, '2025-01-01');
      `);
      expect(rows(db, `
        SELECT track_id, position, anchor_date FROM reader_plan_progress
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner' AND track_id = 'law'
      `)).toEqual([{ track_id: "law", position: 41, anchor_date: "2025-01-01" }]);
      expect(rows(db, `
        SELECT day_position, anchor_date FROM reader_plans
        WHERE reader_id = 'gap-reader' AND plan_id = 'horner'
      `)).toEqual([{ day_position: 0, anchor_date: "2025-01-01" }]);
      expect(rows(db, "SELECT plan_revision FROM readers WHERE id = 'gap-reader'"))
        .toEqual([{ plan_revision: 4 }]);
      expect(() => db.exec("UPDATE readers SET plan_write_token = '' WHERE id = 'gap-reader'"))
        .toThrow(/CHECK constraint failed/);
      expect(() => db.exec("UPDATE readers SET plan_switch_epoch = -1 WHERE id = 'gap-reader'"))
        .toThrow(/CHECK constraint failed/);
      expect(rows(db, "PRAGMA foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("removes retired plan state while restoring only a complete Horner plan", () => {
    const db = database();
    try {
      const files = migrationFiles();
      const cleanupIndex = files.findIndex((file) => file.startsWith("0020_"));
      expect(cleanupIndex).toBeGreaterThan(0);
      applyMigrations(db, cleanupIndex);
      db.exec(`
        INSERT INTO readers (id, created_at) VALUES
          ('restored', '2025-01-01'), ('damaged', '2025-01-01'), ('history', '2025-01-01');
        INSERT INTO progress (reader_id, list_id, position, anchor_date) VALUES
          ('restored', 1, 2, '2026-08-01'),
          ('restored', 2, 4, '2026-08-01'),
          ('restored', 3, 6, '2026-08-01'),
          ('restored', 4, 8, '2026-08-01'),
          ('restored', 5, 10, '2026-08-01'),
          ('restored', 6, 12, '2026-08-01'),
          ('restored', 7, 14, '2026-08-01'),
          ('restored', 8, 16, '2026-08-01'),
          ('restored', 9, 18, '2026-08-01'),
          ('restored', 10, 20, '2026-08-01');
        INSERT INTO progress (reader_id, list_id, position, anchor_date)
        VALUES ('damaged', 1, 7, '2026-08-01');
        INSERT INTO progress (reader_id, list_id, position, anchor_date) VALUES
          ('history', 1, 3, '2026-08-01'),
          ('history', 6, 5, '2026-08-01');

        UPDATE reader_plans SET status = 'paused'
        WHERE reader_id IN ('restored', 'damaged') AND plan_id = 'horner';
        INSERT INTO reader_plans (reader_id, plan_id, status, started_on) VALUES
          ('restored', 'gospels', 'active', '2026-07-01'),
          ('damaged', 'psalms', 'active', '2026-07-01'),
          ('history', 'gospels', 'paused', '2026-01-01');
        INSERT INTO reader_plans (
          reader_id, plan_id, status, started_on, completed_on
        ) VALUES ('history', 'psalms', 'finished', '2025-01-01', '2025-05-30');
        INSERT INTO reader_plan_progress (reader_id, plan_id, track_id, position)
        VALUES
          ('restored', 'gospels', 'gospels', 30),
          ('damaged', 'psalms', 'psalms', 40),
          ('history', 'gospels', 'gospels', 20),
          ('history', 'psalms', 'psalms', 10);
        UPDATE readers SET active_plan_id = 'gospels', plan_revision = 4,
          plan_write_token = 'stale', plan_switch_epoch = 2 WHERE id = 'restored';
        UPDATE readers SET active_plan_id = 'psalms', plan_revision = 8,
          plan_write_token = 'stale', plan_switch_epoch = 3 WHERE id = 'damaged';

        INSERT INTO delivery_claims (
          surface, destination_id, delivery_date, reader_id, plan_id, plan_revision
        ) VALUES ('email', 'retired@example.com', '2026-08-07', 'restored', 'gospels', 4);
        INSERT INTO plan_restart_receipts (
          reader_id, request_id, plan_id, expected_revision, resulting_revision, committed_on
        ) VALUES ('restored', 'restart', 'gospels', 3, 4, '2026-08-07');
        INSERT INTO plan_finish_receipts (
          reader_id, request_id, plan_id, expected_revision, resulting_revision, completed_on
        ) VALUES ('damaged', 'finish', 'psalms', 7, 8, '2026-08-07');
      `);
      const malformedReaders = [
        "extra-track", "bad-position", "bad-plan-anchor", "invalid-plan-anchor",
        "bad-track-anchor", "future-track-anchor",
        "fractional-count", "fractional-day", "invalid-start", "finished-horner",
        "null-plan-anchor", "null-track-anchor", "bad-status", "bad-completion",
      ];
      const insertLegacy = db.prepare(`
        INSERT INTO progress (reader_id, list_id, position, anchor_date)
        VALUES (?, ?, 0, '2026-08-01')
      `);
      for (const readerId of malformedReaders) {
        db.prepare("INSERT INTO readers (id, created_at) VALUES (?, '2025-01-01')").run(readerId);
        for (let listId = 1; listId <= 10; listId += 1) insertLegacy.run(readerId, listId);
        db.prepare("UPDATE reader_plans SET status = 'paused' WHERE reader_id = ? AND plan_id = 'horner'")
          .run(readerId);
        db.prepare(`INSERT INTO reader_plans (reader_id, plan_id, status, started_on)
          VALUES (?, 'gospels', 'active', '2026-07-01')`).run(readerId);
        db.prepare("UPDATE readers SET active_plan_id = 'gospels' WHERE id = ?").run(readerId);
      }
      db.exec(`
        INSERT INTO reader_plan_progress (
          reader_id, plan_id, track_id, position, anchor_date, completed_count
        ) VALUES ('extra-track', 'horner', 'unknown', 0, '2026-08-01', 0);
        UPDATE reader_plan_progress SET position = 89
          WHERE reader_id = 'bad-position' AND plan_id = 'horner' AND track_id = 'gospels';
        UPDATE reader_plans SET anchor_date = '2999-01-01'
          WHERE reader_id = 'bad-plan-anchor' AND plan_id = 'horner';
        UPDATE reader_plans SET anchor_date = 'not-a-date'
          WHERE reader_id = 'invalid-plan-anchor' AND plan_id = 'horner';
        UPDATE reader_plan_progress SET anchor_date = 'not-a-date'
          WHERE reader_id = 'bad-track-anchor' AND plan_id = 'horner' AND track_id = 'law';
        UPDATE reader_plan_progress SET anchor_date = '2999-01-01'
          WHERE reader_id = 'future-track-anchor' AND plan_id = 'horner' AND track_id = 'law';
        UPDATE reader_plan_progress SET completed_count = 1.5
          WHERE reader_id = 'fractional-count' AND plan_id = 'horner' AND track_id = 'acts';
        UPDATE reader_plans SET day_position = 1.5
          WHERE reader_id = 'fractional-day' AND plan_id = 'horner';
        UPDATE reader_plans SET started_on = 'not-a-date'
          WHERE reader_id = 'invalid-start' AND plan_id = 'horner';
        UPDATE reader_plans SET status = 'finished', completed_on = '2026-08-01'
          WHERE reader_id = 'finished-horner' AND plan_id = 'horner';
        UPDATE reader_plans SET anchor_date = NULL
          WHERE reader_id = 'null-plan-anchor' AND plan_id = 'horner';
        UPDATE reader_plan_progress SET anchor_date = NULL
          WHERE reader_id = 'null-track-anchor' AND plan_id = 'horner' AND track_id = 'psalms';
        PRAGMA ignore_check_constraints = ON;
        UPDATE reader_plans SET status = 'bogus'
          WHERE reader_id = 'bad-status' AND plan_id = 'horner';
        UPDATE reader_plans SET completed_on = '2026-08-01'
          WHERE reader_id = 'bad-completion' AND plan_id = 'horner';
        PRAGMA ignore_check_constraints = OFF;
      `);
      applyMigrations(db, files.length, cleanupIndex);

      expect(rows(db, `
        SELECT id, active_plan_id, plan_revision, plan_write_token, plan_switch_epoch
        FROM readers WHERE id IN ('restored', 'damaged') ORDER BY id
      `)).toEqual([
        { id: "damaged", active_plan_id: null, plan_revision: 9, plan_write_token: null, plan_switch_epoch: 4 },
        { id: "restored", active_plan_id: null, plan_revision: 5, plan_write_token: null, plan_switch_epoch: 3 },
      ]);
      expect(rows(db, `
        SELECT id, active_plan_id FROM readers
        WHERE id IN (${malformedReaders.map(() => "?").join(", ")}) ORDER BY id
      `, ...malformedReaders)).toEqual([...malformedReaders].sort().map((id) => ({ id, active_plan_id: null })));
      expect(rows(db, `SELECT plan_id FROM reader_plans WHERE plan_id IN ('gospels', 'psalms')`)).toEqual([]);
      expect(rows(db, `SELECT plan_id FROM reader_plan_progress WHERE plan_id IN ('gospels', 'psalms')`)).toEqual([]);
      expect(rows(db, `SELECT plan_id FROM delivery_claims WHERE plan_id IN ('gospels', 'psalms')`)).toEqual([]);
      expect(rows(db, `SELECT plan_id FROM plan_restart_receipts WHERE plan_id IN ('gospels', 'psalms')`)).toEqual([]);
      expect(rows(db, `SELECT plan_id FROM plan_finish_receipts WHERE plan_id IN ('gospels', 'psalms')`)).toEqual([]);
      expect(rows(db, `
        SELECT reader_id FROM reader_plans
        WHERE plan_id = 'horner' AND reader_id <> 'history'
      `)).toEqual([]);
      expect(rows(db, `SELECT reader_id FROM progress WHERE reader_id <> 'history'`)).toEqual([]);
      expect(rows(db, `
        SELECT track_id FROM reader_plan_progress
        WHERE reader_id = 'history' AND plan_id = 'horner'
          AND track_id IN ('gospels', 'psalms') ORDER BY track_id
      `)).toEqual([{ track_id: "gospels" }, { track_id: "psalms" }]);
      expect(rows(db, `
        SELECT r.id FROM readers r
        LEFT JOIN reader_plans rp
          ON rp.reader_id = r.id AND rp.plan_id = r.active_plan_id AND rp.status = 'active'
        WHERE r.active_plan_id IS NOT NULL AND rp.reader_id IS NULL
      `)).toEqual([]);
      expect(rows(db, `
        SELECT reader_id FROM reader_plans WHERE status = 'active'
        GROUP BY reader_id HAVING COUNT(*) <> 1
      `)).toEqual([]);
      expect(rows(db, "PRAGMA foreign_key_check")).toEqual([]);

      // The SQL is data-idempotent as well as ledger-idempotent.
      db.exec(readFileSync(join(MIGRATIONS, files[cleanupIndex]), "utf8"));
      expect(rows(db, `SELECT id, active_plan_id, plan_revision FROM readers
        WHERE id IN ('restored', 'damaged') ORDER BY id`)).toEqual([
        { id: "damaged", active_plan_id: null, plan_revision: 9 },
        { id: "restored", active_plan_id: null, plan_revision: 5 },
      ]);
    } finally {
      db.close();
    }
  });

  it("backfills representative pre-feature readers without changing legacy state", () => {
    const db = database();
    try {
      applyMigrations(db, 13);
      db.exec(`
        INSERT INTO readers (id, created_at, email, emails_enabled, last_emailed_on)
        VALUES ('veteran', '2024-01-02 03:04:05', 'reader@example.com', 1, '2026-08-06');
        INSERT INTO readers (id, created_at)
        VALUES ('partial', '2025-02-03 04:05:06');
        INSERT INTO readers (id, created_at)
        VALUES ('no-progress', '2026-03-04 05:06:07');
      `);
      const insertProgress = db.prepare(`
        INSERT INTO progress (
          reader_id, list_id, position, completed_count, anchor_date, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (let listId = 1; listId <= 10; listId += 1) {
        insertProgress.run(
          "veteran",
          listId,
          listId * 7,
          listId * 2,
          `2026-07-${String(listId).padStart(2, "0")}`,
          `2026-08-${String(listId).padStart(2, "0")} 12:00:00`,
        );
      }
      insertProgress.run("partial", 1, 27, 3, null, "2026-08-01 08:00:00");
      insertProgress.run("partial", 7, 9, 1, "2026-06-30", "2026-08-02 08:00:00");

      const before = rows<LegacyProgress>(db, `
        SELECT reader_id, list_id, position, completed_count, anchor_date, updated_at
        FROM progress ORDER BY reader_id, list_id
      `);
      applyMigrations(db, 15, 13);

      expect(rows(db, `
        SELECT id, active_plan_id, plan_revision FROM readers ORDER BY id
      `)).toEqual([
        { id: "no-progress", active_plan_id: "horner", plan_revision: 0 },
        { id: "partial", active_plan_id: "horner", plan_revision: 0 },
        { id: "veteran", active_plan_id: "horner", plan_revision: 0 },
      ]);
      expect(rows(db, `
        SELECT reader_id, plan_id, status, started_on, day_position, anchor_date, completed_on
        FROM reader_plans ORDER BY reader_id, plan_id
      `)).toEqual([
        { reader_id: "no-progress", plan_id: "horner", status: "active", started_on: "2026-03-04", day_position: 0, anchor_date: null, completed_on: null },
        { reader_id: "partial", plan_id: "horner", status: "active", started_on: "2025-02-03", day_position: 0, anchor_date: "2026-06-30", completed_on: null },
        { reader_id: "veteran", plan_id: "horner", status: "active", started_on: "2024-01-02", day_position: 0, anchor_date: "2026-07-10", completed_on: null },
      ]);
      expect(rows<LegacyProgress>(db, `
        SELECT reader_id, list_id, position, completed_count, anchor_date, updated_at
        FROM progress ORDER BY reader_id, list_id
      `)).toEqual(before);

      const copied = rows<{
        reader_id: string;
        track_id: string;
        position: number;
        completed_count: number;
        anchor_date: string | null;
        updated_at: string;
      }>(db, `
        SELECT reader_id, track_id, position, completed_count, anchor_date, updated_at
        FROM reader_plan_progress ORDER BY reader_id, track_id
      `);
      expect(copied).toHaveLength(before.length);
      const copiedByLegacyKey = new Map(copied.map((row) => [
        `${row.reader_id}:${TRACK_IDS.indexOf(row.track_id as typeof TRACK_IDS[number]) + 1}`,
        row,
      ]));
      for (const legacy of before) {
        expect(copiedByLegacyKey.get(`${legacy.reader_id}:${legacy.list_id}`)).toEqual({
          reader_id: legacy.reader_id,
          track_id: TRACK_IDS[legacy.list_id - 1],
          position: legacy.position,
          completed_count: legacy.completed_count,
          anchor_date: legacy.anchor_date,
          updated_at: legacy.updated_at,
        });
      }

      db.exec(`
        INSERT INTO reader_plans (
          reader_id, plan_id, status, started_on, completed_on
        ) VALUES
          ('veteran', 'chronological', 'paused', '2026-01-01', NULL),
          ('veteran', 'historical', 'finished', '2025-01-01', '2025-03-30');
      `);
      expect(rows(db, `
        SELECT plan_id, status, started_on, completed_on FROM reader_plans
        WHERE reader_id = 'veteran' ORDER BY plan_id
      `)).toEqual([
        { plan_id: "chronological", status: "paused", started_on: "2026-01-01", completed_on: null },
        { plan_id: "historical", status: "finished", started_on: "2025-01-01", completed_on: "2025-03-30" },
        { plan_id: "horner", status: "active", started_on: "2024-01-02", completed_on: null },
      ]);
      expect(() => db.exec(`
        INSERT INTO reader_plans (reader_id, plan_id, status, started_on)
        VALUES ('veteran', 'parallel', 'active', '2026-08-07');
      `)).toThrow(/UNIQUE constraint failed/);
      expect(() => db.exec(`
        INSERT INTO reader_plans (reader_id, plan_id, status, started_on)
        VALUES ('partial', 'bad-finish', 'finished', '2026-08-07');
      `)).toThrow(/CHECK constraint failed/);
      expect(() => db.exec(`
        INSERT INTO reader_plans (reader_id, plan_id, status, started_on)
        VALUES ('partial', 'bad-status', 'waiting', '2026-08-07');
      `)).toThrow(/CHECK constraint failed/);
      expect(() => db.exec(`
        INSERT INTO reader_plan_progress (
          reader_id, plan_id, track_id, position, anchor_date
        ) VALUES ('partial', 'horner', 'negative-track', -1, '2026-08-07');
      `)).toThrow(/CHECK constraint failed/);
      expect(() => db.exec(`
        INSERT INTO reader_plan_progress (
          reader_id, plan_id, track_id, position, anchor_date
        ) VALUES ('partial', 'missing-plan', 'track', 0, '2026-08-07');
      `)).toThrow(/FOREIGN KEY constraint failed/);

      const activePlanQuery = rows<{ detail: string }>(db, `
        EXPLAIN QUERY PLAN SELECT reader_id FROM reader_plans WHERE status = 'active'
      `).map(({ detail }) => detail).join("\n");
      expect(activePlanQuery).toContain("reader_plans_active_reader");
      const activeReaderQuery = rows<{ detail: string }>(db, `
        EXPLAIN QUERY PLAN SELECT id FROM readers
        WHERE active_plan_id = 'horner' ORDER BY id
      `).map(({ detail }) => detail).join("\n");
      expect(activeReaderQuery).toContain("readers_active_plan");
      const deliveryQuery = rows<{ detail: string }>(db, `
        EXPLAIN QUERY PLAN SELECT id FROM readers
        WHERE active_plan_id = 'horner' AND email IS NOT NULL AND emails_enabled = 1
        ORDER BY last_emailed_on
      `).map(({ detail }) => detail).join("\n");
      expect(deliveryQuery).toContain("readers_active_plan_email_delivery");

      // A partial legacy profile repaired by the old Worker is mirrored one
      // inserted list at a time, with stable identity rather than array order.
      db.exec(`
        INSERT INTO progress (reader_id, list_id, position, anchor_date)
        VALUES ('partial', 2, 33, '2026-07-04');
      `);
      expect(rows(db, `
        SELECT track_id, position, anchor_date FROM reader_plan_progress
        WHERE reader_id = 'partial' AND track_id = 'law'
      `)).toEqual([{ track_id: "law", position: 33, anchor_date: "2026-07-04" }]);

      // A finished plan keeps its frozen day/anchor while the reader pointer
      // becomes nullable; active pointer and status move in one transaction.
      db.exec(`
        BEGIN IMMEDIATE;
        UPDATE reader_plans SET status = 'finished', day_position = 88,
          anchor_date = '2026-08-07', completed_on = '2026-08-07'
        WHERE reader_id = 'no-progress' AND plan_id = 'horner';
        UPDATE readers SET active_plan_id = NULL WHERE id = 'no-progress';
        COMMIT;
      `);
      expect(rows(db, `
        SELECT r.active_plan_id, rp.status, rp.day_position, rp.anchor_date, rp.completed_on
        FROM readers r JOIN reader_plans rp ON rp.reader_id = r.id
        WHERE r.id = 'no-progress' AND rp.plan_id = 'horner'
      `)).toEqual([{
        active_plan_id: null,
        status: "finished",
        day_position: 88,
        anchor_date: "2026-08-07",
        completed_on: "2026-08-07",
      }]);
      expect(rows(db, `
        SELECT r.id, r.active_plan_id, rp.plan_id, rp.status
        FROM readers r JOIN reader_plans rp ON rp.reader_id = r.id
        WHERE (rp.status = 'active' AND r.active_plan_id IS NOT rp.plan_id)
           OR (rp.status <> 'active' AND r.active_plan_id = rp.plan_id)
      `)).toEqual([]);

      db.exec(`
        INSERT INTO readers (id, created_at) VALUES ('cascade-reader', '2026-08-07');
        INSERT INTO progress (reader_id, list_id, anchor_date)
        VALUES ('cascade-reader', 1, '2026-08-07');
        DELETE FROM readers WHERE id = 'cascade-reader';
      `);
      expect(rows(db, `SELECT * FROM reader_plans WHERE reader_id = 'cascade-reader'`)).toEqual([]);
      expect(rows(db, `SELECT * FROM reader_plan_progress WHERE reader_id = 'cascade-reader'`)).toEqual([]);

      // The old Worker can still select and update the unchanged legacy shape.
      expect(rows(db, `
        SELECT list_id, position, anchor_date FROM progress
        WHERE reader_id = 'veteran' ORDER BY list_id
      `)).toHaveLength(10);
      expect(rows(db, "PRAGMA foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("migrates fresh and pre-feature databases through Wrangler, then no-ops", { timeout: 120_000 }, () => {
    const project = mkdtempSync(join(tmpdir(), "brs-reading-plan-migrations-"));
    const migrations = join(project, "migrations");
    const config = join(project, "wrangler.jsonc");
    const preFeaturePersistence = join(project, "pre-feature-state");
    const freshPersistence = join(project, "fresh-state");
    mkdirSync(migrations);
    writeFileSync(config, JSON.stringify({
      name: "brs-reading-plan-migration-test",
      compatibility_date: "2026-08-03",
      d1_databases: [{
        binding: "DB",
        database_name: "readthebible-db",
        database_id: "0e7b9065-281f-4a5c-b3c5-61a13b65ec3d",
        migrations_dir: "migrations",
      }],
    }));
    const files = migrationFiles();
    for (const file of files.slice(0, 13)) copyFileSync(join(MIGRATIONS, file), join(migrations, file));

    const apply = (persistence: string): string => execFileSync(WRANGLER, [
      "d1", "migrations", "apply", "readthebible-db",
      "--local", "--persist-to", persistence, "--config", config,
    ], {
      cwd: project,
      encoding: "utf8",
      env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    const execute = (persistence: string, sql: string): string => execFileSync(WRANGLER, [
      "d1", "execute", "readthebible-db", "--local", "--persist-to", persistence,
      "--config", config, "--command", sql,
    ], {
      cwd: project,
      encoding: "utf8",
      env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    try {
      expect(apply(preFeaturePersistence)).toContain("0013_multiple_kindle_addresses.sql");
      execute(preFeaturePersistence, `
        INSERT INTO readers (id, created_at) VALUES ('wrangler-veteran', '2024-01-02');
        INSERT INTO progress (
          reader_id, list_id, position, completed_count, anchor_date, updated_at
        ) VALUES ('wrangler-veteran', 3, 41, 8, '2026-05-06', '2026-08-07 12:00:00');
      `);
      for (const file of files.slice(13)) copyFileSync(join(MIGRATIONS, file), join(migrations, file));
      const expandedApply = apply(preFeaturePersistence);
      expect(expandedApply).toContain("0014_reading_plan_state.sql");
      expect(expandedApply).toContain("0015_plan_revision.sql");
      const backfill = execute(preFeaturePersistence, `
        SELECT r.active_plan_id, r.plan_revision, rp.status, rp.anchor_date, rpp.track_id,
          rpp.position, rpp.completed_count, rpp.anchor_date AS track_anchor
        FROM readers r
        JOIN reader_plans rp ON rp.reader_id = r.id AND rp.plan_id = 'horner'
        JOIN reader_plan_progress rpp ON rpp.reader_id = r.id AND rpp.plan_id = 'horner'
        WHERE r.id = 'wrangler-veteran';
      `);
      for (const expected of ["horner", "active", "paul-hebrews", "41", "8", "2026-05-06"]) {
        expect(backfill).toContain(expected);
      }
      expect(apply(preFeaturePersistence)).toContain("No migrations to apply");

      const freshApply = apply(freshPersistence);
      expect(freshApply).toContain("0014_reading_plan_state.sql");
      expect(freshApply).toContain("0015_plan_revision.sql");
      execute(freshPersistence, "INSERT INTO readers (id) VALUES ('wrangler-fresh')");
      const fresh = execute(freshPersistence, `
        SELECT r.active_plan_id, rp.plan_id, rp.status
        FROM readers r JOIN reader_plans rp ON rp.reader_id = r.id
        WHERE r.id = 'wrangler-fresh';
      `);
      expect(fresh).toContain("horner");
      expect(fresh).toContain("active");
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});
