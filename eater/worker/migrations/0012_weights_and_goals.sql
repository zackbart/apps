CREATE TABLE weights (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  weight_kg REAL NOT NULL CHECK (weight_kg > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);

-- The last weight each person synced becomes the start of their history.
INSERT INTO weights (user_id, date, weight_kg, updated_at)
SELECT user_id, date(json_extract(data_json, '$.bodyMetricsUpdatedAt'), '-5 hours'),
       json_extract(data_json, '$.latestWeightKg'), json_extract(data_json, '$.bodyMetricsUpdatedAt')
FROM user_settings
WHERE typeof(json_extract(data_json, '$.latestWeightKg')) IN ('real', 'integer')
  AND json_extract(data_json, '$.latestWeightKg') BETWEEN 20 AND 500
  AND date(json_extract(data_json, '$.bodyMetricsUpdatedAt'), '-5 hours') IS NOT NULL;

CREATE TABLE meal_requests (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE analysis_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (date, user_id)
);

ALTER TABLE user_settings ADD COLUMN fiber_goal_g INTEGER;
ALTER TABLE user_settings ADD COLUMN weight_unit TEXT NOT NULL DEFAULT 'lb';
-- Goals are gram values now. Gram columns left over from another mode were off.
UPDATE user_settings SET protein_goal_g = NULL, carbs_goal_g = NULL, fat_goal_g = NULL
WHERE macro_goal_mode IS NOT 'grams';

-- Day sharing is on or off. Percent and status compared against a budget that
-- no longer exists, so they turn off rather than start showing exact totals.
UPDATE nutrition_foods SET aliases_json = '["whole wheat bread","wheat bread","whole wheat toast"]' WHERE name = 'Bread whole wheat';
UPDATE nutrition_foods SET aliases_json = '["nonfat greek yogurt","nonfat yogurt"]' WHERE name = 'Greek yogurt nonfat';

INSERT OR IGNORE INTO nutrition_foods
  (name, calories_per_100g, protein_g_per_100g, carbs_g_per_100g, fat_g_per_100g, fiber_g_per_100g, aliases_json, source) VALUES
  ('Greek yogurt whole milk', 97, 9, 4, 5, 0, '["whole milk greek yogurt"]', 'USDA'),
  ('Bread white', 266, 8.9, 49.4, 3.3, 2.7, '["white bread","white toast"]', 'USDA'),
  ('Chia seeds', 486, 16.5, 42.1, 30.7, 34.4, '["chia"]', 'USDA'),
  ('Flaxseed', 534, 18.3, 28.9, 42.2, 27.3, '["flax seeds","ground flaxseed","flax"]', 'USDA'),
  ('Hemp hearts', 553, 31.6, 8.7, 48.8, 4, '["hemp seeds"]', 'USDA'),
  ('Lentils cooked', 116, 9, 20.1, 0.4, 7.9, '["lentils"]', 'USDA'),
  ('Chickpeas cooked', 164, 8.9, 27.4, 2.6, 7.6, '["chickpeas","garbanzo beans"]', 'USDA'),
  ('Kidney beans cooked', 127, 8.7, 22.8, 0.5, 6.4, '["kidney beans"]', 'USDA'),
  ('Pinto beans cooked', 143, 9, 26.2, 0.7, 9, '["pinto beans"]', 'USDA'),
  ('Edamame cooked', 121, 11.9, 8.9, 5.2, 5.2, '["edamame"]', 'USDA'),
  ('Quinoa cooked', 120, 4.4, 21.3, 1.9, 2.8, '["quinoa"]', 'USDA'),
  ('Raspberries raw', 52, 1.2, 11.9, 0.7, 6.5, '["raspberries"]', 'USDA'),
  ('Strawberries raw', 32, 0.7, 7.7, 0.3, 2, '["strawberries"]', 'USDA'),
  ('Orange raw', 47, 0.9, 11.8, 0.1, 2.4, '["orange"]', 'USDA'),
  ('Pear raw', 57, 0.4, 15.2, 0.1, 3.1, '["pear"]', 'USDA'),
  ('Carrots raw', 41, 0.9, 9.6, 0.2, 2.8, '["carrots","carrot"]', 'USDA'),
  ('Green beans cooked', 35, 1.9, 7.9, 0.3, 3.2, '["green beans"]', 'USDA'),
  ('Green peas cooked', 84, 5.4, 15.6, 0.2, 5.5, '["green peas","peas"]', 'USDA'),
  ('Sweet corn cooked', 96, 3.4, 21, 1.5, 2.4, '["sweet corn","corn"]', 'USDA'),
  ('Potato baked with skin', 93, 2.5, 21.2, 0.1, 2.2, '["baked potato"]', 'USDA'),
  ('Cauliflower cooked', 23, 1.8, 4.1, 0.5, 2.3, '["cauliflower"]', 'USDA'),
  ('Brussels sprouts cooked', 36, 2.6, 7.1, 0.5, 2.6, '["brussels sprouts"]', 'USDA');
