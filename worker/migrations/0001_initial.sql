PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  photo_url TEXT,
  email TEXT,
  created_at TEXT,
  updated_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY,
  daily_steps INTEGER,
  daily_step_calories INTEGER,
  budget_source TEXT,
  macro_goal_mode TEXT,
  protein_goal_g INTEGER,
  carbs_goal_g INTEGER,
  fat_goal_g INTEGER,
  protein_ratio INTEGER,
  carbs_ratio INTEGER,
  fat_ratio INTEGER,
  updated_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE meals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  calories INTEGER NOT NULL CHECK (calories >= 0),
  protein_g INTEGER NOT NULL CHECK (protein_g >= 0),
  carbs_g INTEGER NOT NULL CHECK (carbs_g >= 0),
  fat_g INTEGER NOT NULL CHECK (fat_g >= 0),
  fiber_g INTEGER NOT NULL DEFAULT 0 CHECK (fiber_g >= 0),
  confidence TEXT NOT NULL CHECK (confidence IN ('low', 'medium', 'high')),
  portion_notes TEXT,
  meal_type TEXT,
  created_at TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX meals_user_created_idx ON meals(user_id, created_at DESC);

CREATE TABLE meal_items (
  meal_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  quantity TEXT NOT NULL,
  calories INTEGER NOT NULL,
  protein_g INTEGER NOT NULL,
  carbs_g INTEGER NOT NULL,
  fat_g INTEGER NOT NULL,
  fiber_g INTEGER NOT NULL DEFAULT 0,
  source_food_id INTEGER,
  estimated_grams REAL,
  PRIMARY KEY (meal_id, position),
  FOREIGN KEY (meal_id) REFERENCES meals(id) ON DELETE CASCADE
);

CREATE TABLE daily_summaries (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  calories INTEGER NOT NULL DEFAULT 0,
  protein_g INTEGER NOT NULL DEFAULT 0,
  carbs_g INTEGER NOT NULL DEFAULT 0,
  fat_g INTEGER NOT NULL DEFAULT 0,
  fiber_g INTEGER NOT NULL DEFAULT 0,
  meal_count INTEGER NOT NULL DEFAULT 0,
  budget INTEGER,
  budget_source TEXT,
  updated_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX daily_summaries_user_date_idx ON daily_summaries(user_id, date DESC);

CREATE TABLE burns (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source TEXT NOT NULL,
  activity_name TEXT NOT NULL,
  calories INTEGER NOT NULL CHECK (calories >= 0),
  duration_minutes INTEGER,
  duration_sec INTEGER,
  created_at TEXT NOT NULL,
  external_id TEXT,
  distance_meters REAL,
  elevation_gain_meters REAL,
  avg_heart_rate INTEGER,
  max_heart_rate INTEGER,
  active_kcal INTEGER,
  total_kcal INTEGER,
  avg_cadence_spm INTEGER,
  data_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX burns_user_created_idx ON burns(user_id, created_at DESC);
CREATE UNIQUE INDEX burns_user_external_idx ON burns(user_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE daily_budgets (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  budget INTEGER NOT NULL,
  updated_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE daily_health (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  basal_kcal INTEGER,
  active_kcal INTEGER,
  steps INTEGER,
  exercise_minutes INTEGER,
  stand_hours INTEGER,
  distance_meters REAL,
  flights_climbed INTEGER,
  sleep_minutes INTEGER,
  deep_sleep_minutes INTEGER,
  rem_sleep_minutes INTEGER,
  awake_minutes INTEGER,
  resting_heart_rate INTEGER,
  heart_rate_variability_ms REAL,
  vo2_max REAL,
  updated_at TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE body_metrics (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  measured_at TEXT NOT NULL,
  source TEXT NOT NULL,
  external_id TEXT,
  data_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX body_metrics_user_measured_idx ON body_metrics(user_id, measured_at DESC);
CREATE UNIQUE INDEX body_metrics_user_external_idx ON body_metrics(user_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE planned_workouts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planned', 'completed', 'skipped')),
  estimated_duration_min INTEGER,
  note TEXT,
  planned_time TEXT,
  matched_burn_id TEXT,
  suggested_burn_id TEXT,
  strength_session_id TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX planned_workouts_user_date_idx ON planned_workouts(user_id, date, status);

CREATE TABLE strength_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  planned_workout_id TEXT,
  date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  duration_minutes INTEGER,
  total_volume_lb REAL NOT NULL DEFAULT 0,
  apple_burn_id TEXT,
  data_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX strength_sessions_user_date_idx ON strength_sessions(user_id, date DESC);

CREATE TABLE crews (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE crew_memberships (
  id TEXT PRIMARY KEY,
  crew_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT,
  joined_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX crew_memberships_user_idx ON crew_memberships(user_id);
CREATE INDEX crew_memberships_crew_idx ON crew_memberships(crew_id);

CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  data_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE challenge_participants (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX challenge_participants_user_idx ON challenge_participants(user_id);

CREATE TABLE reactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at TEXT,
  data_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX reactions_target_idx ON reactions(target_type, target_id);

CREATE TABLE sms_identities (
  phone_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE inbound_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  channel TEXT NOT NULL,
  sender_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  body TEXT,
  media_count INTEGER NOT NULL DEFAULT 0,
  meal_id TEXT,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  error TEXT
);

CREATE TABLE nutrition_foods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  calories_per_100g REAL NOT NULL,
  protein_g_per_100g REAL NOT NULL,
  carbs_g_per_100g REAL NOT NULL,
  fat_g_per_100g REAL NOT NULL,
  fiber_g_per_100g REAL NOT NULL DEFAULT 0,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'USDA'
);

-- Lossless landing table for every Firestore document. Normalized tables above
-- power the application; this table prevents fields from disappearing during migration.
CREATE TABLE legacy_documents (
  collection_name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  user_id TEXT,
  data_json TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  PRIMARY KEY (collection_name, document_id)
);
CREATE INDEX legacy_documents_user_idx ON legacy_documents(user_id, collection_name);
