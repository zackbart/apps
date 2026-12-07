CREATE TABLE verses_with_translations (
  translation TEXT NOT NULL DEFAULT 'bsb',
  book_code TEXT NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (translation, book_code, chapter, verse)
) WITHOUT ROWID;

INSERT INTO verses_with_translations (translation, book_code, chapter, verse, text)
SELECT 'bsb', book_code, chapter, verse, text FROM verses;

DROP TABLE verses;
ALTER TABLE verses_with_translations RENAME TO verses;

ALTER TABLE readers ADD COLUMN translation_preference TEXT NOT NULL DEFAULT 'bsb'
  CHECK (translation_preference IN ('bsb', 'asv', 'esv', 'kjv', 'web'));
