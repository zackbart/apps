-- Daily push notifications for readers who installed the app. A push
-- subscription belongs to one browser on one device, not to a reader, so a
-- reader with a phone and a laptop has a row for each and each is tracked
-- separately: the endpoint is what the push service knows, and it is what goes
-- stale when an app is deleted or a browser rotates its keys.
--
-- last_pushed_on carries the same idempotency as last_emailed_on, but per
-- subscription rather than per reader, so one device failing does not cost the
-- other one its notification for the day.
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  reader_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  last_pushed_on TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (reader_id) REFERENCES readers(id) ON DELETE CASCADE
);

-- Deleting a reader's devices, and the hourly sweep for what is due.
CREATE INDEX push_subscriptions_reader ON push_subscriptions(reader_id);
CREATE INDEX push_subscriptions_delivery ON push_subscriptions(last_pushed_on);
