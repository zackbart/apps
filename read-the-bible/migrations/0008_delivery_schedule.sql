-- Per-reader delivery schedule. Before this, both the rotation rollover and the
-- 5:00 send were hardcoded to America/Los_Angeles. The zone now governs both:
-- the day turns over at the reader's local midnight and the email and Kindle
-- document arrive at their local delivery_hour. Existing readers keep the old
-- behavior because the defaults are the old constants.
ALTER TABLE readers ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'America/Los_Angeles';
ALTER TABLE readers ADD COLUMN delivery_hour INTEGER NOT NULL DEFAULT 5
  CHECK (delivery_hour BETWEEN 0 AND 23);
