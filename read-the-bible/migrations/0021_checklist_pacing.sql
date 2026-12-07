-- Checklist pacing freezes the active plan clock until the reader explicitly
-- turns to the next set. Calendar pacing remains the default for every
-- existing and future plan row.
-- Rolling back to a pre-0021 Worker is intentionally lossy for manual readers:
-- older code interprets the materialized manual anchor as a calendar origin.
ALTER TABLE reader_plans ADD COLUMN pacing TEXT NOT NULL DEFAULT 'calendar'
  CHECK (pacing IN ('calendar', 'manual'));

-- A check belongs to one materialized set and one concrete chapter. Including
-- the set position prevents a delayed offline write from a previous cycle from
-- checking the same repeating track position years later.
CREATE TABLE reader_plan_checks (
  reader_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  set_position INTEGER NOT NULL CHECK (set_position >= 0),
  track_id TEXT NOT NULL CHECK (length(track_id) > 0),
  position INTEGER NOT NULL CHECK (position >= 0),
  book_code TEXT NOT NULL CHECK (length(book_code) > 0),
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (
    reader_id, plan_id, set_position, track_id, position, book_code, chapter
  ),
  FOREIGN KEY (reader_id, plan_id)
    REFERENCES reader_plans(reader_id, plan_id) ON DELETE CASCADE
) WITHOUT ROWID;

-- Advancing changes every track at once. A receipt makes a retry after a lost
-- response return the committed result instead of skipping another set.
CREATE TABLE checklist_advance_receipts (
  reader_id TEXT NOT NULL,
  request_id TEXT NOT NULL CHECK (length(request_id) > 0),
  plan_id TEXT NOT NULL CHECK (length(plan_id) > 0),
  expected_revision INTEGER NOT NULL CHECK (expected_revision >= 0),
  resulting_revision INTEGER NOT NULL CHECK (resulting_revision = expected_revision + 1),
  resulting_set_position INTEGER NOT NULL CHECK (resulting_set_position >= 0),
  committed_on TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reader_id, request_id),
  FOREIGN KEY (reader_id) REFERENCES readers(id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX checklist_advance_receipts_created
  ON checklist_advance_receipts(created_at);
