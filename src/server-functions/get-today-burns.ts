import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'
import { stepsToCalories } from './daily-steps'

export const getTodayBurns = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    try {
      const tz = process.env['TIMEZONE'] ?? 'UTC'
      const now = new Date()
      const localHour = parseInt(
        now.toLocaleTimeString('en-GB', { timeZone: tz, hour12: false }).slice(0, 2),
      )
      const isBeforeFourAM = localHour < 4

      const dayStartDate = isBeforeFourAM
        ? new Date(now.getTime() - 86400000).toLocaleDateString('en-CA', { timeZone: tz })
        : now.toLocaleDateString('en-CA', { timeZone: tz })
      const dayEndDate = isBeforeFourAM
        ? now.toLocaleDateString('en-CA', { timeZone: tz })
        : new Date(now.getTime() + 86400000).toLocaleDateString('en-CA', { timeZone: tz })

      const startOfDay = `${dayStartDate}T04:00:00`
      const endOfDay = `${dayEndDate}T03:59:59`

      const db = getAdminDb()

      // Get user's daily step setting for baseline burn
      const settingsDoc = await db.collection('user_settings').doc(user.userId).get()
      const dailySteps = settingsDoc.exists ? (settingsDoc.data()!.dailySteps as number ?? 0) : 0
      const baselineCalories = dailySteps > 0 ? stepsToCalories(dailySteps) : 0

      // Get activity burns (strava etc) for today
      const activitySnapshot = await db
        .collection('burns')
        .where('userId', '==', user.userId)
        .where('createdAt', '>=', startOfDay)
        .where('createdAt', '<=', endOfDay)
        .get()

      let activityCalories = 0
      activitySnapshot.forEach((doc) => {
        activityCalories += (doc.data().calories as number) ?? 0
      })

      return {
        calories: baselineCalories + activityCalories,
        burnCount: (dailySteps > 0 ? 1 : 0) + activitySnapshot.size,
        baselineCalories,
        activityCalories,
      }
    } catch (err) {
      console.error('getTodayBurns error:', err)
      return { calories: 0, burnCount: 0, baselineCalories: 0, activityCalories: 0 }
    }
  },
)
