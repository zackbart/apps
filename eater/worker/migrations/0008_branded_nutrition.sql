CREATE TABLE nutrition_meals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  serving TEXT NOT NULL,
  calories INTEGER NOT NULL,
  protein_g INTEGER NOT NULL,
  carbs_g INTEGER NOT NULL,
  fat_g INTEGER NOT NULL,
  fiber_g INTEGER NOT NULL DEFAULT 0,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  source_url TEXT NOT NULL,
  verified_at TEXT NOT NULL
);

INSERT INTO nutrition_meals (name, serving, calories, protein_g, carbs_g, fat_g, fiber_g, aliases_json, source_url, verified_at) VALUES
  ('McDonald''s Big Mac', '1 sandwich', 580, 25, 46, 34, 3, '["big mac","mcdonalds big mac","mcdonalds big mac sandwich"]', 'https://www.mcdonalds.com/us/en-us/product/big-mac.html', '2026-08-12'),
  ('McDonald''s medium fries', '1 medium order', 320, 4, 43, 15, 4, '["mcdonalds medium fries","mcdonalds medium french fries","medium world famous fries"]', 'https://www.mcdonalds.com/us/en-us/about-our-food/nutrition-calculator.html', '2026-08-12'),
  ('Chick-fil-A Chicken Sandwich', '1 sandwich (183g)', 420, 29, 41, 18, 1, '["chick fil a chicken sandwich","chickfila chicken sandwich"]', 'https://www.chick-fil-a.com/nutrition-allergens', '2026-08-12'),
  ('Starbucks Grande Caffe Latte 2% Milk', '1 grande (16 fl oz)', 190, 13, 19, 7, 0, '["starbucks grande caffe latte","starbucks grande caffe latte 2 milk","grande caffe latte 2 milk"]', 'https://www.starbucks.com/menu/product/407/hot/nutrition', '2026-08-12'),
  ('Starbucks Grande Caramel Frappuccino', '1 grande (16 fl oz)', 380, 4, 55, 16, 0, '["starbucks grande caramel frappuccino","starbucks grande caramel frappuccino with whipped cream","grande caramel frappuccino","caramel frappuccino blended beverage"]', 'https://www.starbucks.com/menu/product/424/iced/nutrition', '2026-08-12'),
  ('In-N-Out Double-Double', '1 burger (287g)', 610, 34, 42, 34, 2, '["in n out double double","in n out double double burger","in n out double double with spread","double double burger"]', 'https://www.in-n-out.com/docs/default-source/downloads/nutrition_info.pdf', '2026-08-12');
