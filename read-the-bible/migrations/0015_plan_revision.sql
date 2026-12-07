-- Optimistic-concurrency token for every plan-state mutation. D1 batches are
-- atomic, but a Worker must read state before it can materialize virtual
-- positions. Guarding the batch with this revision prevents a stale request
-- from mixing its computed writes with a newer switch or progress change.
ALTER TABLE readers ADD COLUMN plan_revision INTEGER NOT NULL DEFAULT 0
  CHECK (plan_revision >= 0);

-- Held only inside one atomic new-Worker batch. A request-specific token means
-- a losing batch cannot mistake another writer's lock for its own. The legacy
-- bridge continues to mirror while a token is held, but its revision triggers
-- do not make the authoritative batch invalidate itself. A rollback also
-- rolls the token back.
ALTER TABLE readers ADD COLUMN plan_write_token TEXT
  CHECK (plan_write_token IS NULL OR length(plan_write_token) > 0);

-- Once a reader has switched plans, a tokenless Horner request is ambiguous
-- after A -> B -> A. New keyed requests carry plan_revision; the new Worker's
-- tokenless compatibility endpoints remain available only while this is zero.
-- Database bridges stay active for deliberate rollback to the old Worker.
ALTER TABLE readers ADD COLUMN plan_switch_epoch INTEGER NOT NULL DEFAULT 0
  CHECK (plan_switch_epoch >= 0);

-- Replace 0014's bridge now that a request token exists. Legacy rows always
-- mirror while Horner is active. A tokenless old-Worker write also makes the
-- legacy origin clock canonical for the plan row; a token-held new-Worker
-- batch leaves that row alone and writes its coherent plan clock itself.
DROP TRIGGER progress_insert_horner_plan;
DROP TRIGGER progress_update_horner_plan;
DROP TRIGGER progress_delete_horner_plan;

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
    day_position = 0,
    anchor_date = (SELECT MAX(anchor_date) FROM progress WHERE reader_id = NEW.reader_id),
    updated_at = CURRENT_TIMESTAMP
  WHERE reader_id = NEW.reader_id AND plan_id = 'horner'
    AND (SELECT plan_write_token FROM readers WHERE id = NEW.reader_id) IS NULL;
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
    day_position = 0,
    anchor_date = (SELECT MAX(anchor_date) FROM progress WHERE reader_id = NEW.reader_id),
    updated_at = CURRENT_TIMESTAMP
  WHERE reader_id = NEW.reader_id AND plan_id = 'horner'
    AND (SELECT plan_write_token FROM readers WHERE id = NEW.reader_id) IS NULL;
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
    day_position = 0,
    anchor_date = (SELECT MAX(anchor_date) FROM progress WHERE reader_id = OLD.reader_id),
    updated_at = CURRENT_TIMESTAMP
  WHERE reader_id = OLD.reader_id AND plan_id = 'horner'
    AND (SELECT plan_write_token FROM readers WHERE id = OLD.reader_id) IS NULL;
END;

-- The 0014 bridge predates optimistic concurrency. These companion triggers
-- make an old Worker write visible to a new Worker's CAS. New-Worker mirror
-- writes hold plan_write_token and therefore advance the revision exactly
-- once, in their own final CAS, rather than once per Horner track.
CREATE TRIGGER progress_insert_plan_revision
AFTER INSERT ON progress
WHEN (SELECT active_plan_id FROM readers WHERE id = NEW.reader_id) = 'horner'
  AND (SELECT plan_write_token FROM readers WHERE id = NEW.reader_id) IS NULL
BEGIN
  UPDATE readers SET plan_revision = plan_revision + 1 WHERE id = NEW.reader_id;
END;

CREATE TRIGGER progress_update_plan_revision
AFTER UPDATE OF position, anchor_date, completed_count, updated_at ON progress
WHEN (SELECT active_plan_id FROM readers WHERE id = NEW.reader_id) = 'horner'
  AND (SELECT plan_write_token FROM readers WHERE id = NEW.reader_id) IS NULL
BEGIN
  UPDATE readers SET plan_revision = plan_revision + 1 WHERE id = NEW.reader_id;
END;

CREATE TRIGGER progress_delete_plan_revision
AFTER DELETE ON progress
WHEN (SELECT active_plan_id FROM readers WHERE id = OLD.reader_id) = 'horner'
  AND (SELECT plan_write_token FROM readers WHERE id = OLD.reader_id) IS NULL
BEGIN
  UPDATE readers SET plan_revision = plan_revision + 1 WHERE id = OLD.reader_id;
END;
