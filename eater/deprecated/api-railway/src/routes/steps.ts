import { Hono } from 'hono'
import { getDb, safeDocGet } from '../lib/db.js'
import { stepsToCalories } from '../lib/calories.js'
import type { AuthEnv } from '../types.js'

export const steps = new Hono<AuthEnv>()

// GET /settings/steps
steps.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  try {
    const doc = await safeDocGet(db.collection('user_settings').doc(userId))
    if (!doc.exists) return c.json(null)

    const data = doc.data()!
    const s = (data.dailySteps as number) ?? 0
    const budgetSource = (data.budgetSource as string) ?? 'manual'

    // If budget is managed by HealthKit, try to get today's stored budget
    let todayBudget: number | null = null
    if (budgetSource === 'healthkit') {
      const today = new Date().toISOString().split('T')[0]
      const budgetDoc = await safeDocGet(db.collection('daily_budgets').doc(`${userId}_${today}`))
      if (budgetDoc.exists) {
        todayBudget = (budgetDoc.data()!.budget as number) ?? null
      }
    }

    return c.json({
      steps: s,
      calories: stepsToCalories(s),
      budgetSource,
      todayBudget,
    })
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getDailySteps' })
    return c.json(null)
  }
})

// POST /settings/steps
steps.post('/', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { steps: stepsValue } = body as { steps: number }

  if (stepsValue < 0 || stepsValue > 200_000) {
    return c.json({ error: 'Steps must be between 0 and 200,000' }, 400)
  }

  const calories = stepsToCalories(stepsValue)
  const db = getDb()

  await db
    .collection('user_settings')
    .doc(userId)
    .set({ dailySteps: stepsValue }, { merge: true })

  return c.json({ steps: stepsValue, calories })
})
