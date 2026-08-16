import { Hono } from 'hono'
import type { Context } from 'hono'
import Anthropic from '@anthropic-ai/sdk'
import { log } from 'evlog'
import { getDb, safeDocGet, safeTxGet } from '../lib/db.js'
import { FieldValue } from 'firebase-admin/firestore'
import { getDayRange, getLogicalDate } from '../lib/day-boundary.js'
import { computeBudget, readBodyStats } from '../lib/calories.js'
import { getSystemPrompt, buildEditPrompt, parseClaudeResponse, validateMealResponse } from '../lib/prompts.js'
import { groundMealItems, type RawAnalyzedItem } from '../lib/grounding.js'
import { isAtwaterConsistent, needsEscalation, aggregateSamples, type Confidence, type Sample } from '../lib/confidence.js'
import type { AuthEnv, MealItem, AnalyzeResponse, DayTotals } from '../types.js'

// Opt-in accuracy levers (default off → production behavior unchanged):
//   EATER_TIERED_MODEL      — model id to escalate to on low confidence (e.g. claude-opus-4-8)
//   EATER_MULTISAMPLE_COUNT — extra samples to draw on uncertain meals for agreement-based confidence
const TIERED_MODEL = process.env['EATER_TIERED_MODEL']?.trim() || undefined
const MULTISAMPLE_COUNT = Math.max(0, Math.min(4, Number(process.env['EATER_MULTISAMPLE_COUNT']) || 0))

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
          fiber_g: { type: 'number' as const },
        },
        required: ['name', 'quantity', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g'] as const,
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

// A weak time-of-day prior. Research (docs/calorie-accuracy-research.md) shows
// information beats model size; meal timing is free context we already have.
// Kept deliberately weak so it never overrides what the photo/description shows.
function timeContextLine(timeOfDay?: string): string {
  if (!timeOfDay) return ''
  return `\n\nContext: this meal was logged around ${timeOfDay} local time. Use typical meal timing as a weak hint for identification and portion only — never override what the photo or description actually shows.`
}

function buildUserPrompt(description: string, hasImage: boolean, timeOfDay?: string): string {
  if (hasImage) {
    return `Analyze this food photo${description ? ` (described as: "${description}")` : ''}.

Break the meal into individual components. For each component, estimate the portion size based on visual cues (plate size, utensils, reference objects) and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.${timeContextLine(timeOfDay)}`
  }

  return `Analyze this meal based on the description: "${description}".

Break the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.${timeContextLine(timeOfDay)}`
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
  timeOfDay?: string,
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
        // Cache the (large) image so the multi-sample/escalation passes within a
        // single request re-read it from cache instead of re-uploading. 5-min TTL
        // easily covers one request's sequential calls. Cost/latency only.
        cache_control: { type: 'ephemeral' },
      },
      { type: 'text', text: buildUserPrompt(description, true, timeOfDay) },
    ]
  }
  return [{ type: 'text', text: buildUserPrompt(description, false, timeOfDay) }]
}

// Cache the large, static system prompt (USDA table + priors) across every call,
// including the multi-sample loop within one request. Caching changes cost and
// latency only — never the output.
function cachedSystem(mode: 'analyze' | 'confirm' | 'edit'): Anthropic.MessageCreateParams['system'] {
  return [{ type: 'text', text: getSystemPrompt(mode), cache_control: { type: 'ephemeral' } }]
}

// Derive a friendly local time-of-day string (e.g. "8:15 AM") from the request's
// timezone, for the weak meal-time prior. Returns undefined on any failure.
function localTimeOfDay(tz?: string): string | undefined {
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: tz || 'UTC',
    }).format(new Date())
  } catch {
    return undefined
  }
}

function sumItems(items: Array<{ calories: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g?: number }>): {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG: number
} {
  const raw = items.reduce(
    (acc, item) => ({
      calories: acc.calories + item.calories,
      proteinG: acc.proteinG + item.protein_g,
      carbsG: acc.carbsG + item.carbs_g,
      fatG: acc.fatG + item.fat_g,
      fiberG: acc.fiberG + (item.fiber_g ?? 0),
    }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  )
  // Round to integers — iOS decodes as Int, fractional values would cause decode failures
  return {
    calories: Math.round(raw.calories),
    proteinG: Math.round(raw.proteinG),
    carbsG: Math.round(raw.carbsG),
    fatG: Math.round(raw.fatG),
    fiberG: Math.round(raw.fiberG),
  }
}

function toMealItems(rawItems: Array<{ name: string; quantity: string; calories: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g?: number }>): MealItem[] {
  return rawItems.map((item) => ({
    name: item.name,
    quantity: item.quantity,
    calories: Math.round(item.calories),
    proteinG: Math.round(item.protein_g),
    carbsG: Math.round(item.carbs_g),
    fatG: Math.round(item.fat_g),
    fiberG: Math.round(item.fiber_g ?? 0),
  }))
}

async function saveMeal(
  userId: string,
  name: string,
  description: string | null,
  items: MealItem[],
  totals: { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG?: number },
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
    fiberG: totals.fiberG ?? 0,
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
      fiberG: FieldValue.increment(totals.fiberG ?? 0),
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
        // BMR (from body stats when available) + activity, without double-counting
        // steps against measured burns. Falls back to the flat 1500 baseline.
        totalBudget = computeBudget({
          bodyStats: readBodyStats(settingsData),
          dailySteps,
          activityCalories,
        }).budget
        resolvedBudgetSource = 'steps'
      }

      if (totalBudget > 0) {
        await summaryRef.set(
          { budget: totalBudget, budgetSource: resolvedBudgetSource },
          { merge: true },
        )
      }
    } catch (err) {
      // Detached side-effect — runs after the response, so it can't join the
      // request wide event; emit a standalone structured line.
      log.error('budget', `snapshot error in saveMeal: ${err instanceof Error ? err.message : String(err)}`)
    }
  })()

  return { id: mealRef.id, createdAt }
}

type RawAnalysis = {
  name?: string
  items?: RawAnalyzedItem[]
  calories?: number
  protein_g?: number
  carbs_g?: number
  fat_g?: number
  fiber_g?: number
  confidence?: Confidence
  user_provided_values?: boolean
  questions?: Array<{ id: string; question: string; options: string[]; assumed: string; item_index?: number }>
}

// Per-request Anthropic token accumulator. A single meal analysis can make
// several Claude calls (base + optional escalation + multi-sample loop), so we
// SUM usage across all of them and attach one `ai` object to the request's wide
// event. Raw token counts only — cost is computed downstream, never with a
// hardcoded price table that would silently rot.
type AiUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  callCount: number
  model?: string
}

function newAiUsage(): AiUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, callCount: 0 }
}

function recordUsage(acc: AiUsage, model: string, usage: Anthropic.Usage | undefined | null): void {
  if (!usage) return
  acc.inputTokens += usage.input_tokens ?? 0
  acc.outputTokens += usage.output_tokens ?? 0
  acc.cacheReadTokens += usage.cache_read_input_tokens ?? 0
  acc.cacheWriteTokens += usage.cache_creation_input_tokens ?? 0
  acc.callCount += 1
  acc.model = model
}

// One analyze pass: call Claude, parse JSON. Returns null on transport/parse
// failure — the whole call is guarded so a transient API error (429/529) during
// an optional escalation or multi-sample pass degrades to the base result
// instead of throwing out of the handler and 500-ing an already-good analysis.
async function analyzeOnce(
  client: Anthropic,
  model: string,
  userContent: ClaudeContent,
  usage?: AiUsage,
): Promise<RawAnalysis | null> {
  try {
    const response = await client.messages.create({
      model,
      max_tokens: 1536,
      system: cachedSystem('analyze'),
      messages: [{ role: 'user', content: userContent }],
      output_config: { format: { type: 'json_schema', schema: MEAL_RESPONSE_SCHEMA } },
    })
    if (usage) recordUsage(usage, model, response.usage)
    const textContent = response.content.find((b) => b.type === 'text')
    if (!textContent || textContent.type !== 'text') return null
    return parseClaudeResponse(textContent.text) as RawAnalysis
  } catch (err) {
    // Helper has no request context — emit a standalone structured warn line.
    log.warn('meals', `analyzeOnce failed (model=${model}): ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

// Apply conservative server-side grounding to a pass's items (skip when the user
// supplied explicit values). Mutates nothing; returns a possibly-grounded copy.
function groundPass(result: RawAnalysis): RawAnalysis {
  if (!result.items?.length || result.user_provided_values) return result
  const { items, corrections } = groundMealItems(result.items)
  if (corrections.length > 0) {
    log.warn(
      'meals',
      `Grounded ${corrections.length} item(s) vs canonical table: ` +
        corrections.map((x) => `${x.item} ${x.before.calories}→${x.after.calories}cal`).join('; '),
    )
    return { ...result, items }
  }
  return result
}

function totalsOf(result: RawAnalysis): { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number } {
  return result.items?.length
    ? sumItems(result.items)
    : {
        calories: Math.round(result.calories ?? 0),
        proteinG: Math.round(result.protein_g ?? 0),
        carbsG: Math.round(result.carbs_g ?? 0),
        fatG: Math.round(result.fat_g ?? 0),
        fiberG: Math.round(result.fiber_g ?? 0),
      }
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
    c.get('log')?.error('ANTHROPIC_API_KEY is not configured')
    return c.json({ error: 'Service temporarily unavailable' }, 503)
  }

  const client = new Anthropic({ apiKey })
  const desc = description ?? ''
  const hasImage = !!imageBase64
  const timeOfDay = localTimeOfDay(c.req.header('X-Timezone') || undefined)
  const userContent = buildUserContent(imageBase64, mimeType, desc, timeOfDay)

  // Accumulate Claude token usage across every call this request makes.
  const ai = newAiUsage()

  // Use Sonnet for image analysis (better vision), Haiku for text-only (same accuracy, lower cost)
  const baseModel = hasImage ? 'claude-sonnet-4-6' : 'claude-haiku-4-5-20251001'

  let result = await analyzeOnce(client, baseModel, userContent, ai)
  if (!result) {
    c.get('log')?.set({ ai })
    c.get('log')?.error('No parseable AI response')
    return c.json({ error: 'Failed to analyze meal. Please try again.' }, 500)
  }

  // Conservative server-side grounding against the canonical per-100g table.
  result = groundPass(result)

  let modelConfidence: Confidence = result.confidence ?? 'medium'
  let questions = (result.questions ?? []) as Array<{
    id: string
    question: string
    options: string[]
    assumed: string
    item_index?: number
  }>

  // Tiered escalation (opt-in via EATER_TIERED_MODEL): on low confidence or open
  // questions, retry image analysis with a stronger model and prefer its result.
  if (TIERED_MODEL && hasImage && needsEscalation(modelConfidence, questions.length)) {
    const escalated = await analyzeOnce(client, TIERED_MODEL, userContent, ai)
    if (escalated) {
      result = groundPass(escalated)
      modelConfidence = result.confidence ?? modelConfidence
      questions = (result.questions ?? []) as typeof questions
    }
  }

  const totals = totalsOf(result)

  // Multi-sample agreement (opt-in via EATER_MULTISAMPLE_COUNT): when still
  // uncertain, draw extra samples and DERIVE confidence from how tightly they
  // agree — a better signal than the model's self-reported confidence. We keep
  // the primary result's items/totals (so they stay consistent) and only use the
  // agreement to adjust confidence.
  let derivedConfidence: Confidence | null = null
  if (MULTISAMPLE_COUNT > 0 && needsEscalation(modelConfidence, questions.length)) {
    const sampleModel = TIERED_MODEL && hasImage ? TIERED_MODEL : baseModel
    const samples: Sample[] = [{ ...totals, confidence: modelConfidence }]
    for (let i = 0; i < MULTISAMPLE_COUNT; i++) {
      const s = await analyzeOnce(client, sampleModel, userContent, ai)
      if (s) samples.push({ ...totalsOf(groundPass(s)), confidence: s.confidence ?? 'medium' })
    }
    if (samples.length >= 2) {
      const agg = aggregateSamples(samples)
      derivedConfidence = agg.derivedConfidence
      c.get('log')?.set({
        multiSample: {
          n: agg.sampleCount,
          calorieCV: Number(agg.calorieCV.toFixed(2)),
          derived: agg.derivedConfidence,
        },
      })
    }
  }

  const items = toMealItems(result.items ?? [])

  // Atwater 4/4/9 guardrail: if macro-derived calories exceed stated by >15%,
  // the item is internally inconsistent — downgrade to prevent auto-save. Skipped
  // when the user supplied explicit cals/macros, and the band tolerates alcohol
  // (~7 cal/g not captured by macros). See lib/confidence.ts.
  let effectiveConfidence: Confidence = derivedConfidence ?? modelConfidence
  if (totals.calories > 0 && !result.user_provided_values && !isAtwaterConsistent(totals)) {
    c.get('log')?.set({ atwater: { consistent: false } })
    effectiveConfidence = 'low'
  }

  // Attach the accumulated AI usage + final analysis signal to the wide event.
  c.get('log')?.set({ ai, meal: { confidence: effectiveConfidence, items: items.length } })

  const isHighConfidence = effectiveConfidence === 'high' && questions.length === 0

  const mealName = result.name ?? 'Meal'
  const analyzeResponse: AnalyzeResponse = {
    name: mealName,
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
    const { id, createdAt } = await saveMeal(userId, mealName, desc || null, items, totals, effectiveConfidence, undefined, tz)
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
      fiberG: analysis.fiberG,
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
  let response
  try {
    response = await client.messages.create({
      model,
      max_tokens: 1536,
      system: cachedSystem('confirm'),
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
            fiber_g: item.fiberG ?? 0,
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
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error('confirm refine call failed'))
    return c.json({ error: 'Failed to refine analysis. Please try again.' }, 500)
  }

  // One Claude call on this path — record its token usage on the wide event.
  const ai = newAiUsage()
  recordUsage(ai, model, response.usage)
  c.get('log')?.set({ ai })

  const textContent = response.content.find((c) => c.type === 'text')
  if (!textContent || textContent.type !== 'text') {
    return c.json({ error: 'No text response from AI' }, 500)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let result: any
  try {
    result = parseClaudeResponse(textContent.text)
  } catch {
    c.get('log')?.error('Failed to parse refined AI response')
    return c.json({ error: 'Failed to refine analysis. Please try again.' }, 500)
  }

  const items = toMealItems(result.items ?? [])
  const totals = result.items?.length
    ? sumItems(result.items)
    : { calories: Math.round(result.calories ?? 0), proteinG: Math.round(result.protein_g ?? 0), carbsG: Math.round(result.carbs_g ?? 0), fatG: Math.round(result.fat_g ?? 0), fiberG: Math.round(result.fiber_g ?? 0) }

  const confirmName = result.name ?? 'Meal'

  // Dry-run: return the refined estimate without saving. The client displays these
  // exact values on the review step, then commits them via the no-answers save path
  // above (no second Claude call), so the saved meal matches what was shown.
  if (dryRun) {
    return c.json({
      name: confirmName,
      items,
      ...totals,
      confidence: result.confidence ?? 'medium',
      questions: [],
      saved: false,
      mealType: validatedMealType || null,
    })
  }

  const { id, createdAt } = await saveMeal(userId, confirmName, desc || null, items, totals, result.confidence ?? 'high', validatedMealType, tz)

  const confirmResponse: AnalyzeResponse = {
    name: confirmName,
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
        fiberG: Math.max(0, (data.fiberG ?? 0) - (mealData.fiberG ?? 0)),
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
      fiberG: (mealData.fiberG as number) ?? 0,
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
    c.get('log')?.error('ANTHROPIC_API_KEY is not configured')
    return c.json({ error: 'Service temporarily unavailable' }, 503)
  }

  const currentMeal = {
    name: mealData.name as string,
    items: (mealData.items ?? []) as MealItem[],
    calories: mealData.calories as number,
    proteinG: mealData.proteinG as number,
    carbsG: mealData.carbsG as number,
    fatG: mealData.fatG as number,
    fiberG: (mealData.fiberG as number | undefined) ?? 0,
    confidence: mealData.confidence as string,
  }

  const client = new Anthropic({ apiKey })
  const editPromptText = buildEditPrompt(currentMeal, prompt.trim())

  // Edits are always text-only, use Haiku
  let response
  try {
    response = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1536,
      system: cachedSystem('edit'),
      messages: [{ role: 'user', content: editPromptText }],
      output_config: {
        format: {
          type: 'json_schema',
          schema: MEAL_RESPONSE_SCHEMA,
        },
      },
    })
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error('edit call failed'))
    return c.json({ error: 'Failed to edit meal. Please try again.' }, 500)
  }

  // One Claude call on this path — record its token usage on the wide event.
  const ai = newAiUsage()
  recordUsage(ai, 'claude-haiku-4-5-20251001', response.usage)
  c.get('log')?.set({ ai })

  const textContent = response.content.find((block) => block.type === 'text')
  if (!textContent || textContent.type !== 'text') {
    return c.json({ error: 'No text response from AI' }, 500)
  }

  let rawResult: Record<string, unknown>
  try {
    rawResult = parseClaudeResponse(textContent.text)
  } catch {
    c.get('log')?.error('Failed to parse AI edit response')
    return c.json({ error: 'Failed to parse edit result. Please try again.' }, 500)
  }

  const validated = validateMealResponse(rawResult)
  const { name, items, calories, proteinG, carbsG, fatG, fiberG, confidence } = validated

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
    const fiberDiff = fiberG - ((freshData.fiberG as number) ?? 0)

    tx.update(mealRef, {
      name,
      items,
      calories,
      proteinG,
      carbsG,
      fatG,
      fiberG,
      confidence,
      updatedAt,
    })

    if (summaryDoc.exists) {
      tx.update(summaryRef, {
        calories: FieldValue.increment(calDiff),
        proteinG: FieldValue.increment(proteinDiff),
        carbsG: FieldValue.increment(carbsDiff),
        fatG: FieldValue.increment(fatDiff),
        fiberG: FieldValue.increment(fiberDiff),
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
        fiberG,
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
    fiberG,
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
    fiberG: 0,
    mealCount: snapshot.size,
  }

  snapshot.forEach((doc) => {
    const data = doc.data()
    totals.calories += data.calories ?? 0
    totals.proteinG += data.proteinG ?? 0
    totals.carbsG += data.carbsG ?? 0
    totals.fatG += data.fatG ?? 0
    totals.fiberG = (totals.fiberG ?? 0) + (data.fiberG ?? 0)
  })

  return c.json(totals)
})
