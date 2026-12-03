-- Channel-neutral clarification state for asynchronous clients such as
-- iMessage. The meal is already saved with the model's stated assumption;
-- answering the prompt refines that saved meal. Transport processes only
-- deliver prompts and choices, so restarts cannot lose workflow state.
CREATE TABLE channel_prompts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  source_message_id TEXT NOT NULL,
  target_meal_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  question_text TEXT NOT NULL,
  poll_title TEXT NOT NULL,
  options_json TEXT NOT NULL,
  assumed TEXT NOT NULL,
  poll_guid TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','processing','answered','accepted','cancelled','expired','failed')),
  answer TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  answered_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (target_meal_id) REFERENCES meals(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX channel_prompts_source_idx ON channel_prompts(user_id, channel, source_message_id);
CREATE UNIQUE INDEX channel_prompts_poll_guid_idx ON channel_prompts(channel, poll_guid) WHERE poll_guid IS NOT NULL;
CREATE INDEX channel_prompts_open_idx ON channel_prompts(user_id, channel, status, expires_at DESC);
