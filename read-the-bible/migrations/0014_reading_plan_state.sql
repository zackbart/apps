-- Expand-only reading-plan storage. The deployed Worker continues to use the
-- legacy progress table while this migration rolls out; issue #74 moves reads
-- and writes to the new tables. Do not remove or narrow legacy columns here.

-- NULL means no plan is scheduled after a finite plan is explicitly finished.
-- The constant default keeps every existing reader, plus readers inserted by
-- the old Worker during the deploy gap, active on the published Horner plan.
ALTER TABLE readers ADD COLUMN active_plan_id TEXT DEFAULT 'horner'
  CHECK (active_plan_id IS NULL OR length(active_plan_id) > 0);

CREATE TABLE reader_plans (
  reader_id TEXT NOT NULL,
  plan_id TEXT NOT NULL CHECK (length(plan_id) > 0),
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'finished')),
  started_on TEXT NOT NULL DEFAULT (date('now')),
  -- Zero-based plan day plus its virtual-clock anchor. Switching materializes
  -- the current value and resets the anchor, so paused plans stay frozen.
  day_position INTEGER NOT NULL DEFAULT 0 CHECK (day_position >= 0),
  anchor_date TEXT,
  completed_on TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reader_id, plan_id),
  FOREIGN KEY (reader_id) REFERENCES readers(id) ON DELETE CASCADE,
  CHECK (
    (status = 'finished' AND completed_on IS NOT NULL)
    OR (status IN ('active', 'paused') AND completed_on IS NULL)
  )
) WITHOUT ROWID;

-- One reader may keep any number of paused and finished plans, but only one
-- can be active. This partial unique index is also the active-plan lookup used
-- when the Worker cuts over.
CREATE UNIQUE INDEX reader_plans_active_reader
  ON reader_plans(reader_id) WHERE status = 'active';

CREATE TABLE reader_plan_progress (
  reader_id TEXT NOT NULL,
  plan_id TEXT NOT NULL CHECK (length(plan_id) > 0),
  track_id TEXT NOT NULL CHECK (length(track_id) > 0),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  anchor_date TEXT,
  -- This legacy counter is not part of virtual rotation math. Carrying it
  -- forward makes the compatibility backfill lossless until cleanup.
  completed_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_count >= 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reader_id, plan_id, track_id),
  FOREIGN KEY (reader_id, plan_id)
    REFERENCES reader_plans(reader_id, plan_id) ON DELETE CASCADE
) WITHOUT ROWID;

-- Filters plan-aware delivery sweeps without replacing the indexes that the
-- old Worker still uses. Kindle and push sweeps retain their destination-first
-- indexes and join readers by its primary key.
CREATE INDEX readers_active_plan
  ON readers(active_plan_id, id) WHERE active_plan_id IS NOT NULL;
CREATE INDEX readers_active_plan_email_delivery
  ON readers(active_plan_id, last_emailed_on, id)
  WHERE active_plan_id IS NOT NULL AND email IS NOT NULL AND emails_enabled = 1;

-- Every pre-feature reader remains active on Horner. created_at is the only
-- durable original start signal; per-track anchor dates may have moved as the
-- reader adjusted their virtual position.
INSERT INTO reader_plans (
  reader_id, plan_id, status, started_on, day_position, anchor_date,
  completed_on, updated_at
)
SELECT r.id, 'horner', 'active', date(r.created_at), 0,
  (SELECT MAX(p.anchor_date) FROM progress p WHERE p.reader_id = r.id),
  NULL, CURRENT_TIMESTAMP
FROM readers r;

-- Stable IDs come from the immutable `horner` catalog added in #72. The CASE
-- is deliberately explicit: legacy numeric order never becomes the new key.
INSERT INTO reader_plan_progress (
  reader_id, plan_id, track_id, position, anchor_date, completed_count, updated_at
)
SELECT reader_id, 'horner',
  CASE list_id
    WHEN 1 THEN 'gospels'
    WHEN 2 THEN 'law'
    WHEN 3 THEN 'paul-hebrews'
    WHEN 4 THEN 'letters'
    WHEN 5 THEN 'wisdom'
    WHEN 6 THEN 'psalms'
    WHEN 7 THEN 'proverbs'
    WHEN 8 THEN 'history'
    WHEN 9 THEN 'prophets'
    WHEN 10 THEN 'acts'
  END ,
  position, anchor_date, completed_count, updated_at
FROM progress;

-- Compatibility bridge for readers created by the old Worker after this
-- migration but before #74 deploys. These triggers only mirror Horner legacy
-- writes; they do not make daily position updates or invent another clock.
CREATE TRIGGER readers_default_horner_plan
AFTER INSERT ON readers
WHEN NEW.active_plan_id = 'horner'
BEGIN
  INSERT OR IGNORE INTO reader_plans (
    reader_id, plan_id, status, started_on, day_position, anchor_date,
    completed_on, updated_at
  ) VALUES (
    NEW.id, 'horner', 'active', date(NEW.created_at), 0, NULL,
    NULL, CURRENT_TIMESTAMP
  );
END;

CREATE TRIGGER progress_insert_horner_plan
AFTER INSERT ON progress
WHEN (SELECT active_plan_id FROM readers WHERE id = NEW.reader_id) = 'horner'
BEGIN
  INSERT INTO reader_plan_progress (
    reader_id, plan_id, track_id, position, anchor_date, completed_count, updated_at
  ) VALUES (
    NEW.reader_id, 'horner',
    CASE NEW.list_id
      WHEN 1 THEN 'gospels'
      WHEN 2 THEN 'law'
      WHEN 3 THEN 'paul-hebrews'
      WHEN 4 THEN 'letters'
      WHEN 5 THEN 'wisdom'
      WHEN 6 THEN 'psalms'
      WHEN 7 THEN 'proverbs'
      WHEN 8 THEN 'history'
      WHEN 9 THEN 'prophets'
      WHEN 10 THEN 'acts'
    END ,
    NEW.position, NEW.anchor_date, NEW.completed_count, NEW.updated_at
  )
  ON CONFLICT (reader_id, plan_id, track_id) DO UPDATE SET
    position = excluded.position,
    anchor_date = excluded.anchor_date,
    completed_count = excluded.completed_count,
    updated_at = excluded.updated_at;
  UPDATE reader_plans SET
    anchor_date = (SELECT MAX(anchor_date) FROM progress WHERE reader_id = NEW.reader_id),
    updated_at = CURRENT_TIMESTAMP
  WHERE reader_id = NEW.reader_id AND plan_id = 'horner';
END;

CREATE TRIGGER progress_update_horner_plan
AFTER UPDATE OF position, anchor_date, completed_count, updated_at ON progress
WHEN (SELECT active_plan_id FROM readers WHERE id = NEW.reader_id) = 'horner'
BEGIN
  INSERT INTO reader_plan_progress (
    reader_id, plan_id, track_id, position, anchor_date, completed_count, updated_at
  ) VALUES (
    NEW.reader_id, 'horner',
    CASE NEW.list_id
      WHEN 1 THEN 'gospels'
      WHEN 2 THEN 'law'
      WHEN 3 THEN 'paul-hebrews'
      WHEN 4 THEN 'letters'
      WHEN 5 THEN 'wisdom'
      WHEN 6 THEN 'psalms'
      WHEN 7 THEN 'proverbs'
      WHEN 8 THEN 'history'
      WHEN 9 THEN 'prophets'
      WHEN 10 THEN 'acts'
    END ,
    NEW.position, NEW.anchor_date, NEW.completed_count, NEW.updated_at
  )
  ON CONFLICT (reader_id, plan_id, track_id) DO UPDATE SET
    position = excluded.position,
    anchor_date = excluded.anchor_date,
    completed_count = excluded.completed_count,
    updated_at = excluded.updated_at;
  UPDATE reader_plans SET
    anchor_date = (SELECT MAX(anchor_date) FROM progress WHERE reader_id = NEW.reader_id),
    updated_at = CURRENT_TIMESTAMP
  WHERE reader_id = NEW.reader_id AND plan_id = 'horner';
END;

CREATE TRIGGER progress_delete_horner_plan
AFTER DELETE ON progress
WHEN (SELECT active_plan_id FROM readers WHERE id = OLD.reader_id) = 'horner'
BEGIN
  DELETE FROM reader_plan_progress
  WHERE reader_id = OLD.reader_id AND plan_id = 'horner'
    AND track_id = CASE OLD.list_id
      WHEN 1 THEN 'gospels'
      WHEN 2 THEN 'law'
      WHEN 3 THEN 'paul-hebrews'
      WHEN 4 THEN 'letters'
      WHEN 5 THEN 'wisdom'
      WHEN 6 THEN 'psalms'
      WHEN 7 THEN 'proverbs'
      WHEN 8 THEN 'history'
      WHEN 9 THEN 'prophets'
      WHEN 10 THEN 'acts'
    END ;
  UPDATE reader_plans SET
    anchor_date = (SELECT MAX(anchor_date) FROM progress WHERE reader_id = OLD.reader_id),
    updated_at = CURRENT_TIMESTAMP
  WHERE reader_id = OLD.reader_id AND plan_id = 'horner';
END;

-- Deferred cleanup: keep `progress`, its columns, and the compatibility
-- triggers through the plan-aware Worker rollout and a later verified release.
-- Contracting that legacy surface requires a separate migration after no
-- deployed Worker version can read or write it.
