ALTER TABLE readers ADD COLUMN kindle_email TEXT;
ALTER TABLE readers ADD COLUMN kindle_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (kindle_enabled IN (0, 1));
ALTER TABLE readers ADD COLUMN kindle_sender_confirmed INTEGER NOT NULL DEFAULT 0
  CHECK (kindle_sender_confirmed IN (0, 1));
ALTER TABLE readers ADD COLUMN last_kindle_emailed_on TEXT;
