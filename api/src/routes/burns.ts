import { Hono } from 'hono'
import { getDb } from '../lib/db'
import { computeTodayBudget } from '../lib/aggregates'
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
  const tz = c.req.header('X-Timezone') || undefined

  try {
    const { calories, budgetSource } = await computeTodayBudget(userId, tz)
    return c.json({
      calories,
      burnCount: calories > 0 ? 1 : 0,
      budgetSource,
    })
  } catch (err) {
    console.error('getTodayBurns error:', err)
    return c.json({ calories: 0, burnCount: 0, budgetSource: 'none' })
  }
})
