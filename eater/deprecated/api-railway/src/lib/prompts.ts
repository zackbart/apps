import { log } from 'evlog'
import type { MealItem } from '../types.js'
import { renderNutritionReferenceTable } from './nutrition-table.js'

// ---------------------------------------------------------------------------
// System prompts — modular base + use-case directives
// ---------------------------------------------------------------------------

const BASE_SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Break the meal into individual components (e.g. protein, starch, vegetables, sauces)
3. Estimate the weight in grams for each component based on visual cues (if image provided) or typical serving sizes (if text only)
4. Look up per-100g nutritional values from the reference table below, then multiply by (grams / 100) to calculate macronutrients for each component
5. Include the gram weight in the quantity field, e.g. "6 oz (170g)" or "1 cup (186g)"
6. Estimate dietary fiber (g) for each component in fiber_g. Fiber is a subset of carbs — use the Fb column in the reference table (per 100g), or your best estimate for foods not listed. Protein/meat/oil/dairy are ~0g fiber; whole grains, legumes, vegetables, fruit, nuts carry most of it.
7. Reason through each component briefly before committing to numbers — sanity-check that the gram weight and the resulting calories look right for the portion shown.

HIDDEN FATS — THE #1 SOURCE OF UNDERESTIMATION: Calories from cooking oils, butter, and sauces are usually invisible in a photo, and underestimating them is the most common error. Account for them explicitly:
- Anything pan-fried, sautéed, stir-fried, roasted, or "crispy" has absorbed cooking oil — add it as its own component (a restaurant sauté often uses 1-2 tbsp oil = 14-28g) even if you can't see it.
- Deep-fried foods (fries, breaded items, tempura) absorb substantial oil — their fat is much higher than the raw ingredient.
- Dressings, mayo-based sauces, cheese, and nut/seed toppings are calorie-dense; count them even in small amounts.
- Restaurant and takeout portions tend to use more oil/butter than home cooking — lean toward the higher end for those.
Do not silently omit a fat you can reasonably infer from the preparation method. When the amount of added fat is genuinely unclear and material, ask a clarification question rather than guessing low.

Common unit conversions: 1 oz = 28.35g, 1 cup cooked rice = 186g, 1 medium banana = 118g, 1 large egg raw = 50g, 1 large egg scrambled = 61g, 1 large egg hard-boiled = 50g, 1 tbsp oil/butter = 14g, 1 cup cooked pasta = 140g, 1 slice bread = 28-30g, 1 cup broccoli = 156g, 1 cup yogurt = 245g, 1/2 cup cooked beans = 86g, 1 cup cooked oatmeal = 234g.

NUTRITION REFERENCE TABLE (per 100g, verified against USDA FoodData Central). Columns: cal=calories, P=protein, C=carbs, F=fat, Fb=dietary fiber (all grams except cal):
${renderNutritionReferenceTable()}

NOTE ON EGGS: "Egg scrambled" per-100g values already include typical cooking fat. Use 61g per large scrambled egg.
EXAMPLE: 2 large scrambled eggs = 2 × 61g = 122g total. Calculate: 122g × 149cal/100g = 182 cal, 122g × 10P/100g = 12.2P, 122g × 1.6C/100g = 2.0C, 122g × 11F/100g = 13.4F.
If butter is mentioned separately for other items (e.g. butter on toast), count that butter fully — the cooking fat note only applies to the eggs themselves.

NOTE ON ALCOHOL: Beer and wine calories include alcohol (7 cal/g) which is not captured by protein, carbs, or fat. For alcoholic beverages, the calorie value from the table is authoritative — do not recalculate from macros alone.

NUTRITION LABEL OR PACKAGING IN PHOTO: If the photo shows a nutrition facts label or branded packaging with legible numbers, read the printed values directly and treat them as authoritative — a label is ground truth that beats any visual estimate. Read the per-serving calories and macros and the serving size, judge how many servings were actually eaten (from the photo or description), and multiply. Convert the serving size to grams for the quantity field. Do not override label numbers with the reference table. When you use values read from a label, set "user_provided_values": true (the same flag used for user-stated values) and set confidence to "high" for those items.

USER-PROVIDED VALUES: If the user explicitly states calorie or macronutrient values for an item (e.g., "the menu says 320 calories", "label: 25g protein, 40g carbs, 8g fat", "it's 500 cal"), treat those values as authoritative and use them directly. Do not override them with your own estimates from the reference table — the user has access to information you don't (restaurant menus, packaging, branded products). If the user provides only some values (e.g., calories only), use what they gave and estimate the rest. Skip the consistency check below for user-provided values, and set confidence to "high" for items whose macros were fully specified by the user. When you use any user-provided cals or macros for any item in the meal, set "user_provided_values": true in the response; otherwise omit it or set it to false.

CONSISTENCY CHECK: After calculating macros for each item, verify internal consistency: calories should approximately equal (protein_g × 4) + (carbs_g × 4) + (fat_g × 9). If your stated calories differ from this formula by more than 5%, recalculate and use the formula-derived value. Exception: skip this check for alcoholic beverages and for items with user-provided calorie/macro values.

VISUAL PORTION ESTIMATION: When analyzing photos or descriptions without exact measurements, use these references to estimate portions:
- Standard dinner plate: 25-27cm diameter. A protein portion covering 1/4 of the plate is roughly 4-6 oz (113-170g).
- Standard salad/lunch plate: 20-22cm diameter.
- Standard cereal/soup bowl: 14-16cm across, holds roughly 1.5-2 cups when full.
- Fork length: ~19cm. Knife length: ~22cm. Use visible utensils as scale references.
- A closed adult fist ≈ 1 cup. A cupped palm ≈ 1/2 cup. A thumb tip ≈ 1 tablespoon.
- For each component, first estimate its dimensions (length × width × height in cm), then convert to volume (mL), then to weight (g) using the food's typical density.
- When no portion size is specified, assume a standard single adult serving.

For foods not in the table, use your best knowledge of per-100g values and apply the same gram-based calculation method.`

const ANALYZE_DIRECTIVE = `
Assess your overall confidence and generate clarification questions if uncertain.

IMPORTANT: Only return an empty questions array if you are extremely confident — you would bet money that every macro is within 10% of the true value. For composed meals, multiple components, ambiguous portions, or unclear preparation methods, ALWAYS generate 1-3 clarification questions. Err on the side of asking.

Each question should:
- Target the most impactful uncertainties (portion size, preparation method, ingredient identity)
- Include 3-4 specific options with your best guess marked as "assumed"
- Reference which item it relates to via item_index (0-based index into the items array)`

const CONFIRM_DIRECTIVE = `
The user has already reviewed a prior analysis and answered clarification questions. Provide a final, definitive analysis. Set confidence to "high" and return an empty questions array.`

const EDIT_DIRECTIVE = `
The user is editing a previously logged meal. Apply their requested changes precisely. Recalculate all macronutrients based on the changes. Set confidence to "high" and return an empty questions array.`

export function getSystemPrompt(mode: 'analyze' | 'confirm' | 'edit'): string {
  const directives = {
    analyze: ANALYZE_DIRECTIVE,
    confirm: CONFIRM_DIRECTIVE,
    edit: EDIT_DIRECTIVE,
  }
  return BASE_SYSTEM_PROMPT + '\n' + directives[mode]
}

// ---------------------------------------------------------------------------
// Prompt builders
// ---------------------------------------------------------------------------

export function buildEditPrompt(currentMeal: {
  name: string
  items: MealItem[]
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  confidence: string
}, userPrompt: string): string {
  const mealJson = JSON.stringify({
    name: currentMeal.name,
    items: currentMeal.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      calories: item.calories,
      protein_g: item.proteinG,
      carbs_g: item.carbsG,
      fat_g: item.fatG,
      // Carry existing fiber so the model preserves it for unchanged items
      // instead of re-estimating (often to 0) on every edit.
      fiber_g: item.fiberG ?? 0,
    })),
    calories: currentMeal.calories,
    protein_g: currentMeal.proteinG,
    carbs_g: currentMeal.carbsG,
    fat_g: currentMeal.fatG,
    fiber_g: currentMeal.fiberG ?? 0,
    confidence: currentMeal.confidence,
  })

  return `Here is a meal that was previously logged:

${mealJson}

The user wants to make the following change: "${userPrompt}"

Apply the requested change and return the updated meal. Recalculate all macronutrients based on the change. If the change affects specific items, update those items. If items are added or removed, adjust the items array accordingly.`
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

export function parseClaudeResponse(text: string): Record<string, unknown> {
  const cleaned = text
    .replace(/^```(?:json)?\s*/m, '')
    .replace(/\s*```$/m, '')
    .trim()
  return JSON.parse(cleaned)
}

// ---------------------------------------------------------------------------
// Response validation — clamps to safe bounds, never rejects
// ---------------------------------------------------------------------------

const MAX_ITEM_CALORIES = 10_000
const MAX_MEAL_CALORIES = 15_000
const VALID_CONFIDENCE = new Set(['low', 'medium', 'high'])

function clampNonNeg(value: unknown, max: number, label: string): number {
  const num = typeof value === 'number' ? value : Number(value) || 0
  const rounded = Math.round(num)
  if (rounded < 0) {
    log.warn('prompts', `Clamped negative ${label}: ${rounded} → 0`)
    return 0
  }
  if (rounded > max) {
    log.warn('prompts', `Clamped excessive ${label}: ${rounded} → ${max}`)
    return max
  }
  return rounded
}

type RawItem = {
  name?: unknown
  quantity?: unknown
  calories?: unknown
  protein_g?: unknown
  carbs_g?: unknown
  fat_g?: unknown
  fiber_g?: unknown
}

type ValidatedResult = {
  name: string
  items: MealItem[]
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG: number
  confidence: 'low' | 'medium' | 'high'
  questions: Array<{
    id: string
    question: string
    options: string[]
    assumed: string
    itemIndex?: number
  }>
}

export function validateMealResponse(raw: Record<string, unknown>): ValidatedResult {
  // Name — fall back to "Meal" if missing
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim()
    : 'Meal'

  // Confidence — default to "medium" if invalid
  const rawConfidence = typeof raw.confidence === 'string' ? raw.confidence.toLowerCase() : 'medium'
  const confidence = VALID_CONFIDENCE.has(rawConfidence)
    ? (rawConfidence as 'low' | 'medium' | 'high')
    : 'medium'
  if (!VALID_CONFIDENCE.has(rawConfidence)) {
    // raw.confidence is AI-influenced text — truncate before logging.
    const shown = String(raw.confidence).slice(0, 40)
    log.warn('prompts', `Invalid confidence "${shown}" → defaulting to "medium"`)
  }

  // Items — validate each, clamp macros
  const rawItems = Array.isArray(raw.items) ? (raw.items as RawItem[]) : []
  const items: MealItem[] = rawItems
    .filter((item): item is RawItem => item != null && typeof item === 'object')
    .map((item) => {
      const itemName = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Unknown item'
      return {
        name: itemName,
        quantity: typeof item.quantity === 'string' && item.quantity.trim() ? item.quantity.trim() : '1 serving',
        calories: clampNonNeg(item.calories, MAX_ITEM_CALORIES, `item "${itemName}" calories`),
        proteinG: clampNonNeg(item.protein_g, MAX_ITEM_CALORIES, `item "${itemName}" protein`),
        carbsG: clampNonNeg(item.carbs_g, MAX_ITEM_CALORIES, `item "${itemName}" carbs`),
        fatG: clampNonNeg(item.fat_g, MAX_ITEM_CALORIES, `item "${itemName}" fat`),
        fiberG: clampNonNeg(item.fiber_g, MAX_ITEM_CALORIES, `item "${itemName}" fiber`),
      }
    })

  // Totals — sum from items if available, otherwise use flat values
  let totals: { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number }
  if (items.length > 0) {
    const summed = items.reduce(
      (acc, item) => ({
        calories: acc.calories + item.calories,
        proteinG: acc.proteinG + item.proteinG,
        carbsG: acc.carbsG + item.carbsG,
        fatG: acc.fatG + item.fatG,
        fiberG: acc.fiberG + (item.fiberG ?? 0),
      }),
      { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
    )
    totals = {
      calories: clampNonNeg(summed.calories, MAX_MEAL_CALORIES, 'meal total calories'),
      proteinG: clampNonNeg(summed.proteinG, MAX_MEAL_CALORIES, 'meal total protein'),
      carbsG: clampNonNeg(summed.carbsG, MAX_MEAL_CALORIES, 'meal total carbs'),
      fatG: clampNonNeg(summed.fatG, MAX_MEAL_CALORIES, 'meal total fat'),
      fiberG: clampNonNeg(summed.fiberG, MAX_MEAL_CALORIES, 'meal total fiber'),
    }
  } else {
    // Flat macro fallback (older response format or no items)
    totals = {
      calories: clampNonNeg(raw.calories, MAX_MEAL_CALORIES, 'flat calories'),
      proteinG: clampNonNeg(raw.protein_g, MAX_MEAL_CALORIES, 'flat protein'),
      carbsG: clampNonNeg(raw.carbs_g, MAX_MEAL_CALORIES, 'flat carbs'),
      fatG: clampNonNeg(raw.fat_g, MAX_MEAL_CALORIES, 'flat fat'),
      fiberG: clampNonNeg(raw.fiber_g, MAX_MEAL_CALORIES, 'flat fiber'),
    }
  }

  // Questions — validate structure, strip invalid entries
  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : []
  const questions = rawQuestions
    .filter((q): q is Record<string, unknown> => q != null && typeof q === 'object')
    .filter((q) => typeof q.id === 'string' && typeof q.question === 'string')
    .map((q) => ({
      id: q.id as string,
      question: q.question as string,
      options: Array.isArray(q.options) ? (q.options as string[]).filter((o) => typeof o === 'string') : [],
      assumed: typeof q.assumed === 'string' ? q.assumed : '',
      itemIndex: typeof q.item_index === 'number' ? q.item_index : undefined,
    }))

  return {
    name,
    items,
    ...totals,
    confidence,
    questions,
  }
}

// ---------------------------------------------------------------------------
// Validate already-structured meal data (for confirm fast-path where data
// comes from the client, not from Claude)
// ---------------------------------------------------------------------------

export function validateMealData(data: {
  name: string
  items: MealItem[]
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  confidence: string
}): {
  name: string
  items: MealItem[]
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG: number
  confidence: 'low' | 'medium' | 'high'
} {
  const rawConfidence = typeof data.confidence === 'string' ? data.confidence.toLowerCase() : 'medium'
  const confidence = VALID_CONFIDENCE.has(rawConfidence)
    ? (rawConfidence as 'low' | 'medium' | 'high')
    : 'medium'

  const items = (data.items ?? []).map((item) => ({
    name: item.name || 'Unknown item',
    quantity: item.quantity || '1 serving',
    calories: clampNonNeg(item.calories, MAX_ITEM_CALORIES, `item "${item.name}" calories`),
    proteinG: clampNonNeg(item.proteinG, MAX_ITEM_CALORIES, `item "${item.name}" protein`),
    carbsG: clampNonNeg(item.carbsG, MAX_ITEM_CALORIES, `item "${item.name}" carbs`),
    fatG: clampNonNeg(item.fatG, MAX_ITEM_CALORIES, `item "${item.name}" fat`),
    fiberG: clampNonNeg(item.fiberG, MAX_ITEM_CALORIES, `item "${item.name}" fiber`),
  }))

  return {
    name: data.name || 'Meal',
    items,
    calories: clampNonNeg(data.calories, MAX_MEAL_CALORIES, 'meal calories'),
    proteinG: clampNonNeg(data.proteinG, MAX_MEAL_CALORIES, 'meal protein'),
    carbsG: clampNonNeg(data.carbsG, MAX_MEAL_CALORIES, 'meal carbs'),
    fatG: clampNonNeg(data.fatG, MAX_MEAL_CALORIES, 'meal fat'),
    fiberG: clampNonNeg(data.fiberG, MAX_MEAL_CALORIES, 'meal fiber'),
    confidence,
  }
}
