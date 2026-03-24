import { Hono } from 'hono'
import { getDb } from '../lib/db'
import { getDayRange } from '../lib/day-boundary'
import { stepsToCalories } from '../lib/calories'
import type { AuthEnv, Burn } from '../types'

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
    console.error('getBurns error:', err)
    return c.json([])
  }
})

// GET /burns/today
burns.get('/today', async (c) => {
  const userId = c.get('userId')
  const { start, end } = getDayRange()
  const db = getDb()

  try {
    const settingsDoc = await db.collection('user_settings').doc(userId).get()
    const settingsData = settingsDoc.exists ? settingsDoc.data()! : {}
    const budgetSource = (settingsData.budgetSource as string) ?? 'manual'
    const dailySteps = (settingsData.dailySteps as number) ?? 0

    let totalBudget = 0

    if (budgetSource === 'healthkit') {
      // Use stored daily budget from iOS HealthKit sync
      const today = new Date().toISOString().split('T')[0]
      const budgetDoc = await db.collection('daily_budgets').doc(`${userId}_${today}`).get()
      if (budgetDoc.exists) {
        totalBudget = (budgetDoc.data()!.budget as number) ?? 0
      }
    }

    if (totalBudget === 0 && dailySteps > 0) {
      // Fallback to steps-based estimate
      const baselineCalories = stepsToCalories(dailySteps)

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

      totalBudget = baselineCalories + activityCalories
    }

    return c.json({
      calories: totalBudget,
      burnCount: totalBudget > 0 ? 1 : 0,
      budgetSource,
    })
  } catch (err) {
    console.error('getTodayBurns error:', err)
    return c.json({ calories: 0, burnCount: 0, baselineCalories: 0, activityCalories: 0 })
  }
})
