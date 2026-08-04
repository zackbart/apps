ALTER TABLE readers ADD COLUMN email_content_preference TEXT NOT NULL DEFAULT 'link'
  CHECK (email_content_preference IN ('link', 'full'));
