CREATE TABLE readers (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE progress (
  reader_id TEXT NOT NULL,
  list_id INTEGER NOT NULL CHECK (list_id BETWEEN 1 AND 10),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  completed_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_count >= 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reader_id, list_id),
  FOREIGN KEY (reader_id) REFERENCES readers(id) ON DELETE CASCADE
);

CREATE TABLE verses (
  book_code TEXT NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (book_code, chapter, verse)
) WITHOUT ROWID;

