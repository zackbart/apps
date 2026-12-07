-- A restart receipt proves that one exact client operation committed. Receipts
-- are retained for 30 days; after that, a lost-response retry is treated as a
-- stale request instead of being inferred from the current plan shape.
CREATE TABLE plan_restart_receipts (
  reader_id TEXT NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  expected_revision INTEGER NOT NULL CHECK (expected_revision >= 0),
  resulting_revision INTEGER NOT NULL CHECK (resulting_revision = expected_revision + 1),
  committed_on TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reader_id, request_id)
);

CREATE INDEX plan_restart_receipts_created
  ON plan_restart_receipts(created_at);
