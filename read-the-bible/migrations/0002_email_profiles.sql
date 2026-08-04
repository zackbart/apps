ALTER TABLE readers ADD COLUMN email TEXT;
ALTER TABLE readers ADD COLUMN emails_enabled INTEGER NOT NULL DEFAULT 1 CHECK (emails_enabled IN (0, 1));
ALTER TABLE readers ADD COLUMN last_emailed_on TEXT;
ALTER TABLE progress ADD COLUMN anchor_date TEXT;

CREATE UNIQUE INDEX readers_email_unique ON readers(email) WHERE email IS NOT NULL;
