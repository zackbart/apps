import { Hono } from 'hono'
import { getDb } from '../lib/db'
import type { AuthEnv } from '../types'

export const profile = new Hono<AuthEnv>()

// GET /profile
profile.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  try {
    const doc = await db.collection('user_settings').doc(userId).get()
    const data = doc.exists ? doc.data()! : {}

    return c.json({
      displayName: (data.displayName as string) ?? null,
      budgetSource: (data.budgetSource as string) ?? 'manual',
    })
  } catch (err) {
    console.error('getProfile error:', err)
    return c.json({ displayName: null, budgetSource: 'manual' })
  }
})

// POST /profile
profile.post('/', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { displayName } = body as { displayName?: string }
  const db = getDb()

  const updates: Record<string, unknown> = {}
  if (displayName !== undefined) {
    updates.displayName = displayName.trim().slice(0, 100)
  }

  if (Object.keys(updates).length === 0) {
    return c.json({ error: 'No fields to update' }, 400)
  }

  await db.collection('user_settings').doc(userId).set(updates, { merge: true })

  return c.json({ ok: true, ...updates })
})
