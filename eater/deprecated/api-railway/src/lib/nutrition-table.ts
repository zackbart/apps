// ---------------------------------------------------------------------------
// Canonical per-100g nutrition table (USDA FoodData Central values).
//
// Single source of truth for (a) the reference table embedded in the system
// prompt and (b) server-side grounding (api/src/lib/grounding.ts), which
// re-derives macros from estimated grams × these canonical values.
//
// This is the "local table first" grounding decision from
// docs/calorie-accuracy-research.md — a curated common-foods table, not the
// full FoodData Central API. Values are per 100g.
// ---------------------------------------------------------------------------

export interface FoodNutrients {
  /** Canonical display name. */
  name: string
  /** kcal per 100g. */
  calories: number
  /** grams protein per 100g. */
  proteinG: number
  /** grams carbs per 100g. */
  carbsG: number
  /** grams fat per 100g. */
  fatG: number
  /** grams dietary fiber per 100g (a subset of carbs). */
  fiberG: number
  /** Lowercase substrings that should map to this food during grounding. */
  aliases?: string[]
}

export const NUTRITION_TABLE: FoodNutrients[] = [
  { name: 'Chicken breast cooked', calories: 165, proteinG: 31, carbsG: 0, fatG: 3.6, fiberG: 0, aliases: ['chicken breast', 'grilled chicken'] },
  { name: 'Chicken thigh cooked', calories: 179, proteinG: 24.8, carbsG: 0, fatG: 8.2, fiberG: 0, aliases: ['chicken thigh'] },
  { name: 'Turkey breast cooked', calories: 147, proteinG: 30.1, carbsG: 0, fatG: 2.1, fiberG: 0, aliases: ['turkey breast', 'turkey'] },
  { name: 'Salmon cooked', calories: 206, proteinG: 22, carbsG: 0, fatG: 12.4, fiberG: 0, aliases: ['salmon'] },
  { name: 'Shrimp cooked', calories: 99, proteinG: 24, carbsG: 0.2, fatG: 0.3, fiberG: 0, aliases: ['shrimp', 'prawn'] },
  { name: 'Ground beef 80/20 cooked', calories: 246, proteinG: 24, carbsG: 0, fatG: 15.9, fiberG: 0, aliases: ['ground beef', 'beef mince', 'hamburger meat'] },
  { name: 'Bacon cooked', calories: 541, proteinG: 37, carbsG: 1.4, fatG: 42, fiberG: 0, aliases: ['bacon'] },
  { name: 'Egg hard-boiled', calories: 155, proteinG: 12.6, carbsG: 1.1, fatG: 10.6, fiberG: 0, aliases: ['hard-boiled egg', 'boiled egg'] },
  { name: 'Egg scrambled', calories: 149, proteinG: 10, carbsG: 1.6, fatG: 11, fiberG: 0, aliases: ['scrambled egg'] },
  { name: 'Egg fried', calories: 196, proteinG: 13.6, carbsG: 0.8, fatG: 14.8, fiberG: 0, aliases: ['fried egg'] },
  { name: 'White rice cooked', calories: 130, proteinG: 2.7, carbsG: 28.2, fatG: 0.3, fiberG: 0.4, aliases: ['white rice', 'steamed rice', 'rice'] },
  { name: 'Brown rice cooked', calories: 123, proteinG: 2.7, carbsG: 25.6, fatG: 1, fiberG: 1.6, aliases: ['brown rice'] },
  { name: 'Pasta cooked', calories: 158, proteinG: 5.8, carbsG: 30.9, fatG: 0.9, fiberG: 1.8, aliases: ['pasta', 'spaghetti', 'penne', 'noodles cooked'] },
  { name: 'Rice noodles cooked', calories: 108, proteinG: 0.9, carbsG: 24, fatG: 0.2, fiberG: 1, aliases: ['rice noodles'] },
  { name: 'Bread whole wheat', calories: 252, proteinG: 12.4, carbsG: 42.7, fatG: 3.5, fiberG: 6, aliases: ['whole wheat bread', 'wheat bread', 'bread', 'toast'] },
  { name: 'Flour tortilla', calories: 306, proteinG: 8.2, carbsG: 49.4, fatG: 8, fiberG: 2.3, aliases: ['tortilla', 'wrap'] },
  { name: 'Oats rolled dry', calories: 379, proteinG: 13.2, carbsG: 67.7, fatG: 6.5, fiberG: 10.1, aliases: ['rolled oats', 'dry oats'] },
  { name: 'Oatmeal cooked', calories: 68, proteinG: 2.4, carbsG: 12, fatG: 1.1, fiberG: 1.7, aliases: ['oatmeal', 'porridge'] },
  { name: 'French fries', calories: 333, proteinG: 3.6, carbsG: 40, fatG: 18.7, fiberG: 3.8, aliases: ['french fries', 'fries', 'chips fried'] },
  { name: 'Sweet potato baked', calories: 90, proteinG: 2, carbsG: 20.7, fatG: 0.1, fiberG: 3.3, aliases: ['sweet potato'] },
  { name: 'Banana', calories: 89, proteinG: 1.1, carbsG: 22.8, fatG: 0.3, fiberG: 2.6, aliases: ['banana'] },
  { name: 'Avocado', calories: 160, proteinG: 2, carbsG: 8.5, fatG: 14.7, fiberG: 6.7, aliases: ['avocado'] },
  { name: 'Apple raw', calories: 57, proteinG: 0.3, carbsG: 13.6, fatG: 0.2, fiberG: 2.4, aliases: ['apple'] },
  { name: 'Blueberries raw', calories: 57, proteinG: 0.7, carbsG: 14.5, fatG: 0.3, fiberG: 2.4, aliases: ['blueberries', 'blueberry'] },
  { name: 'Broccoli cooked', calories: 35, proteinG: 2.4, carbsG: 7.2, fatG: 0.4, fiberG: 3.3, aliases: ['broccoli'] },
  { name: 'Lettuce romaine', calories: 17, proteinG: 1.2, carbsG: 3.3, fatG: 0.3, fiberG: 2.1, aliases: ['romaine', 'lettuce'] },
  { name: 'Spinach raw', calories: 23, proteinG: 2.9, carbsG: 3.6, fatG: 0.4, fiberG: 2.2, aliases: ['spinach'] },
  { name: 'Tomato raw', calories: 18, proteinG: 0.9, carbsG: 3.9, fatG: 0.2, fiberG: 1.2, aliases: ['tomato'] },
  { name: 'Cheddar cheese', calories: 410, proteinG: 24.2, carbsG: 2.1, fatG: 33.8, fiberG: 0, aliases: ['cheddar'] },
  { name: 'Mozzarella', calories: 299, proteinG: 22.2, carbsG: 2.4, fatG: 22.1, fiberG: 0, aliases: ['mozzarella'] },
  { name: 'Greek yogurt nonfat', calories: 59, proteinG: 10.2, carbsG: 3.6, fatG: 0.4, fiberG: 0, aliases: ['greek yogurt', 'nonfat yogurt'] },
  { name: 'Sour cream', calories: 198, proteinG: 2.4, carbsG: 4.6, fatG: 19.4, fiberG: 0, aliases: ['sour cream'] },
  { name: 'Milk whole', calories: 61, proteinG: 3.2, carbsG: 4.8, fatG: 3.3, fiberG: 0, aliases: ['whole milk', 'milk'] },
  { name: 'Butter', calories: 717, proteinG: 0.9, carbsG: 0.1, fatG: 81.1, fiberG: 0, aliases: ['butter'] },
  { name: 'Olive oil', calories: 884, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0, aliases: ['olive oil', 'oil'] },
  { name: 'Peanut butter', calories: 598, proteinG: 22.2, carbsG: 22.3, fatG: 51.4, fiberG: 6, aliases: ['peanut butter'] },
  { name: 'Almond milk unsweetened', calories: 15, proteinG: 0.6, carbsG: 1.3, fatG: 1.1, fiberG: 0.4, aliases: ['almond milk'] },
  { name: 'Honey', calories: 304, proteinG: 0.3, carbsG: 82.4, fatG: 0, fiberG: 0.2, aliases: ['honey'] },
  { name: 'Black beans cooked', calories: 132, proteinG: 8.9, carbsG: 23.7, fatG: 0.5, fiberG: 8.7, aliases: ['black beans'] },
  { name: 'Tomato sauce', calories: 24, proteinG: 1.2, carbsG: 5.3, fatG: 0.3, fiberG: 1.5, aliases: ['tomato sauce', 'marinara'] },
  { name: 'Pepperoni', calories: 504, proteinG: 19.2, carbsG: 1.2, fatG: 46.3, fiberG: 0, aliases: ['pepperoni'] },
  { name: 'Tofu firm', calories: 144, proteinG: 17.3, carbsG: 2.8, fatG: 8.7, fiberG: 0.9, aliases: ['tofu'] },
  { name: 'Soy sauce', calories: 53, proteinG: 8.1, carbsG: 4.9, fatG: 0.6, fiberG: 0.8, aliases: ['soy sauce'] },
  { name: 'Mustard', calories: 60, proteinG: 3.7, carbsG: 5.8, fatG: 3.3, fiberG: 3.3, aliases: ['mustard'] },
  { name: 'Burger bun', calories: 279, proteinG: 9.4, carbsG: 49.5, fatG: 4.8, fiberG: 2.2, aliases: ['burger bun', 'hamburger bun', 'bun'] },
  { name: 'Pizza crust/dough baked', calories: 280, proteinG: 9.4, carbsG: 49, fatG: 5.4, fiberG: 2.5, aliases: ['pizza crust', 'pizza dough'] },
  { name: 'Fried chicken (breaded)', calories: 246, proteinG: 23.3, carbsG: 9.3, fatG: 12.6, fiberG: 0.8, aliases: ['fried chicken', 'breaded chicken'] },
  { name: 'Granola', calories: 471, proteinG: 10.5, carbsG: 64.5, fatG: 19.8, fiberG: 7, aliases: ['granola'] },
  { name: 'Corn flakes cereal', calories: 357, proteinG: 7.5, carbsG: 84, fatG: 0.4, fiberG: 3.3, aliases: ['corn flakes', 'cereal'] },
  { name: 'Cream cheese', calories: 342, proteinG: 5.9, carbsG: 4.1, fatG: 34.2, fiberG: 0, aliases: ['cream cheese'] },
  { name: 'Almonds', calories: 579, proteinG: 21.2, carbsG: 21.6, fatG: 49.9, fiberG: 12.5, aliases: ['almonds'] },
  { name: 'Walnuts', calories: 654, proteinG: 15.2, carbsG: 13.7, fatG: 65.2, fiberG: 6.7, aliases: ['walnuts'] },
  { name: 'Dark chocolate (70-85%)', calories: 598, proteinG: 7.8, carbsG: 45.9, fatG: 42.6, fiberG: 10.9, aliases: ['dark chocolate'] },
  { name: 'Hummus', calories: 166, proteinG: 7.9, carbsG: 14.3, fatG: 9.6, fiberG: 6, aliases: ['hummus'] },
  { name: 'Coconut milk canned', calories: 197, proteinG: 2, carbsG: 2.8, fatG: 21.3, fiberG: 2.2, aliases: ['coconut milk'] },
  { name: 'Whey protein powder', calories: 400, proteinG: 80, carbsG: 10, fatG: 5, fiberG: 1, aliases: ['whey protein', 'protein powder'] },
  { name: 'Ranch dressing', calories: 462, proteinG: 1.5, carbsG: 6.2, fatG: 48.2, fiberG: 0, aliases: ['ranch'] },
  { name: 'Vinaigrette', calories: 215, proteinG: 0.1, carbsG: 7.8, fatG: 20.8, fiberG: 0, aliases: ['vinaigrette'] },
  { name: 'Mayonnaise', calories: 680, proteinG: 1, carbsG: 0.6, fatG: 75, fiberG: 0, aliases: ['mayonnaise', 'mayo'] },
  { name: 'Ketchup', calories: 101, proteinG: 1, carbsG: 27.4, fatG: 0.1, fiberG: 0.3, aliases: ['ketchup'] },
  { name: 'BBQ sauce', calories: 172, proteinG: 0.8, carbsG: 40.7, fatG: 0.6, fiberG: 0.8, aliases: ['bbq sauce', 'barbecue sauce'] },
  { name: 'Cola/soda', calories: 41, proteinG: 0, carbsG: 10.6, fatG: 0, fiberG: 0, aliases: ['cola', 'soda', 'soft drink'] },
  { name: 'Beer (regular)', calories: 43, proteinG: 0.5, carbsG: 3.6, fatG: 0, fiberG: 0, aliases: ['beer'] },
  { name: 'Wine (red)', calories: 85, proteinG: 0.1, carbsG: 2.6, fatG: 0, fiberG: 0, aliases: ['red wine', 'wine'] },
]

/**
 * Render the per-100g reference table as prompt text (two foods per line),
 * so the system prompt and the grounding table never drift apart.
 */
export function renderNutritionReferenceTable(): string {
  const fmt = (f: FoodNutrients) =>
    `${f.name}: ${f.calories}cal ${f.proteinG}P ${f.carbsG}C ${f.fatG}F ${f.fiberG}Fb`
  const lines: string[] = []
  for (let i = 0; i < NUTRITION_TABLE.length; i += 2) {
    const pair = [NUTRITION_TABLE[i], NUTRITION_TABLE[i + 1]].filter(Boolean) as FoodNutrients[]
    lines.push(pair.map(fmt).join(' | '))
  }
  return lines.join('\n')
}

// Build a normalized alias → food index once.
const ALIAS_INDEX: Array<{ key: string; food: FoodNutrients }> = (() => {
  const entries: Array<{ key: string; food: FoodNutrients }> = []
  for (const food of NUTRITION_TABLE) {
    entries.push({ key: normalize(food.name), food })
    for (const alias of food.aliases ?? []) entries.push({ key: normalize(alias), food })
  }
  // Longer keys first so "chicken breast" wins over "chicken" — more specific match.
  return entries.sort((a, b) => b.key.length - a.key.length)
})()

/**
 * Look up canonical per-100g nutrients for a food name. Returns null when no
 * confident match exists — grounding must not guess.
 *
 * Two passes, most-specific first:
 *  1. Exact match on the whole normalized name (a bare "rice" → White rice).
 *  2. Multi-word aliases appearing as a contiguous word-run ("olive oil" inside
 *     "a drizzle of olive oil"; "chicken breast" inside "grilled chicken breast").
 *
 * Single-token aliases ("rice", "bread", "banana", "turkey") are deliberately
 * NOT allowed to match inside a longer name: a bare ingredient word inside a
 * compound usually names a DIFFERENT food — "rice crackers" is not rice,
 * "banana bread" is not a banana, "turkey sausage" is not turkey breast. They
 * still ground via the exact pass above. Multi-word keys are specific enough to
 * stay safe. (A curated denylist of "dangerous" single words was rejected as
 * leaky — too many words form different compounds to enumerate reliably.)
 *
 * To recover the common "<preparation> <food>" phrasings that single foods would
 * otherwise lose ("grilled salmon", "steamed broccoli", "plain oatmeal"), we
 * strip leading MACRO-NEUTRAL preparation words and retry the exact match. The
 * prefix set excludes calorie-changing preparations ("fried", "breaded") and
 * ingredient modifiers ("banana", "butter"), so "fried rice" and "banana bread"
 * stay correctly unmatched.
 *
 * Whole-word matching (not raw substring) also avoids "licorice"→rice,
 * "eggplant"→egg, "broil"→oil.
 */
export function lookupFood(name: string): FoodNutrients | null {
  if (!name) return null
  const n = normalize(name)
  for (const { key, food } of ALIAS_INDEX) {
    if (n === key) return food
  }
  for (const { key, food } of ALIAS_INDEX) {
    // Skip single-token keys here — they match only via the exact passes.
    if (!key.includes(' ')) continue
    if (containsWord(n, key)) return food
  }
  // Retry an exact match after stripping macro-neutral preparation words, so
  // "grilled salmon" → "salmon" grounds while "fried rice" / "rice crackers" do not.
  const stripped = stripPrepPrefixes(n)
  if (stripped !== n) {
    for (const { key, food } of ALIAS_INDEX) {
      if (stripped === key) return food
    }
  }
  return null
}

/**
 * Cooking/cut/descriptor words that do NOT materially change a food's per-100g
 * macros. Stripping these leading words lets "<prep> <food>" ground to the bare
 * food. Deliberately EXCLUDES calorie-changing preparations (fried, deep-fried,
 * breaded, battered, crispy, creamed, candied, glazed, smoked, dried, stuffed)
 * and ingredient modifiers (banana, butter, rice…) — stripping those would
 * re-introduce the "fried rice"→rice / "banana bread"→banana false positives.
 */
const SAFE_PREP_PREFIXES = new Set([
  'baked', 'boiled', 'broiled', 'chopped', 'cooked', 'cubed', 'diced', 'fresh',
  'grated', 'grilled', 'minced', 'plain', 'poached', 'raw', 'ripe', 'roasted',
  'sauteed', 'seared', 'shredded', 'sliced', 'steamed',
])

/** Drop leading macro-neutral prep words; always leaves at least the final token. */
function stripPrepPrefixes(n: string): string {
  const tokens = n.split(' ')
  let i = 0
  while (i < tokens.length - 1 && SAFE_PREP_PREFIXES.has(tokens[i])) i++
  return tokens.slice(i).join(' ')
}

/** True if `key` appears as a whole word (or contiguous word run) in `haystack`. */
function containsWord(haystack: string, key: string): boolean {
  return new RegExp(`(?:^| )${escapeRegExp(key)}(?:$| )`).test(haystack)
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}
