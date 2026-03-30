import Anthropic from '@anthropic-ai/sdk'
import type { MealItem } from '../types'

// ---------------------------------------------------------------------------
// System prompts — modular base + use-case directives
// ---------------------------------------------------------------------------

const BASE_SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Break the meal into individual components (e.g. protein, starch, vegetables, sauces)
3. Estimate portion size for each component based on visual cues (if image provided) or typical serving sizes (if text only)
4. Calculate macronutrients for each component separately

Always respond with valid JSON only, no markdown, no explanation outside the JSON object.`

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
// JSON response format (included in user messages, not system prompt)
// ---------------------------------------------------------------------------

export const JSON_FORMAT = `{
  "name": "short display name for the meal (2-5 words, e.g. 'Chicken Rice Bowl')",
  "items": [
    {
      "name": "component name",
      "quantity": "estimated quantity (e.g. ~6 oz, ~1.5 cups)",
      "calories": <number>,
      "protein_g": <number>,
      "carbs_g": <number>,
      "fat_g": <number>
    }
  ],
  "confidence": "low" | "medium" | "high",
  "questions": [
    {
      "id": "q1",
      "question": "question text",
      "options": ["option1", "option2", "option3"],
      "assumed": "option1",
      "item_index": 0
    }
  ]
}`

// ---------------------------------------------------------------------------
// Prompt builders
// ---------------------------------------------------------------------------

type ClaudeContent = Anthropic.MessageParam['content']

export function buildUserContent(
  imageBase64: string | undefined,
  mimeType: string | undefined,
  description: string,
): ClaudeContent {
  const hasImage = !!imageBase64
  if (hasImage) {
    return [
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: (mimeType ?? 'image/jpeg') as
            | 'image/jpeg'
            | 'image/png'
            | 'image/gif'
            | 'image/webp',
          data: imageBase64!,
        },
      },
      { type: 'text', text: buildAnalyzePrompt(description, true) },
    ]
  }
  return [{ type: 'text', text: buildAnalyzePrompt(description, false) }]
}

export function buildAnalyzePrompt(description: string, hasImage: boolean): string {
  if (hasImage) {
    return `Analyze this food photo${description ? ` (described as: "${description}")` : ''}.

Break the meal into individual components. For each component, estimate the portion size based on visual cues (plate size, utensils, reference objects) and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
  }

  return `Analyze this meal based on the description: "${description}".

Break the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
}

export function buildClarifyPrompt(answers: Record<string, string>): string {
  const lines = Object.entries(answers)
    .map(([id, answer]) => `- ${id}: ${answer}`)
    .join('\n')

  return `The user has provided the following answers to your clarification questions:

${lines}

Based on these answers, provide an updated analysis with revised item breakdowns and macronutrients. Return the same JSON format but with an empty questions array and confidence set to "high".

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
}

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

Apply the requested change and return the updated meal. Recalculate all macronutrients based on the change. If the change affects specific items, update those items. If items are added or removed, adjust the items array accordingly.

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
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
