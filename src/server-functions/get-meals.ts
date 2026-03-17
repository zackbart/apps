import { createServerFn } from '@tanstack/react-start'
import { db } from '../db'
import { collection, getDocs, orderBy, query, where } from 'firebase/firestore'
import type { Meal } from '../db/schema'
import { getSessionUser } from './auth'

export const getMeals = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await getSessionUser()
  if (!user) {
    throw new Error('Not authenticated')
  }

  const q = query(
    collection(db, 'meals'),
    where('userId', '==', user.userId),
    orderBy('createdAt', 'desc'),
  )
  const snapshot = await getDocs(q)
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  })) as Meal[]
})
