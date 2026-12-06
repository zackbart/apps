-- Directed friendships keep sharing choices independent in each direction.
CREATE TABLE friend_invites (
  token_hash TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  accepted_by TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX friend_invites_owner_idx ON friend_invites(owner_id, created_at);
CREATE TABLE share_rules (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rules_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, viewer_id),
  CHECK (owner_id != viewer_id)
);
CREATE INDEX share_rules_viewer_idx ON share_rules(viewer_id, owner_id);
CREATE TABLE shared_entries (
  owner_id TEXT NOT NULL,
  viewer_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('meal','day')),
  source_id TEXT NOT NULL,
  fields_json TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, viewer_id, kind, source_id),
  FOREIGN KEY (owner_id, viewer_id) REFERENCES share_rules(owner_id, viewer_id) ON DELETE CASCADE
);
-- Objects are private; bytes are served only after checking current rules.
CREATE TABLE meal_photos (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  PRIMARY KEY (owner_id, source_id)
);
