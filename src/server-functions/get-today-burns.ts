import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'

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
      const logicalDate = dayStartDate

      const db = getAdminDb()

      // Fetch activity burns (strava etc) by createdAt range
      const activitySnapshot = await db
        .collection('burns')
        .where('userId', '==', user.userId)
        .where('createdAt', '>=', startOfDay)
        .where('createdAt', '<=', endOfDay)
        .get()

      // Fetch steps burns by logicalDate (they use upsert so createdAt may be stale)
      const stepsSnapshot = await db
        .collection('burns')
        .where('userId', '==', user.userId)
        .where('source', '==', 'steps')
        .where('logicalDate', '==', logicalDate)
        .get()

      let calories = 0
      let burnCount = 0
      const seen = new Set<string>()

      // Add activity burns
      activitySnapshot.forEach((doc) => {
        seen.add(doc.id)
        calories += (doc.data().calories as number) ?? 0
        burnCount++
      })

      // Add steps burns (avoid double-counting if already in activity snapshot)
      stepsSnapshot.forEach((doc) => {
        if (!seen.has(doc.id)) {
          calories += (doc.data().calories as number) ?? 0
          burnCount++
        }
      })

      return { calories, burnCount }
    } catch (err) {
      console.error('getTodayBurns error:', err)
      return { calories: 0, burnCount: 0 }
    }
  },
)
