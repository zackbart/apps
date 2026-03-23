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
    // Get daily step setting for baseline burn
    const settingsDoc = await db.collection('user_settings').doc(userId).get()
    const dailySteps = settingsDoc.exists
      ? ((settingsDoc.data()!.dailySteps as number) ?? 0)
      : 0
    const baselineCalories = dailySteps > 0 ? stepsToCalories(dailySteps) : 0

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

    return c.json({
      calories: baselineCalories + activityCalories,
      burnCount: (dailySteps > 0 ? 1 : 0) + activitySnapshot.size,
      baselineCalories,
      activityCalories,
    })
  } catch (err) {
    console.error('getTodayBurns error:', err)
    return c.json({ calories: 0, burnCount: 0, baselineCalories: 0, activityCalories: 0 })
  }
})
