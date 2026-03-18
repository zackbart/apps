import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'

export const disconnectProvider = createServerFn({ method: 'POST' })
  .inputValidator((data: { provider: 'strava' }) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const db = getAdminDb()

    const connectionsSnapshot = await db
      .collection('connections')
      .where('userId', '==', user.userId)
      .where('provider', '==', data.provider)
      .get()

    for (const doc of connectionsSnapshot.docs) {
      await doc.ref.delete()
    }

    const burnsSnapshot = await db
      .collection('burns')
      .where('userId', '==', user.userId)
      .where('source', '==', data.provider)
      .get()

    for (const doc of burnsSnapshot.docs) {
      await doc.ref.delete()
    }

    return { ok: true }
  })
