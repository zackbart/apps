import type { MealItem } from '../types'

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

Common unit conversions: 1 oz = 28.35g, 1 cup cooked rice = 186g, 1 medium banana = 118g, 1 large egg raw = 50g, 1 large egg scrambled = 61g, 1 large egg hard-boiled = 50g, 1 tbsp oil/butter = 14g, 1 cup cooked pasta = 140g, 1 slice bread = 28-30g, 1 cup broccoli = 156g, 1 cup yogurt = 245g, 1/2 cup cooked beans = 86g, 1 cup cooked oatmeal = 234g.

NUTRITION REFERENCE TABLE (per 100g, verified against USDA FoodData Central):
Chicken breast cooked: 165cal 31P 0C 3.6F | Chicken thigh cooked: 179cal 24.8P 0C 8.2F
Turkey breast cooked: 147cal 30.1P 0C 2.1F | Salmon cooked: 206cal 22P 0C 12.4F
Shrimp cooked: 99cal 24P 0.2C 0.3F | Ground beef 80/20 cooked: 246cal 24P 0C 15.9F
Bacon cooked: 541cal 37P 1.4C 42F | Egg hard-boiled: 155cal 12.6P 1.1C 10.6F
Egg scrambled (includes cooking fat): 149cal 10P 1.6C 11F | Egg fried: 196cal 13.6P 0.8C 14.8F
White rice cooked: 130cal 2.7P 28.2C 0.3F | Brown rice cooked: 123cal 2.7P 25.6C 1F
Pasta cooked: 158cal 5.8P 30.9C 0.9F | Rice noodles cooked: 108cal 0.9P 24C 0.2F
Bread whole wheat: 252cal 12.4P 42.7C 3.5F | Flour tortilla: 306cal 8.2P 49.4C 8F
Oats rolled dry: 379cal 13.2P 67.7C 6.5F | Oatmeal cooked (water): 68cal 2.4P 12C 1.1F
French fries: 333cal 3.6P 40C 18.7F | Sweet potato baked: 90cal 2P 20.7C 0.1F
Banana: 89cal 1.1P 22.8C 0.3F | Avocado: 160cal 2P 8.5C 14.7F
Apple raw: 57cal 0.3P 13.6C 0.2F | Blueberries raw: 57cal 0.7P 14.5C 0.3F
Broccoli cooked: 35cal 2.4P 7.2C 0.4F | Lettuce romaine: 17cal 1.2P 3.3C 0.3F
Spinach raw: 23cal 2.9P 3.6C 0.4F | Tomato raw: 18cal 0.9P 3.9C 0.2F
Cheddar cheese: 410cal 24.2P 2.1C 33.8F | Mozzarella: 299cal 22.2P 2.4C 22.1F
Greek yogurt nonfat: 59cal 10.2P 3.6C 0.4F | Sour cream: 198cal 2.4P 4.6C 19.4F
Milk whole: 61cal 3.2P 4.8C 3.3F | Butter: 717cal 0.9P 0.1C 81.1F
Olive oil: 884cal 0P 0C 100F | Peanut butter: 598cal 22.2P 22.3C 51.4F
Almond milk unsweetened: 15cal 0.6P 1.3C 1.1F | Honey: 304cal 0.3P 82.4C 0F
Black beans cooked: 132cal 8.9P 23.7C 0.5F | Tomato sauce: 24cal 1.2P 5.3C 0.3F
Pepperoni: 504cal 19.2P 1.2C 46.3F | Tofu firm: 144cal 17.3P 2.8C 8.7F
Soy sauce: 53cal 8.1P 4.9C 0.6F | Mustard: 60cal 3.7P 5.8C 3.3F

NOTE: "Egg scrambled" per-100g values already include typical cooking fat. Use 61g per large scrambled egg. If butter is mentioned separately for other items (e.g. butter on toast), count that butter fully — the cooking fat note only applies to the eggs themselves.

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
    })),
    calories: currentMeal.calories,
    protein_g: currentMeal.proteinG,
    carbs_g: currentMeal.carbsG,
    fat_g: currentMeal.fatG,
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
    console.warn(`[prompts] Clamped negative ${label}: ${rounded} → 0`)
    return 0
  }
  if (rounded > max) {
    console.warn(`[prompts] Clamped excessive ${label}: ${rounded} → ${max}`)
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
}

type ValidatedResult = {
  name: string
  items: MealItem[]
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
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
    console.warn(`[prompts] Invalid confidence "${raw.confidence}" → defaulting to "medium"`)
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
      }
    })

  // Totals — sum from items if available, otherwise use flat values
  let totals: { calories: number; proteinG: number; carbsG: number; fatG: number }
  if (items.length > 0) {
    const summed = items.reduce(
      (acc, item) => ({
        calories: acc.calories + item.calories,
        proteinG: acc.proteinG + item.proteinG,
        carbsG: acc.carbsG + item.carbsG,
        fatG: acc.fatG + item.fatG,
      }),
      { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    )
    totals = {
      calories: clampNonNeg(summed.calories, MAX_MEAL_CALORIES, 'meal total calories'),
      proteinG: clampNonNeg(summed.proteinG, MAX_MEAL_CALORIES, 'meal total protein'),
      carbsG: clampNonNeg(summed.carbsG, MAX_MEAL_CALORIES, 'meal total carbs'),
      fatG: clampNonNeg(summed.fatG, MAX_MEAL_CALORIES, 'meal total fat'),
    }
  } else {
    // Flat macro fallback (older response format or no items)
    totals = {
      calories: clampNonNeg(raw.calories, MAX_MEAL_CALORIES, 'flat calories'),
      proteinG: clampNonNeg(raw.protein_g, MAX_MEAL_CALORIES, 'flat protein'),
      carbsG: clampNonNeg(raw.carbs_g, MAX_MEAL_CALORIES, 'flat carbs'),
      fatG: clampNonNeg(raw.fat_g, MAX_MEAL_CALORIES, 'flat fat'),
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
  confidence: string
}): {
  name: string
  items: MealItem[]
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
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
  }))

  return {
    name: data.name || 'Meal',
    items,
    calories: clampNonNeg(data.calories, MAX_MEAL_CALORIES, 'meal calories'),
    proteinG: clampNonNeg(data.proteinG, MAX_MEAL_CALORIES, 'meal protein'),
    carbsG: clampNonNeg(data.carbsG, MAX_MEAL_CALORIES, 'meal carbs'),
    fatG: clampNonNeg(data.fatG, MAX_MEAL_CALORIES, 'meal fat'),
    confidence,
  }
}
