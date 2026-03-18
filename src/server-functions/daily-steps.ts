import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'

// Estimated total daily energy expenditure from steps (conservative).
// BMR baseline ~1,500 kcal + 0.035 kcal/step for activity.
// Based on Mifflin-St Jeor BMR estimates, 2024 Compendium of Physical
// Activities MET data, and Levine NEAT research.
const BASE_BMR = 1500
const CALORIES_PER_STEP = 0.035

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
    const calories = Math.round(BASE_BMR + data.steps * CALORIES_PER_STEP)

    const tz = process.env['TIMEZONE'] ?? 'UTC'
    const now = new Date()
    const localHour = parseInt(
      now.toLocaleTimeString('en-GB', { timeZone: tz, hour12: false }).slice(0, 2),
    )
    const isBeforeFourAM = localHour < 4
    const logicalDate = isBeforeFourAM
      ? new Date(now.getTime() - 86400000).toLocaleDateString('en-CA', { timeZone: tz })
      : now.toLocaleDateString('en-CA', { timeZone: tz })

    // Upsert: check if there's already a steps burn for today
    const existing = await db
      .collection('burns')
      .where('userId', '==', user.userId)
      .where('source', '==', 'steps')
      .where('logicalDate', '==', logicalDate)
      .get()

    if (!existing.empty) {
      // Update existing
      const docRef = existing.docs[0]!.ref
      await docRef.update({
        calories,
        activityName: `${data.steps.toLocaleString()} steps`,
        durationMinutes: null,
      })
      return { id: existing.docs[0]!.id, steps: data.steps, calories }
    }

    // Create new
    const docRef = await db.collection('burns').add({
      userId: user.userId,
      source: 'steps',
      activityName: `${data.steps.toLocaleString()} steps`,
      calories,
      durationMinutes: null,
      createdAt: new Date().toISOString(),
      logicalDate,
      externalId: null,
    })

    return { id: docRef.id, steps: data.steps, calories }
  })

export const getTodaySteps = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    try {
      const db = getAdminDb()
      const tz = process.env['TIMEZONE'] ?? 'UTC'
      const now = new Date()
      const localHour = parseInt(
        now.toLocaleTimeString('en-GB', { timeZone: tz, hour12: false }).slice(0, 2),
      )
      const isBeforeFourAM = localHour < 4
      const logicalDate = isBeforeFourAM
        ? new Date(now.getTime() - 86400000).toLocaleDateString('en-CA', { timeZone: tz })
        : now.toLocaleDateString('en-CA', { timeZone: tz })

      const snapshot = await db
        .collection('burns')
        .where('userId', '==', user.userId)
        .where('source', '==', 'steps')
        .where('logicalDate', '==', logicalDate)
        .get()

      if (snapshot.empty) return null

      const data = snapshot.docs[0]!.data()
      // Extract step count from activity name
      const stepsMatch = (data.activityName as string).replace(/,/g, '').match(/^(\d+) steps$/)
      return {
        steps: stepsMatch ? parseInt(stepsMatch[1]!) : 0,
        calories: data.calories as number,
      }
    } catch (err) {
      console.error('getTodaySteps error:', err)
      return null
    }
  },
)
