-- The standalone Gospels and Psalms plans were preview-only and are no longer
-- part of the application catalog. A reader whose pointer still names either
-- plan returns to the plan picker. Remove dormant Horner state too so either
-- public plan can subsequently start through the normal clean Day 1 path.
-- Preview had no persisted retired-plan rows when this shipped, so avoiding a
-- timezone-sensitive restoration heuristic is both simpler and safer.
DELETE FROM reader_plans
WHERE plan_id = 'horner'
  AND reader_id IN (
    SELECT id FROM readers WHERE active_plan_id IN ('gospels', 'psalms')
  );
DELETE FROM progress
WHERE reader_id IN (
  SELECT id FROM readers WHERE active_plan_id IN ('gospels', 'psalms')
);

-- This is a server-side plan transition. Invalidate stale client mutations and
-- cached snapshots while clearing every retired active pointer.
UPDATE readers
SET active_plan_id = NULL,
    plan_revision = plan_revision + 1,
    plan_write_token = NULL,
    plan_switch_epoch = plan_switch_epoch + 1
WHERE active_plan_id IN ('gospels', 'psalms');

-- Remove both current state and idempotency/history records. Progress is
-- deleted by reader_plans' ON DELETE CASCADE. Horner state belonging to every
-- reader outside this retired-active reset remains untouched.
DELETE FROM delivery_claims WHERE plan_id IN ('gospels', 'psalms');
DELETE FROM plan_restart_receipts WHERE plan_id IN ('gospels', 'psalms');
DELETE FROM plan_finish_receipts WHERE plan_id IN ('gospels', 'psalms');
DELETE FROM reader_plans WHERE plan_id IN ('gospels', 'psalms');
