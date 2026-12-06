-- Removes data nothing reads. Deploy the Worker that stops using these
-- tables and columns before applying this migration: the previous Worker
-- still writes daily_health.data_json and deletes from burns.

-- Tables with no reader: the Firestore import landing table, workouts and
-- body metrics from before the scope cut, the unbuilt SMS link flow, the
-- unwired branded-meal seed, and the retired MCP OAuth store (created
-- outside migrations, hence IF EXISTS).
DROP TABLE IF EXISTS legacy_documents;
DROP TABLE IF EXISTS burns;
DROP TABLE IF EXISTS body_metrics;
DROP TABLE IF EXISTS sms_link_codes;
DROP TABLE IF EXISTS sms_identities;
DROP TABLE IF EXISTS nutrition_meals;
DROP TABLE IF EXISTS oauth_tokens;
DROP TABLE IF EXISTS oauth_codes;
DROP TABLE IF EXISTS oauth_auth_requests;
DROP TABLE IF EXISTS oauth_clients;

-- users.display_name is the only display name. The settings copy holds the
-- name the user chose, which sign-in used to overwrite on users.
UPDATE users SET display_name = (
  SELECT trim(json_extract(s.data_json, '$.displayName')) FROM user_settings s WHERE s.user_id = users.id
)
WHERE EXISTS (
  SELECT 1 FROM user_settings s WHERE s.user_id = users.id
    AND trim(COALESCE(json_extract(s.data_json, '$.displayName'), '')) != ''
);
ALTER TABLE users DROP COLUMN data_json;

-- Imported meals carried a Firestore copy of fields that have columns.
ALTER TABLE meals DROP COLUMN data_json;

-- user_settings.data_json keeps only keys without a column.
-- json_extract returns SQLite 1/0 for JSON booleans; json('true') keeps the
-- value a JSON boolean, which the iOS settings model requires.
UPDATE user_settings SET data_json = json_set(data_json, '$.healthSyncEnabled',
  json(CASE WHEN json_extract(data_json, '$.healthKitAuthorized') THEN 'true' ELSE 'false' END))
WHERE json_extract(data_json, '$.healthSyncEnabled') IS NULL AND json_extract(data_json, '$.healthKitAuthorized') IS NOT NULL;
UPDATE user_settings SET data_json = json_remove(data_json,
  '$.displayName', '$.budgetSource', '$.dailySteps', '$.dailyStepCalories', '$.timezone',
  '$.macroGoalMode', '$.proteinGoalG', '$.carbsGoalG', '$.fatGoalG', '$.proteinRatio', '$.carbsRatio', '$.fatRatio',
  '$.healthKitAuthorized', '$.latestLeanMassKg', '$.latestBodyFatPct'
);
ALTER TABLE user_settings DROP COLUMN daily_step_calories;

-- Health sync stores active energy and steps only.
ALTER TABLE daily_health DROP COLUMN basal_kcal;
ALTER TABLE daily_health DROP COLUMN exercise_minutes;
ALTER TABLE daily_health DROP COLUMN stand_hours;
ALTER TABLE daily_health DROP COLUMN distance_meters;
ALTER TABLE daily_health DROP COLUMN flights_climbed;
ALTER TABLE daily_health DROP COLUMN sleep_minutes;
ALTER TABLE daily_health DROP COLUMN deep_sleep_minutes;
ALTER TABLE daily_health DROP COLUMN rem_sleep_minutes;
ALTER TABLE daily_health DROP COLUMN awake_minutes;
ALTER TABLE daily_health DROP COLUMN resting_heart_rate;
ALTER TABLE daily_health DROP COLUMN heart_rate_variability_ms;
ALTER TABLE daily_health DROP COLUMN vo2_max;
ALTER TABLE daily_health DROP COLUMN data_json;
