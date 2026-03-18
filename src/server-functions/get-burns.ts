import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import type { Burn } from '../db/schema'
import { getSessionUser } from './auth'

export const getBurns = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await getSessionUser()
  if (!user) {
    throw new Error('Not authenticated')
  }

  try {
    const db = getAdminDb()
    const snapshot = await db
      .collection('burns')
      .where('userId', '==', user.userId)
      .orderBy('createdAt', 'desc')
      .get()

    return snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    })) as Burn[]
  } catch {
    return [] as Burn[]
  }
})
