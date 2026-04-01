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
      macroGoals: {
        proteinG: (data.proteinGoalG as number) ?? null,
        carbsG: (data.carbsGoalG as number) ?? null,
        fatG: (data.fatGoalG as number) ?? null,
      },
    })
  } catch (err) {
    console.error('getProfile error:', err)
    return c.json({ displayName: null, budgetSource: 'manual', macroGoals: { proteinG: null, carbsG: null, fatG: null } })
  }
})

// POST /profile
profile.post('/', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { displayName, macroGoals } = body as {
    displayName?: string
    macroGoals?: { proteinG?: number | null; carbsG?: number | null; fatG?: number | null }
  }
  const db = getDb()

  const updates: Record<string, unknown> = {}
  if (displayName !== undefined) {
    updates.displayName = displayName.trim().slice(0, 100)
  }
  if (macroGoals !== undefined) {
    if (macroGoals.proteinG !== undefined) {
      const v = macroGoals.proteinG
      updates.proteinGoalG = v !== null && !isNaN(v) ? Math.max(0, Math.min(1000, Math.round(v))) : null
    }
    if (macroGoals.carbsG !== undefined) {
      const v = macroGoals.carbsG
      updates.carbsGoalG = v !== null && !isNaN(v) ? Math.max(0, Math.min(2000, Math.round(v))) : null
    }
    if (macroGoals.fatG !== undefined) {
      const v = macroGoals.fatG
      updates.fatGoalG = v !== null && !isNaN(v) ? Math.max(0, Math.min(1000, Math.round(v))) : null
    }
  }

  if (Object.keys(updates).length === 0) {
    return c.json({ error: 'No fields to update' }, 400)
  }

  await db.collection('user_settings').doc(userId).set(updates, { merge: true })

  return c.json({ ok: true, ...updates })
})
