-- Server-held state for the clarification loop. A draft exists only while an
-- analysis has open questions; confirming or answering converts it into a
-- meal and deletes it in the same batch. consumed_at/consumed_date are
-- captured at intake so a draft confirmed hours later keeps its meal time.
CREATE TABLE meal_drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  description TEXT,
  analysis_json TEXT NOT NULL,
  consumed_at TEXT NOT NULL,
  consumed_date TEXT NOT NULL,
  meal_type TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX meal_drafts_user_idx ON meal_drafts(user_id, created_at DESC);
