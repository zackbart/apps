// ---------------------------------------------------------------------------
// Server-side nutrition grounding (invisible to the user).
//
// For each meal item where we can (a) confidently match the food to the
// canonical per-100g table AND (b) parse an estimated gram weight, we recompute
// macros from grams × canonical values. This grounds the model's *per-gram*
// numbers (its weakest output) while leaving portion estimation (the hard
// vision problem) to the model.
//
// Deliberately conservative: we only override when the model's value diverges
// from the grounded value beyond a tolerance, and never when we lack a
// confident food match or a gram weight. Grounding must not guess.
//
// Permitted by the project ethos: this grounds the AI's *own* estimate in
// nutrition data server-side — it is not manual food-data entry by the user.
// ---------------------------------------------------------------------------

import { lookupFood } from './nutrition-table.js'

export interface RawAnalyzedItem {
  name: string
  quantity: string
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  fiber_g?: number
}

export interface GroundingCorrection {
  item: string
  grams: number
  matchedFood: string
  before: { calories: number; proteinG: number; carbsG: number; fatG: number }
  after: { calories: number; proteinG: number; carbsG: number; fatG: number }
}

/** Override only when calories diverge by more than this fraction. */
export const GROUNDING_TOLERANCE = 0.25

/**
 * Parse an estimated gram weight from a quantity string such as
 * "6 oz (170g)", "1 cup (186g)", "170 g", or "2 × 61g". Returns null when no
 * gram figure is present (we don't convert oz/cups here — the model is asked to
 * include grams, and grounding only fires when it did).
 */
export function parseGrams(quantity: string): number | null {
  if (!quantity) return null
  // Handle "2 × 61g" → 122g when a leading multiplier is present.
  const multMatch = quantity.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*g\b/i)
  if (multMatch) {
    const grams = parseFloat(multMatch[1]) * parseFloat(multMatch[2])
    return grams > 0 ? grams : null
  }
  // Match all "<number> g" figures.
  const matches = [...quantity.matchAll(/(\d+(?:\.\d+)?)\s*g\b/gi)]
  if (matches.length === 0) return null
  const values = matches.map((m) => parseFloat(m[1])).filter((g) => Number.isFinite(g) && g > 0)
  if (values.length === 0) return null
  // A single gram figure is unambiguous. Multiple *different* figures (e.g.
  // "170g cooked from 200g raw") are ambiguous — don't guess, skip grounding.
  const allEqual = values.every((g) => g === values[0])
  return allEqual ? values[0] : null
}

function macrosFromGrams(grams: number, per100g: { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number }) {
  const factor = grams / 100
  return {
    calories: Math.round(per100g.calories * factor),
    proteinG: Math.round(per100g.proteinG * factor),
    carbsG: Math.round(per100g.carbsG * factor),
    fatG: Math.round(per100g.fatG * factor),
    fiberG: Math.round(per100g.fiberG * factor),
  }
}

/**
 * Reconcile model item macros against the canonical table. Returns grounded
 * items (raw shape preserved) plus the list of corrections applied (for logging).
 */
export function groundMealItems(items: RawAnalyzedItem[]): {
  items: RawAnalyzedItem[]
  corrections: GroundingCorrection[]
} {
  const corrections: GroundingCorrection[] = []
  const grounded = items.map((item) => {
    const grams = parseGrams(item.quantity)
    const food = lookupFood(item.name)
    if (grams == null || !food) return item

    const expected = macrosFromGrams(grams, food)
    const stated = Math.round(item.calories)
    // Only override on a meaningful calorie divergence; ignore tiny portions.
    if (expected.calories < 5) return item
    const divergence = Math.abs(expected.calories - stated) / Math.max(expected.calories, 1)
    if (divergence <= GROUNDING_TOLERANCE) return item

    corrections.push({
      item: item.name,
      grams,
      matchedFood: food.name,
      before: { calories: stated, proteinG: Math.round(item.protein_g), carbsG: Math.round(item.carbs_g), fatG: Math.round(item.fat_g) },
      after: expected,
    })
    return {
      ...item,
      calories: expected.calories,
      protein_g: expected.proteinG,
      carbs_g: expected.carbsG,
      fat_g: expected.fatG,
      fiber_g: expected.fiberG,
    }
  })
  return { items: grounded, corrections }
}
