import { createServerFn } from '@tanstack/react-start'
import { db } from '../db'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { getSessionUser } from './auth'

export type DayTotals = {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  mealCount: number
}

export const getTodayTotals = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const tz = process.env['TIMEZONE'] ?? 'UTC'
    const now = new Date()
    const localHour = parseInt(
      now.toLocaleTimeString('en-GB', { timeZone: tz, hour12: false }).slice(0, 2),
    )
    const isBeforeFourAM = localHour < 4

    // Days run from 4 AM to 3:59 AM. If it's before 4 AM, we're still in "yesterday's" day.
    const dayStartDate = isBeforeFourAM
      ? new Date(now.getTime() - 86400000).toLocaleDateString('en-CA', { timeZone: tz })
      : now.toLocaleDateString('en-CA', { timeZone: tz })
    const dayEndDate = isBeforeFourAM
      ? now.toLocaleDateString('en-CA', { timeZone: tz })
      : new Date(now.getTime() + 86400000).toLocaleDateString('en-CA', { timeZone: tz })

    const startOfDay = `${dayStartDate}T04:00:00`
    const endOfDay = `${dayEndDate}T03:59:59`

    const q = query(
      collection(db, 'meals'),
      where('userId', '==', user.userId),
      where('createdAt', '>=', startOfDay),
      where('createdAt', '<=', endOfDay),
    )
    const snapshot = await getDocs(q)

    const totals: DayTotals = {
      calories: 0,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      mealCount: snapshot.size,
    }

    snapshot.forEach((doc) => {
      const data = doc.data()
      totals.calories += data.calories ?? 0
      totals.proteinG += data.proteinG ?? 0
      totals.carbsG += data.carbsG ?? 0
      totals.fatG += data.fatG ?? 0
    })

    return totals
  },
)
