import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'

// Estimated total daily energy expenditure from steps (conservative).
// BMR baseline ~1,500 kcal + 0.035 kcal/step for activity.
// Based on Mifflin-St Jeor BMR estimates, 2024 Compendium of Physical
// Activities MET data, and Levine NEAT research.
const BASE_BMR = 1500
const CALORIES_PER_STEP = 0.035

export function stepsToCalories(steps: number): number {
  return Math.round(BASE_BMR + steps * CALORIES_PER_STEP)
}

export const setDailySteps = createServerFn({ method: 'POST' })
  .inputValidator((data: { steps: number }) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    if (data.steps < 0 || data.steps > 200000) {
      throw new Error('Steps must be between 0 and 200,000')
    }

    const db = getAdminDb()
    const calories = stepsToCalories(data.steps)

    // Upsert user settings doc
    const settingsRef = db.collection('user_settings').doc(user.userId)
    await settingsRef.set(
      { dailySteps: data.steps, dailyStepCalories: calories },
      { merge: true },
    )

    return { steps: data.steps, calories }
  })

export const getDailySteps = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    try {
      const db = getAdminDb()
      const doc = await db.collection('user_settings').doc(user.userId).get()

      if (!doc.exists) return null

      const data = doc.data()!
      const steps = (data.dailySteps as number) ?? 0
      return {
        steps,
        calories: (data.dailyStepCalories as number) ?? stepsToCalories(steps),
      }
    } catch (err) {
      console.error('getDailySteps error:', err)
      return null
    }
  },
)
