import { Hono } from 'hono'
import { getDb } from '../lib/db.js'
import type { AuthEnv, DailySummary } from '../types.js'

export const dailySummaries = new Hono<AuthEnv>()

// GET /daily-summaries
dailySummaries.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  try {
    const limit = Math.min(Number(c.req.query('limit')) || 90, 365)

    const snapshot = await db
      .collection('daily_summaries')
      .where('userId', '==', userId)
      .orderBy('date', 'desc')
      .limit(limit)
      .get()

    const data = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    })) as DailySummary[]

    return c.json(data)
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getDailySummaries' })
    return c.json([])
  }
})
