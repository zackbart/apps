-- SQLite cannot widen a CHECK constraint in place. Rebuild readers while
-- preserving every profile and let the deferred child references resolve to
-- the replacement table at commit.
PRAGMA defer_foreign_keys = true;

-- Dropping a parent table runs ON DELETE actions even while constraints are
-- deferred. Keep the two child tables' rows aside so no reader state or push
-- subscription is lost during the rebuild.
CREATE TABLE progress_before_reader_rebuild AS SELECT * FROM progress;
CREATE TABLE push_subscriptions_before_reader_rebuild AS SELECT * FROM push_subscriptions;

CREATE TABLE readers_with_more_translations (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  email TEXT,
  emails_enabled INTEGER NOT NULL DEFAULT 1 CHECK (emails_enabled IN (0, 1)),
  last_emailed_on TEXT,
  font_preference TEXT NOT NULL DEFAULT 'lexend'
    CHECK (font_preference IN ('lexend', 'crimson-pro', 'lora', 'eb-garamond', 'cardo')),
  translation_preference TEXT NOT NULL DEFAULT 'bsb'
    CHECK (translation_preference IN ('bsb', 'asv', 'csb', 'esv', 'kjv', 'nasb', 'nlt', 'web')),
  kindle_email TEXT,
  kindle_enabled INTEGER NOT NULL DEFAULT 0 CHECK (kindle_enabled IN (0, 1)),
  kindle_sender_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (kindle_sender_confirmed IN (0, 1)),
  last_kindle_emailed_on TEXT,
  email_content_preference TEXT NOT NULL DEFAULT 'link'
    CHECK (email_content_preference IN ('link', 'full')),
  time_zone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  delivery_hour INTEGER NOT NULL DEFAULT 5 CHECK (delivery_hour BETWEEN 0 AND 23),
  onboarding TEXT
);

INSERT INTO readers_with_more_translations
SELECT id, created_at, email, emails_enabled, last_emailed_on, font_preference,
       translation_preference, kindle_email, kindle_enabled,
       kindle_sender_confirmed, last_kindle_emailed_on,
       email_content_preference, time_zone, delivery_hour, onboarding
FROM readers;

DROP TABLE readers;
ALTER TABLE readers_with_more_translations RENAME TO readers;

INSERT INTO progress SELECT * FROM progress_before_reader_rebuild;
INSERT INTO push_subscriptions SELECT * FROM push_subscriptions_before_reader_rebuild;
DROP TABLE progress_before_reader_rebuild;
DROP TABLE push_subscriptions_before_reader_rebuild;

CREATE UNIQUE INDEX readers_email_unique ON readers(email) WHERE email IS NOT NULL;
CREATE INDEX readers_email_delivery ON readers(last_emailed_on)
  WHERE email IS NOT NULL AND emails_enabled = 1;
CREATE INDEX readers_kindle_delivery ON readers(last_kindle_emailed_on)
  WHERE kindle_email IS NOT NULL AND kindle_enabled = 1 AND kindle_sender_confirmed = 1;
