-- A reader can deliver the daily document to more than one Kindle. Delivery
-- state belongs to the destination: one unavailable device must not cause a
-- successful send to every other device to repeat on the next hourly retry.
CREATE TABLE kindle_addresses (
  reader_id TEXT NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_kindle_emailed_on TEXT,
  PRIMARY KEY (reader_id, email)
);

-- Carry the original single destination and its delivery marker forward.
INSERT INTO kindle_addresses (reader_id, email, sort_order, last_kindle_emailed_on)
SELECT id, kindle_email, 0, last_kindle_emailed_on
FROM readers
WHERE kindle_email IS NOT NULL;

CREATE INDEX kindle_addresses_delivery ON kindle_addresses(last_kindle_emailed_on, reader_id);
