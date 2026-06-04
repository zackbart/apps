import { Hono } from 'hono'
import { log } from 'evlog'
import { getDb, safeDocGet } from '../lib/db.js'
import { getAuth } from 'firebase-admin/auth'
import type { AuthEnv } from '../types.js'

export const profile = new Hono<AuthEnv>()

const VALID_MODES = ['none', 'ratios', 'grams'] as const
type MacroGoalMode = (typeof VALID_MODES)[number]

function inferMode(data: Record<string, unknown>): MacroGoalMode {
  if (VALID_MODES.includes(data.macroGoalMode as MacroGoalMode)) {
    return data.macroGoalMode as MacroGoalMode
  }
  // Legacy: infer from presence of gram goals
  if (data.proteinGoalG != null || data.carbsGoalG != null || data.fatGoalG != null) {
    return 'grams'
  }
  return 'none'
}

// GET /profile
profile.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  try {
    const doc = await safeDocGet(db.collection('user_settings').doc(userId))
    const data = doc.exists ? doc.data()! : {}

    return c.json({
      displayName: (data.displayName as string) ?? null,
      budgetSource: (data.budgetSource as string) ?? 'manual',
      macroGoals: {
        mode: inferMode(data),
        proteinG: (data.proteinGoalG as number) ?? null,
        carbsG: (data.carbsGoalG as number) ?? null,
        fatG: (data.fatGoalG as number) ?? null,
        proteinRatio: (data.proteinRatio as number) ?? null,
        carbsRatio: (data.carbsRatio as number) ?? null,
        fatRatio: (data.fatRatio as number) ?? null,
      },
    })
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getProfile' })
    return c.json({
      displayName: null,
      budgetSource: 'manual',
      macroGoals: {
        mode: 'none' as MacroGoalMode,
        proteinG: null,
        carbsG: null,
        fatG: null,
        proteinRatio: null,
        carbsRatio: null,
        fatRatio: null,
      },
    })
  }
})

// POST /profile
profile.post('/', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { displayName, macroGoals } = body as {
    displayName?: string
    macroGoals?: {
      mode?: string
      proteinG?: number | null
      carbsG?: number | null
      fatG?: number | null
      proteinRatio?: number | null
      carbsRatio?: number | null
      fatRatio?: number | null
    }
  }
  const db = getDb()

  const updates: Record<string, unknown> = {}

  if (displayName !== undefined) {
    if (typeof displayName !== 'string') {
      return c.json({ error: 'displayName must be a string' }, 400)
    }
    updates.displayName = displayName.trim().slice(0, 100)
  }

  if (macroGoals !== undefined) {
    if (macroGoals.mode !== undefined) {
      if (!VALID_MODES.includes(macroGoals.mode as MacroGoalMode)) {
        return c.json({ error: `mode must be one of: ${VALID_MODES.join(', ')}` }, 400)
      }
      updates.macroGoalMode = macroGoals.mode
    }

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

    if (macroGoals.proteinRatio !== undefined) {
      const v = macroGoals.proteinRatio
      updates.proteinRatio = v !== null && !isNaN(v) ? Math.max(0, Math.min(100, Math.round(v))) : null
    }
    if (macroGoals.carbsRatio !== undefined) {
      const v = macroGoals.carbsRatio
      updates.carbsRatio = v !== null && !isNaN(v) ? Math.max(0, Math.min(100, Math.round(v))) : null
    }
    if (macroGoals.fatRatio !== undefined) {
      const v = macroGoals.fatRatio
      updates.fatRatio = v !== null && !isNaN(v) ? Math.max(0, Math.min(100, Math.round(v))) : null
    }
  }

  if (Object.keys(updates).length === 0) {
    return c.json({ error: 'No fields to update' }, 400)
  }

  await db.collection('user_settings').doc(userId).set(updates, { merge: true })

  // Best-effort: refresh denormalized users/{uid} doc so crew views stay current
  ;(async () => {
    try {
      const [settingsSnap, authUser] = await Promise.all([
        safeDocGet(db.collection('user_settings').doc(userId)),
        getAuth().getUser(userId),
      ])
      const settingsData = settingsSnap.exists ? settingsSnap.data()! : {}
      const displayName =
        (settingsData.displayName as string | undefined) ?? authUser.displayName ?? null
      const photoURL = authUser.photoURL ?? null
      await db
        .collection('users')
        .doc(userId)
        .set({ displayName, photoURL, updatedAt: new Date().toISOString() }, { merge: true })
    } catch (err) {
      // Detached refresh (runs after response) — standalone structured line.
      log.error('profile', `users refresh error: ${err instanceof Error ? err.message : String(err)}`)
    }
  })()

  return c.json({ ok: true, ...updates })
})
