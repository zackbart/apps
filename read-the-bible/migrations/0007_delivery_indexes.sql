CREATE INDEX readers_email_delivery ON readers(last_emailed_on)
  WHERE email IS NOT NULL AND emails_enabled = 1;

CREATE INDEX readers_kindle_delivery ON readers(last_kindle_emailed_on)
  WHERE kindle_email IS NOT NULL AND kindle_enabled = 1 AND kindle_sender_confirmed = 1;
