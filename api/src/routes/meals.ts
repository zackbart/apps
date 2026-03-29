import { Hono } from 'hono'
import type { Context } from 'hono'
import Anthropic from '@anthropic-ai/sdk'
import { getDb } from '../lib/db'
import { FieldValue } from 'firebase-admin/firestore'
import { getDayRange } from '../lib/day-boundary'
import { stepsToCalories } from '../lib/calories'
import type { AuthEnv, Meal, DayTotals } from '../types'

const SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Estimate the portion size based on visual cues (if image provided) or typical serving sizes (if text only)
3. Calculate macronutrients based on that portion estimate
4. Provide a confidence level based on how clearly identifiable the food and portion size are

Always respond with valid JSON only, no markdown, no explanation outside the JSON object.`

const JSON_FORMAT = `{
  "name": "descriptive name of the food",
  "calories": <number>,
  "protein_g": <number>,
  "carbs_g": <number>,
  "fat_g": <number>,
  "confidence": "low" | "medium" | "high",
  "portion_notes": "explanation of portion size reasoning and how you estimated it"
}`

function buildUserPrompt(description: string, hasImage: boolean): string {
  if (hasImage) {
    return `Analyze this food photo${description ? ` (described as: "${description}")` : ''}.

First, reason about the portion size based on what you can see in the image - look for visual cues like plate size, utensils, or other reference objects.

Then estimate the macronutrients for the identified portion.

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
  }

  return `Analyze this meal based on the description: "${description}".

Reason about a typical portion size for this meal, considering standard serving sizes and common preparations.

Then estimate the macronutrients for that portion.

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
}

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

  const apiKey = process.env['ANTHROPIC_API_KEY']
  if (!apiKey) {
    console.error('ANTHROPIC_API_KEY is not configured')
    return c.json({ error: 'Service temporarily unavailable' }, 503)
  }

  const client = new Anthropic({ apiKey })
  const hasImage = !!imageBase64
  const desc = description ?? ''

  const userContent: Anthropic.MessageParam['content'] = hasImage
    ? [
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
        { type: 'text', text: buildUserPrompt(desc, true) },
      ]
    : [{ type: 'text', text: buildUserPrompt(desc, false) }]

  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 512,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userContent }],
  })

  const textContent = response.content.find((c) => c.type === 'text')
  if (!textContent || textContent.type !== 'text') {
    return c.json({ error: 'No text response from AI' }, 500)
  }

  let result
  try {
    const cleaned = textContent.text
      .replace(/^```(?:json)?\s*/m, '')
      .replace(/\s*```$/m, '')
      .trim()
    result = JSON.parse(cleaned)
  } catch {
    console.error('Failed to parse AI response:', textContent.text)
    return c.json({ error: 'Failed to analyze meal. Please try again.' }, 500)
  }

  const createdAt = new Date().toISOString()
  const db = getDb()

  // Batch write: meal doc + daily summary upsert (atomic)
  const batch = db.batch()

  const mealRef = db.collection('meals').doc()
  batch.set(mealRef, {
    userId,
    name: result.name,
    description: desc || null,
    calories: result.calories,
    proteinG: result.protein_g,
    carbsG: result.carbs_g,
    fatG: result.fat_g,
    confidence: result.confidence,
    portionNotes: result.portion_notes,
    createdAt,
  })

  // Upsert daily summary with increments (safe for concurrent writes)
  const logicalDate = getDayRange().start.slice(0, 10)
  const summaryRef = db.collection('daily_summaries').doc(`${userId}_${logicalDate}`)
  batch.set(
    summaryRef,
    {
      userId,
      date: logicalDate,
      calories: FieldValue.increment(result.calories),
      proteinG: FieldValue.increment(result.protein_g),
      carbsG: FieldValue.increment(result.carbs_g),
      fatG: FieldValue.increment(result.fat_g),
      mealCount: FieldValue.increment(1),
      updatedAt: createdAt,
    },
    { merge: true },
  )

  await batch.commit()

  // Snapshot budget into daily_summaries (fire-and-forget, don't block response)
  ;(async () => {
    try {
      const settingsDoc = await db.collection('user_settings').doc(userId).get()
      const settingsData = settingsDoc.exists ? settingsDoc.data()! : {}
      const budgetSource = (settingsData.budgetSource as string) ?? 'manual'
      const dailySteps = (settingsData.dailySteps as number) ?? 0

      let totalBudget = 0
      let resolvedBudgetSource: 'healthkit' | 'steps' | 'none' = 'none'

      if (budgetSource === 'healthkit') {
        const budgetDoc = await db.collection('daily_budgets').doc(`${userId}_${logicalDate}`).get()
        if (budgetDoc.exists) {
          totalBudget = (budgetDoc.data()!.budget as number) ?? 0
          resolvedBudgetSource = 'healthkit'
        }
      }

      if (totalBudget === 0 && dailySteps > 0) {
        const { start: s, end: e } = getDayRange()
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
      console.error('budget snapshot error in analyzeMeal:', err)
    }
  })()

  return c.json({ ...result, id: mealRef.id, createdAt })
}

export const meals = new Hono<AuthEnv>()

// POST /meals/analyze
meals.post('/analyze', analyzeMealHandler)

// GET /meals
meals.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  const snapshot = await db
    .collection('meals')
    .where('userId', '==', userId)
    .orderBy('createdAt', 'desc')
    .get()

  const data = snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  })) as Meal[]

  return c.json(data)
})

// GET /meals/today
meals.get('/today', async (c) => {
  const userId = c.get('userId')
  const { start, end } = getDayRange()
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
