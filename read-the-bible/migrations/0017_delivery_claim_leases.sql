-- A reservation may be abandoned before any provider call. Give that phase a
-- bounded lease so another cron can safely reclaim it. Once a provider attempt
-- begins it is terminal for idempotency purposes, but its reader-wide mutation
-- guard also expires so an interrupted Worker cannot freeze the profile.
ALTER TABLE delivery_claims RENAME TO delivery_claims_unleased;

CREATE TABLE delivery_claims (
  surface TEXT NOT NULL CHECK (surface IN ('email', 'kindle', 'push', 'completion')),
  destination_id TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  reader_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_revision INTEGER NOT NULL CHECK (plan_revision >= 0),
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'attempted', 'sent', 'failed')),
  claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_expires_at TEXT NOT NULL DEFAULT (datetime('now', '+10 minutes')),
  finished_at TEXT,
  PRIMARY KEY (surface, destination_id, delivery_date),
  FOREIGN KEY (reader_id) REFERENCES readers(id) ON DELETE CASCADE
) WITHOUT ROWID;

-- Existing claimed rows may already have crossed the provider boundary. Treat
-- them as attempted (never reclaimable) while bounding their mutation lock.
INSERT INTO delivery_claims (
  surface, destination_id, delivery_date, reader_id, plan_id, plan_revision,
  status, claimed_at, lease_expires_at, finished_at
)
SELECT surface, destination_id, delivery_date, reader_id, plan_id, plan_revision,
       CASE status WHEN 'claimed' THEN 'attempted' ELSE status END ,
       claimed_at, datetime(claimed_at, '+10 minutes'), finished_at
FROM delivery_claims_unleased;

DROP TABLE delivery_claims_unleased;

CREATE INDEX delivery_claims_reader_inflight
  ON delivery_claims(reader_id, status, lease_expires_at)
  WHERE status IN ('reserved', 'attempted');
