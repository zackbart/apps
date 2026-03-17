import { createServerFn } from '@tanstack/react-start'
import { desc } from 'drizzle-orm'
import { db } from '../db'
import { meals } from '../db/schema'

export const getMeals = createServerFn({ method: 'GET' }).handler(async () => {
  const rows = await db.select().from(meals).orderBy(desc(meals.createdAt))
  return rows
})
