-- A finite plan's completion note is independent from daily delivery. Setting
-- this before send makes the completion email at-most-once even across cron
-- retries; NULL remains eligible after the plan is atomically finished.
ALTER TABLE reader_plans ADD COLUMN completion_notified_on TEXT;

CREATE INDEX reader_plans_completion_delivery
  ON reader_plans(completion_notified_on, reader_id)
  WHERE status = 'finished' AND completion_notified_on IS NULL;

-- Provider calls cannot participate in a D1 transaction. A durable claim is
-- therefore the idempotency boundary: only its winner may call the provider,
-- and failures are terminal so a successful side effect followed by a lost
-- response can never be retried as a duplicate.
CREATE TABLE delivery_claims (
  surface TEXT NOT NULL CHECK (surface IN ('email', 'kindle', 'push', 'completion')),
  destination_id TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  reader_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_revision INTEGER NOT NULL CHECK (plan_revision >= 0),
  status TEXT NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'sent', 'failed')),
  claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  PRIMARY KEY (surface, destination_id, delivery_date),
  FOREIGN KEY (reader_id) REFERENCES readers(id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX delivery_claims_reader_inflight
  ON delivery_claims(reader_id, status) WHERE status = 'claimed';
