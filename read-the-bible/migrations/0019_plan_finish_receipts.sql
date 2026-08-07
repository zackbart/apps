-- A finish receipt makes an explicit final-day transition safely retryable
-- after a response is lost.  The request UUID is scoped to one reader and
-- proves the exact plan/revision arguments that committed.
CREATE TABLE plan_finish_receipts (
  reader_id TEXT NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  expected_revision INTEGER NOT NULL CHECK (expected_revision >= 0),
  resulting_revision INTEGER NOT NULL CHECK (resulting_revision = expected_revision + 1),
  completed_on TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reader_id, request_id)
);

CREATE INDEX plan_finish_receipts_created
  ON plan_finish_receipts(created_at);
