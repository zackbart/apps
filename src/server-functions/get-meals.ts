import { createServerFn } from '@tanstack/react-start'
import { db } from '../db'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import type { Meal } from '../db/schema'

export const getMeals = createServerFn({ method: 'GET' }).handler(async () => {
  const q = query(collection(db, 'meals'), orderBy('createdAt', 'desc'))
  const snapshot = await getDocs(q)
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  })) as Meal[]
})
