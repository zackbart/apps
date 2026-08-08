-- Emergency recovery for a confirmed Email Service outage on the first
-- production delivery day. Replace YYYY-MM-DD with the affected Pacific date.
--
-- Retry only claims that the Worker recorded as definitely failed. Never reset
-- `attempted` claims: the provider may have accepted those before its response
-- was lost, and retrying them could send duplicates. These statements are
-- ordered so an interrupted run is safe to repeat.

UPDATE readers
SET last_emailed_on = NULL
WHERE last_emailed_on = 'YYYY-MM-DD'
  AND EXISTS (
    SELECT 1 FROM delivery_claims dc
    WHERE dc.reader_id = readers.id
      AND dc.surface = 'email'
      AND dc.delivery_date = 'YYYY-MM-DD'
      AND dc.status = 'failed'
  );

UPDATE readers
SET last_kindle_emailed_on = NULL
WHERE last_kindle_emailed_on = 'YYYY-MM-DD'
  AND EXISTS (
    SELECT 1 FROM delivery_claims dc
    WHERE dc.reader_id = readers.id
      AND dc.surface = 'kindle'
      AND dc.delivery_date = 'YYYY-MM-DD'
      AND dc.status = 'failed'
  );

UPDATE kindle_addresses
SET last_kindle_emailed_on = NULL
WHERE last_kindle_emailed_on = 'YYYY-MM-DD'
  AND EXISTS (
    SELECT 1 FROM delivery_claims dc
    WHERE dc.surface = 'kindle'
      AND dc.destination_id = kindle_addresses.reader_id || ':' || kindle_addresses.email
      AND dc.delivery_date = 'YYYY-MM-DD'
      AND dc.status = 'failed'
  );

DELETE FROM delivery_claims
WHERE delivery_date = 'YYYY-MM-DD'
  AND surface IN ('email', 'kindle')
  AND status = 'failed';
