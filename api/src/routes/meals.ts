import { Hono } from 'hono'
import type { Context } from 'hono'
import Anthropic from '@anthropic-ai/sdk'
import { getDb, safeDocGet, safeTxGet } from '../lib/db.js'
import { FieldValue } from 'firebase-admin/firestore'
import { getDayRange, getLogicalDate } from '../lib/day-boundary.js'
import { stepsToCalories } from '../lib/calories.js'
import { getSystemPrompt, buildEditPrompt, parseClaudeResponse, validateMealResponse } from '../lib/prompts.js'
import type { AuthEnv, MealItem, AnalyzeResponse, DayTotals } from '../types.js'

const MEAL_RESPONSE_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    name: { type: 'string' as const },
    items: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        additionalProperties: false,
        properties: {
          name: { type: 'string' as const },
          quantity: { type: 'string' as const },
          calories: { type: 'number' as const },
          protein_g: { type: 'number' as const },
          carbs_g: { type: 'number' as const },
          fat_g: { type: 'number' as const },
        },
        required: ['name', 'quantity', 'calories', 'protein_g', 'carbs_g', 'fat_g'] as const,
      },
    },
    confidence: { type: 'string' as const, enum: ['low', 'medium', 'high'] },
    user_provided_values: { type: 'boolean' as const },
    questions: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        additionalProperties: false,
        properties: {
          id: { type: 'string' as const },
          question: { type: 'string' as const },
          options: { type: 'array' as const, items: { type: 'string' as const } },
          assumed: { type: 'string' as const },
          item_index: { type: 'integer' as const },
        },
        required: ['id', 'question', 'options', 'assumed'] as const,
      },
    },
  },
  required: ['name', 'items', 'confidence', 'questions'] as const,
}

// System prompt now comes from prompts.ts (includes USDA reference table + gram-based calculations)

function buildUserPrompt(description: string, hasImage: boolean): string {
  if (hasImage) {
    return `Analyze this food photo${description ? ` (described as: "${description}")` : ''}.

Break the meal into individual components. For each component, estimate the portion size based on visual cues (plate size, utensils, reference objects) and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.`
  }

  return `Analyze this meal based on the description: "${description}".

Break the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.`
}

function buildClarifyPrompt(answers: Record<string, string>): string {
  const lines = Object.entries(answers)
    .map(([id, answer]) => `- ${id}: ${answer}`)
    .join('\n')

  return `The user has provided the following answers to your clarification questions:

${lines}

Based on these answers, provide an updated analysis with revised item breakdowns and macronutrients. Return the same JSON format but with an empty questions array and confidence set to "high".

Return your response as a JSON object with the same structure as before.`
}

type ClaudeContent = Anthropic.MessageParam['content']

function buildUserContent(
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
      { type: 'text', text: buildUserPrompt(description, true) },
    ]
  }
  return [{ type: 'text', text: buildUserPrompt(description, false) }]
}

function sumItems(items: Array<{ calories: number; protein_g: number; carbs_g: number; fat_g: number }>): {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
} {
  const raw = items.reduce(
    (acc, item) => ({
      calories: acc.calories + item.calories,
      proteinG: acc.proteinG + item.protein_g,
      carbsG: acc.carbsG + item.carbs_g,
      fatG: acc.fatG + item.fat_g,
    }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
  )
  // Round to integers — iOS decodes as Int, fractional values would cause decode failures
  return {
    calories: Math.round(raw.calories),
    proteinG: Math.round(raw.proteinG),
    carbsG: Math.round(raw.carbsG),
    fatG: Math.round(raw.fatG),
  }
}

function toMealItems(rawItems: Array<{ name: string; quantity: string; calories: number; protein_g: number; carbs_g: number; fat_g: number }>): MealItem[] {
  return rawItems.map((item) => ({
    name: item.name,
    quantity: item.quantity,
    calories: Math.round(item.calories),
    proteinG: Math.round(item.protein_g),
    carbsG: Math.round(item.carbs_g),
    fatG: Math.round(item.fat_g),
  }))
}

async function saveMeal(
  userId: string,
  name: string,
  description: string | null,
  items: MealItem[],
  totals: { calories: number; proteinG: number; carbsG: number; fatG: number },
  confidence: string,
  mealType?: string | null,
  tz?: string,
) {
  const createdAt = new Date().toISOString()
  const db = getDb()

  const batch = db.batch()

  const mealRef = db.collection('meals').doc()
  batch.set(mealRef, {
    userId,
    name,
    description: description || null,
    calories: totals.calories,
    proteinG: totals.proteinG,
    carbsG: totals.carbsG,
    fatG: totals.fatG,
    confidence,
    portionNotes: null,
    items,
    mealType: mealType || null,
    createdAt,
  })

  const logicalDate = getLogicalDate(createdAt, tz)
  const summaryRef = db.collection('daily_summaries').doc(`${userId}_${logicalDate}`)
  batch.set(
    summaryRef,
    {
      userId,
      date: logicalDate,
      calories: FieldValue.increment(totals.calories),
      proteinG: FieldValue.increment(totals.proteinG),
      carbsG: FieldValue.increment(totals.carbsG),
      fatG: FieldValue.increment(totals.fatG),
      mealCount: FieldValue.increment(1),
      updatedAt: createdAt,
    },
    { merge: true },
  )

  await batch.commit()

  // Snapshot budget (fire-and-forget)
  ;(async () => {
    try {
      const settingsDoc = await safeDocGet(db.collection('user_settings').doc(userId))
      const settingsData = settingsDoc.exists ? settingsDoc.data()! : {}
      const budgetSource = (settingsData.budgetSource as string) ?? 'manual'
      const dailySteps = (settingsData.dailySteps as number) ?? 0

      let totalBudget = 0
      let resolvedBudgetSource: 'healthkit' | 'steps' | 'none' = 'none'

      if (budgetSource === 'healthkit') {
        const budgetDoc = await safeDocGet(db.collection('daily_budgets').doc(`${userId}_${logicalDate}`))
        if (budgetDoc.exists) {
          totalBudget = (budgetDoc.data()!.budget as number) ?? 0
          resolvedBudgetSource = 'healthkit'
        }
      }

      if (totalBudget === 0 && dailySteps > 0) {
        const { start: s, end: e } = getDayRange(tz)
        const baselineCalories = stepsToCalories(dailySteps)
        const activitySnapshot = await db
          .collection('burns')
          .where('userId', '==', userId)
          .where('createdAt', '>=', s)
          .where('createdAt', '<=', e)
          .get()
        let activityCalories = 0
        activitySnapshot.forEach((doc) => {
          activityCalories += (doc.data().calories as number) ?? 0
        })
        totalBudget = baselineCalories + activityCalories
        resolvedBudgetSource = 'steps'
      }

      if (totalBudget > 0) {
        await summaryRef.set(
          { budget: totalBudget, budgetSource: resolvedBudgetSource },
          { merge: true },
        )
      }
    } catch (err) {
      console.error('budget snapshot error in saveMeal:', err)
    }
  })()

  return { id: mealRef.id, createdAt }
}

// Phase 1: Analyze meal — returns structured breakdown + questions, does NOT save unless high confidence
export const analyzeMealHandler = async (c: Context<AuthEnv>) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { imageBase64, mimeType, description } = body as {
    imageBase64?: string
    mimeType?: string
    description?: string
  }

  if (!imageBase64 && (!description || description.trim() === '')) {
    return c.json({ error: 'Provide an image or a description' }, 400)
  }

  // Validate image size (max ~4 MB decoded = ~5.3 MB base64)
  if (imageBase64 && imageBase64.length > 5_600_000) {
    return c.json({ error: 'Image is too large. Please use a smaller photo.' }, 400)
  }

  // Validate description length
  if (description && description.length > 2000) {
    return c.json({ error: 'Description is too long' }, 400)
  }

  const apiKey = process.env['ANTHROPIC_API_KEY']
  if (!apiKey) {
    console.error('ANTHROPIC_API_KEY is not configured')
    return c.json({ error: 'Service temporarily unavailable' }, 503)
  }

  const client = new Anthropic({ apiKey })
  const desc = description ?? ''
  const hasImage = !!imageBase64
  const userContent = buildUserContent(imageBase64, mimeType, desc)

  // Use Sonnet for image analysis (better vision), Haiku for text-only (same accuracy, lower cost)
  const model = hasImage ? 'claude-sonnet-4-6' : 'claude-haiku-4-5-20251001'

  const response = await client.messages.create({
    model,
    max_tokens: 1536,
    system: getSystemPrompt('analyze'),
    messages: [{ role: 'user', content: userContent }],
    output_config: {
      format: {
        type: 'json_schema',
        schema: MEAL_RESPONSE_SCHEMA,
      },
    },
  })

  const textContent = response.content.find((c) => c.type === 'text')
  if (!textContent || textContent.type !== 'text') {
    return c.json({ error: 'No text response from AI' }, 500)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let result: any
  try {
    result = parseClaudeResponse(textContent.text)
  } catch {
    console.error('Failed to parse AI response')
    return c.json({ error: 'Failed to analyze meal. Please try again.' }, 500)
  }

  const items = toMealItems(result.items ?? [])
  const totals = result.items?.length
    ? sumItems(result.items)
    : { calories: Math.round(result.calories ?? 0), proteinG: Math.round(result.protein_g ?? 0), carbsG: Math.round(result.carbs_g ?? 0), fatG: Math.round(result.fat_g ?? 0) }

  const questions = (result.questions ?? []) as Array<{
    id: string
    question: string
    options: string[]
    assumed: string
    item_index?: number
  }>

  // Macro-calorie consistency check: if formula-derived calories (P×4 + C×4 + F×9)
  // exceed stated calories by >15%, lower confidence to prevent auto-save.
  // Only flag when formula > stated to avoid false positives on alcoholic beverages
  // (alcohol contributes ~7 cal/g not captured by macros). Skip entirely when the
  // user supplied explicit cals/macros — they trump our heuristic.
  let effectiveConfidence: 'low' | 'medium' | 'high' = result.confidence ?? 'medium'
  if (totals.calories > 0 && !result.user_provided_values) {
    const macroDerived = (totals.proteinG * 4) + (totals.carbsG * 4) + (totals.fatG * 9)
    const discrepancy = (macroDerived - totals.calories) / totals.calories
    if (discrepancy > 0.15) {
      console.warn(`[meals] Macro-calorie inconsistency: stated=${totals.calories}, formula=${Math.round(macroDerived)}, discrepancy=+${(discrepancy * 100).toFixed(1)}% — lowering confidence`)
      effectiveConfidence = 'low'
    }
  }

  const isHighConfidence = effectiveConfidence === 'high' && questions.length === 0

  const analyzeResponse: AnalyzeResponse = {
    name: result.name,
    items,
    ...totals,
    confidence: effectiveConfidence,
    questions: questions.map((q) => ({
      id: q.id,
      question: q.question,
      options: q.options,
      assumed: q.assumed,
      itemIndex: q.item_index,
    })),
    saved: false,
  }

  // Auto-save if high confidence with no questions
  if (isHighConfidence) {
    const tz = c.req.header('X-Timezone') || undefined
    const { id, createdAt } = await saveMeal(userId, result.name, desc || null, items, totals, effectiveConfidence, undefined, tz)
    analyzeResponse.saved = true
    analyzeResponse.id = id
    analyzeResponse.createdAt = createdAt
  }

  return c.json(analyzeResponse)
}

// Phase 2: Confirm meal. Three paths: dryRun → recompute-with-answers and return WITHOUT
// saving (review preview); no answers → save the submitted analysis as-is (no Claude call);
// answers + !dryRun → re-call Claude and save (legacy path for old clients).
export const confirmMealHandler = async (c: Context<AuthEnv>) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { imageBase64, mimeType, description, analysis, answers, mealType, dryRun } = body as {
    imageBase64?: string
    mimeType?: string
    description?: string
    analysis: AnalyzeResponse
    answers: Record<string, string>
    mealType?: string
    dryRun?: boolean
  }

  if (!analysis) {
    return c.json({ error: 'Missing analysis data' }, 400)
  }

  const validMealTypes = new Set(['breakfast', 'lunch', 'dinner', 'snack'])
  const validatedMealType = (mealType && validMealTypes.has(mealType) ? mealType : undefined) as
    | 'breakfast' | 'lunch' | 'dinner' | 'snack' | undefined

  const desc = description ?? ''
  const hasAnswers = Object.keys(answers ?? {}).length > 0

  // Dry-run with nothing to refine: echo the analysis back unsaved so the client
  // can show exactly what a save would persist. Never writes.
  if (dryRun && !hasAnswers) {
    return c.json({ ...analysis, saved: false, questions: [], mealType: validatedMealType || null })
  }

  // If user accepted defaults (no answers changed), save the analysis as-is.
  // This is also the path the new client uses to commit a previewed refinement
  // (refined analysis re-sent with empty answers), so persist confidence verbatim
  // rather than forcing 'high' — keeps the saved meal identical to what was shown.
  const tz = c.req.header('X-Timezone') || undefined
  if (!hasAnswers) {
    const totals = {
      calories: analysis.calories,
      proteinG: analysis.proteinG,
      carbsG: analysis.carbsG,
      fatG: analysis.fatG,
    }
    const { id, createdAt } = await saveMeal(userId, analysis.name, desc || null, analysis.items, totals, analysis.confidence, validatedMealType, tz)
    return c.json({ ...analysis, saved: true, id, createdAt, questions: [], mealType: validatedMealType || null })
  }

  // Re-call Claude with the answers for a refined estimate
  const apiKey = process.env['ANTHROPIC_API_KEY']
  if (!apiKey) {
    return c.json({ error: 'Service temporarily unavailable' }, 503)
  }

  const client = new Anthropic({ apiKey })
  const hasImage = !!imageBase64
  const userContent = buildUserContent(imageBase64, mimeType, desc)

  // Match the model used during initial analyze
  const model = hasImage ? 'claude-sonnet-4-6' : 'claude-haiku-4-5-20251001'

  // Build multi-turn conversation: original analysis → user answers
  const response = await client.messages.create({
    model,
    max_tokens: 1536,
    system: getSystemPrompt('confirm'),
    messages: [
      { role: 'user', content: userContent },
      { role: 'assistant', content: JSON.stringify({
        name: analysis.name,
        items: analysis.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          calories: item.calories,
          protein_g: item.proteinG,
          carbs_g: item.carbsG,
          fat_g: item.fatG,
        })),
        confidence: analysis.confidence,
        questions: analysis.questions.map((q) => ({
          id: q.id,
          question: q.question,
          options: q.options,
          assumed: q.assumed,
          item_index: q.itemIndex,
        })),
      }) },
      { role: 'user', content: buildClarifyPrompt(answers) },
    ],
    output_config: {
      format: {
        type: 'json_schema',
        schema: MEAL_RESPONSE_SCHEMA,
      },
    },
  })

  const textContent = response.content.find((c) => c.type === 'text')
  if (!textContent || textContent.type !== 'text') {
    return c.json({ error: 'No text response from AI' }, 500)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let result: any
  try {
    result = parseClaudeResponse(textContent.text)
  } catch {
    console.error('Failed to parse refined AI response')
    return c.json({ error: 'Failed to refine analysis. Please try again.' }, 500)
  }

  const items = toMealItems(result.items ?? [])
  const totals = result.items?.length
    ? sumItems(result.items)
    : { calories: Math.round(result.calories ?? 0), proteinG: Math.round(result.protein_g ?? 0), carbsG: Math.round(result.carbs_g ?? 0), fatG: Math.round(result.fat_g ?? 0) }

  // Dry-run: return the refined estimate without saving. The client displays these
  // exact values on the review step, then commits them via the no-answers save path
  // above (no second Claude call), so the saved meal matches what was shown.
  if (dryRun) {
    return c.json({
      name: result.name,
      items,
      ...totals,
      confidence: result.confidence ?? 'medium',
      questions: [],
      saved: false,
      mealType: validatedMealType || null,
    })
  }

  const { id, createdAt } = await saveMeal(userId, result.name, desc || null, items, totals, result.confidence ?? 'high', validatedMealType, tz)

  const confirmResponse: AnalyzeResponse = {
    name: result.name,
    items,
    ...totals,
    confidence: result.confidence ?? 'high',
    questions: [],
    saved: true,
    id,
    createdAt,
    mealType: validatedMealType || null,
  }

  return c.json(confirmResponse)
}

export const meals = new Hono<AuthEnv>()

// POST /meals/analyze — Phase 1
meals.post('/analyze', analyzeMealHandler)

// POST /meals/confirm — Phase 2
meals.post('/confirm', confirmMealHandler)

// DELETE /meals/:id
meals.delete('/:id', async (c) => {
  const userId = c.get('userId')
  const mealId = c.req.param('id')
  const db = getDb()

  const mealRef = db.collection('meals').doc(mealId)

  // Use a transaction so auth check + delete + summary update are atomic
  const result = await db.runTransaction(async (tx) => {
    const mealDoc = await safeTxGet(tx, mealRef)

    if (!mealDoc.exists) {
      return { error: 'Meal not found', status: 404 as const }
    }

    const mealData = mealDoc.data()!
    if (mealData.userId !== userId) {
      return { error: 'Not authorized', status: 403 as const }
    }

    const createdAt = mealData.createdAt as string
    const tz = c.req.header('X-Timezone') || undefined
    const logicalDate = getLogicalDate(createdAt, tz)
    const summaryRef = db.collection('daily_summaries').doc(`${userId}_${logicalDate}`)
    const summaryDoc = await safeTxGet(tx, summaryRef)

    tx.delete(mealRef)

    if (summaryDoc.exists) {
      const data = summaryDoc.data()!
      tx.update(summaryRef, {
        calories: Math.max(0, (data.calories ?? 0) - (mealData.calories ?? 0)),
        proteinG: Math.max(0, (data.proteinG ?? 0) - (mealData.proteinG ?? 0)),
        carbsG: Math.max(0, (data.carbsG ?? 0) - (mealData.carbsG ?? 0)),
        fatG: Math.max(0, (data.fatG ?? 0) - (mealData.fatG ?? 0)),
        mealCount: Math.max(0, (data.mealCount ?? 0) - 1),
        updatedAt: new Date().toISOString(),
      })
    }

    return { ok: true }
  })

  if ('error' in result) {
    return c.json({ error: result.error }, result.status)
  }

  return c.json({ ok: true })
})

// POST /meals/relog/:id
meals.post('/relog/:id', async (c) => {
  const userId = c.get('userId')
  const mealId = c.req.param('id')
  const tz = c.req.header('X-Timezone') || undefined
  const db = getDb()

  const mealRef = db.collection('meals').doc(mealId)
  const mealDoc = await safeDocGet(mealRef)

  if (!mealDoc.exists) {
    return c.json({ error: 'Meal not found' }, 404)
  }

  const mealData = mealDoc.data()!
  if (mealData.userId !== userId) {
    return c.json({ error: 'Not authorized' }, 403)
  }

  const items = (mealData.items ?? []) as MealItem[]

  const { id, createdAt } = await saveMeal(
    userId,
    mealData.name as string,
    mealData.description as string | null,
    items,
    {
      calories: mealData.calories as number,
      proteinG: mealData.proteinG as number,
      carbsG: mealData.carbsG as number,
      fatG: mealData.fatG as number,
    },
    mealData.confidence as string || 'high',
    (mealData.mealType as string) || null,
    tz,
  )

  return c.json({ id, createdAt })
})

// POST /meals/:id/edit
meals.post('/:id/edit', async (c) => {
  const userId = c.get('userId')
  const mealId = c.req.param('id')
  const db = getDb()

  const body = await c.req.json()
  const { prompt } = body as { prompt?: string }

  if (!prompt || prompt.trim() === '') {
    return c.json({ error: 'Provide an edit prompt' }, 400)
  }

  if (prompt.length > 1000) {
    return c.json({ error: 'Edit prompt is too long' }, 400)
  }

  const mealRef = db.collection('meals').doc(mealId)
  const mealDoc = await safeDocGet(mealRef)

  if (!mealDoc.exists) {
    return c.json({ error: 'Meal not found' }, 404)
  }

  const mealData = mealDoc.data()!
  if (mealData.userId !== userId) {
    return c.json({ error: 'Not authorized' }, 403)
  }

  const apiKey = process.env['ANTHROPIC_API_KEY']
  if (!apiKey) {
    console.error('ANTHROPIC_API_KEY is not configured')
    return c.json({ error: 'Service temporarily unavailable' }, 503)
  }

  const currentMeal = {
    name: mealData.name as string,
    items: (mealData.items ?? []) as MealItem[],
    calories: mealData.calories as number,
    proteinG: mealData.proteinG as number,
    carbsG: mealData.carbsG as number,
    fatG: mealData.fatG as number,
    confidence: mealData.confidence as string,
  }

  const client = new Anthropic({ apiKey })
  const editPromptText = buildEditPrompt(currentMeal, prompt.trim())

  // Edits are always text-only, use Haiku
  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1536,
    system: getSystemPrompt('edit'),
    messages: [{ role: 'user', content: editPromptText }],
    output_config: {
      format: {
        type: 'json_schema',
        schema: MEAL_RESPONSE_SCHEMA,
      },
    },
  })

  const textContent = response.content.find((block) => block.type === 'text')
  if (!textContent || textContent.type !== 'text') {
    return c.json({ error: 'No text response from AI' }, 500)
  }

  let rawResult: Record<string, unknown>
  try {
    rawResult = parseClaudeResponse(textContent.text)
  } catch {
    console.error('Failed to parse AI edit response')
    return c.json({ error: 'Failed to parse edit result. Please try again.' }, 500)
  }

  const validated = validateMealResponse(rawResult)
  const { name, items, calories, proteinG, carbsG, fatG, confidence } = validated

  // Compute diff against the old values
  const createdAt = mealData.createdAt as string
  const tz = c.req.header('X-Timezone') || undefined
  const logicalDate = getLogicalDate(createdAt, tz)
  const summaryRef = db.collection('daily_summaries').doc(`${userId}_${logicalDate}`)

  const updatedAt = new Date().toISOString()

  await db.runTransaction(async (tx) => {
    // All reads must happen before any writes in Firestore transactions
    const freshMealDoc = await safeTxGet(tx, mealRef)
    if (!freshMealDoc.exists) throw new Error('Meal deleted during edit')
    const freshData = freshMealDoc.data()!
    const summaryDoc = await safeTxGet(tx, summaryRef)

    const calDiff = calories - (freshData.calories as number)
    const proteinDiff = proteinG - (freshData.proteinG as number)
    const carbsDiff = carbsG - (freshData.carbsG as number)
    const fatDiff = fatG - (freshData.fatG as number)

    tx.update(mealRef, {
      name,
      items,
      calories,
      proteinG,
      carbsG,
      fatG,
      confidence,
      updatedAt,
    })

    if (summaryDoc.exists) {
      tx.update(summaryRef, {
        calories: FieldValue.increment(calDiff),
        proteinG: FieldValue.increment(proteinDiff),
        carbsG: FieldValue.increment(carbsDiff),
        fatG: FieldValue.increment(fatDiff),
        updatedAt,
      })
    } else {
      tx.set(summaryRef, {
        userId,
        date: logicalDate,
        calories,
        proteinG,
        carbsG,
        fatG,
        mealCount: 1,
        updatedAt,
      })
    }
  })

  return c.json({
    id: mealId,
    name,
    items,
    calories,
    proteinG,
    carbsG,
    fatG,
    confidence,
    createdAt,
  })
})

// GET /meals
meals.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  const limit = Math.min(Number(c.req.query('limit')) || 100, 200)
  const startAfter = c.req.query('startAfter')

  let query = db
    .collection('meals')
    .where('userId', '==', userId)
    .orderBy('createdAt', 'desc')
    .limit(limit)

  if (startAfter) {
    query = query.startAfter(startAfter)
  }

  const snapshot = await query.get()

  const data = snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }))

  return c.json(data)
})

// GET /meals/today
meals.get('/today', async (c) => {
  const userId = c.get('userId')
  const tz = c.req.header('X-Timezone') || undefined
  const { start, end } = getDayRange(tz)
  const db = getDb()

  const snapshot = await db
    .collection('meals')
    .where('userId', '==', userId)
    .where('createdAt', '>=', start)
    .where('createdAt', '<=', end)
    .get()

  const totals: DayTotals = {
    calories: 0,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    mealCount: snapshot.size,
  }

  snapshot.forEach((doc) => {
    const data = doc.data()
    totals.calories += data.calories ?? 0
    totals.proteinG += data.proteinG ?? 0
    totals.carbsG += data.carbsG ?? 0
    totals.fatG += data.fatG ?? 0
  })

  return c.json(totals)
})
