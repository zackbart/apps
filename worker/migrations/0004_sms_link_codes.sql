CREATE TABLE sms_link_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX sms_link_codes_phone_expiry_idx ON sms_link_codes(phone_hash,expires_at);
CREATE UNIQUE INDEX sms_identities_user_idx ON sms_identities(user_id);
