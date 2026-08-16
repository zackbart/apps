-- Meal time model: consumed_at (when eaten, editable), created_at (when logged),
-- updated_at (last edit) — all UTC ISO strings. consumed_date is the local
-- calendar day assigned from consumed_at + the user's timezone at write time.
-- It is a stored business fact, not a cache: day queries never recompute it.
ALTER TABLE meals ADD COLUMN consumed_at TEXT;
ALTER TABLE meals ADD COLUMN updated_at TEXT;
ALTER TABLE meals ADD COLUMN consumed_date TEXT;

UPDATE meals SET consumed_at = created_at WHERE consumed_at IS NULL;
-- UTC-day approximation; scripts/backfill-meal-dates.ts regenerates the
-- timezone-correct values (SQLite cannot do IANA timezone math).
UPDATE meals SET consumed_date = substr(created_at, 1, 10) WHERE consumed_date IS NULL;

CREATE INDEX meals_user_consumed_date_idx ON meals(user_id, consumed_date);
CREATE INDEX meals_user_consumed_at_idx ON meals(user_id, consumed_at DESC);

-- The user's home timezone. Resolution order: X-Timezone header > this > DEFAULT_TIMEZONE.
-- Channels without headers (SMS, MCP) rely on it for day boundaries.
ALTER TABLE user_settings ADD COLUMN timezone TEXT;

-- Day totals are now aggregated from meals on read; the rollup table and its
-- increment/decrement bookkeeping are gone. daily_budgets and daily_health stay:
-- they hold independent daily facts, not cached meal totals.
DROP TABLE IF EXISTS daily_summaries;

-- Workouts and the crew/challenge social features are cut from the preview scope.
DROP TABLE IF EXISTS planned_workouts;
DROP TABLE IF EXISTS strength_sessions;
DROP TABLE IF EXISTS crews;
DROP TABLE IF EXISTS crew_memberships;
DROP TABLE IF EXISTS challenges;
DROP TABLE IF EXISTS challenge_participants;
DROP TABLE IF EXISTS reactions;
