import { Hono } from 'hono'
import { log } from 'evlog'
import { getDb } from '../lib/db.js'
import { getDayRange, getLogicalDate } from '../lib/day-boundary.js'
import { computeBudget, readBodyStats } from '../lib/calories.js'
import type { AuthEnv, Burn } from '../types.js'

export const burns = new Hono<AuthEnv>()

// GET /burns
burns.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  try {
    const snapshot = await db
      .collection('burns')
      .where('userId', '==', userId)
      .orderBy('createdAt', 'desc')
      .get()

    const data = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    })) as Burn[]

    return c.json(data)
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getBurns' })
    return c.json([])
  }
})

// GET /burns/today
burns.get('/today', async (c) => {
  const userId = c.get('userId')
  const tz = c.req.header('X-Timezone') || undefined
  const { start, end } = getDayRange(tz)
  const logicalDate = getLogicalDate(new Date().toISOString(), tz)
  const db = getDb()

  try {
    const settingsDoc = await db.collection('user_settings').doc(userId).get()
    const settingsData = settingsDoc.exists ? settingsDoc.data()! : {}
    const budgetSource = (settingsData.budgetSource as string) ?? 'manual'
    const dailySteps = (settingsData.dailySteps as number) ?? 0

    let totalBudget = 0
    let resolvedBudgetSource: 'healthkit' | 'steps' | 'none' = 'none'

    if (budgetSource === 'healthkit') {
      // Use stored daily budget from iOS HealthKit sync
      const budgetDoc = await db.collection('daily_budgets').doc(`${userId}_${logicalDate}`).get()
      if (budgetDoc.exists) {
        totalBudget = (budgetDoc.data()!.budget as number) ?? 0
        resolvedBudgetSource = 'healthkit'
      }
    }

    if (totalBudget === 0 && dailySteps > 0) {
      // Get activity burns for today
      const activitySnapshot = await db
        .collection('burns')
        .where('userId', '==', userId)
        .where('createdAt', '>=', start)
        .where('createdAt', '<=', end)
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

    // Snapshot budget into daily_summaries (fire-and-forget)
    if (totalBudget > 0) {
      const summaryRef = db.collection('daily_summaries').doc(`${userId}_${logicalDate}`)
      summaryRef
        .set(
          {
            userId,
            date: logicalDate,
            budget: totalBudget,
            budgetSource: resolvedBudgetSource,
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        )
        .catch((err) =>
          log.error('burns', `budget snapshot error: ${err instanceof Error ? err.message : String(err)}`),
        )
    }

    return c.json({
      calories: totalBudget,
      burnCount: totalBudget > 0 ? 1 : 0,
      budgetSource: resolvedBudgetSource,
    })
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getTodayBurns' })
    return c.json({ calories: 0, burnCount: 0, budgetSource: 'none' })
  }
})
