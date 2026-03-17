import { createServerFn } from '@tanstack/react-start'
import { sql } from 'drizzle-orm'
import { db } from '../db'
import { meals } from '../db/schema'

export type DayTotals = {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  mealCount: number
}

export const getTodayTotals = createServerFn({ method: 'GET' }).handler(
  async () => {
    const tz = process.env['TIMEZONE'] ?? 'UTC'
    const now = new Date()
    const today = now
      .toLocaleDateString('en-CA', { timeZone: tz })

    const rows = await db
      .select({
        calories: sql<number>`coalesce(sum(${meals.calories}), 0)`,
        proteinG: sql<number>`coalesce(sum(${meals.proteinG}), 0)`,
        carbsG: sql<number>`coalesce(sum(${meals.carbsG}), 0)`,
        fatG: sql<number>`coalesce(sum(${meals.fatG}), 0)`,
        mealCount: sql<number>`count(*)`,
      })
      .from(meals)
      .where(sql`date(${meals.createdAt}) = ${today}`)

    return rows[0] as DayTotals
  },
)
