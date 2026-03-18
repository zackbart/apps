import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'
import type { Burn } from '../db/schema'

export type AddBurnInput = {
  activityName: string
  calories: number
  durationMinutes?: number
}

export const addBurn = createServerFn({ method: 'POST' })
  .inputValidator((data: AddBurnInput) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const createdAt = new Date().toISOString()

    const db = getAdminDb()
    const docRef = await db.collection('burns').add({
      userId: user.userId,
      source: 'manual',
      activityName: data.activityName,
      calories: data.calories,
      durationMinutes: data.durationMinutes ?? null,
      createdAt,
      externalId: null,
    })

    return {
      id: docRef.id,
      userId: user.userId,
      source: 'manual',
      activityName: data.activityName,
      calories: data.calories,
      durationMinutes: data.durationMinutes ?? null,
      createdAt,
      externalId: null,
    } as Burn
  })
