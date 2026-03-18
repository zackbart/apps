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

      const db = getAdminDb()
      const snapshot = await db
        .collection('burns')
        .where('userId', '==', user.userId)
        .where('createdAt', '>=', startOfDay)
        .where('createdAt', '<=', endOfDay)
        .get()

      let calories = 0
      snapshot.forEach((doc) => {
        const data = doc.data()
        calories += data.calories ?? 0
      })

      return { calories, burnCount: snapshot.size }
    } catch (err) {
      console.error('getTodayBurns error:', err)
      return { calories: 0, burnCount: 0 }
    }
  },
)
