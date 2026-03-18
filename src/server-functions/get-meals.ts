import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import type { Meal } from '../db/schema'
import { getSessionUser } from './auth'

export const getMeals = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await getSessionUser()
  if (!user) {
    throw new Error('Not authenticated')
  }

  const db = getAdminDb()
  const snapshot = await db
    .collection('meals')
    .where('userId', '==', user.userId)
    .orderBy('createdAt', 'desc')
    .get()

  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  })) as Meal[]
})
