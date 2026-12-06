-- One row per MCP client a person approved. MCP requests check this table, so
-- revocation here holds even if the OAuth store later restores the grant.
CREATE TABLE mcp_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  client_domain TEXT,
  redirect_host TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX mcp_connections_user_idx ON mcp_connections(user_id, created_at);
