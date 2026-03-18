import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import type { Connection } from '../db/schema'
import { getSessionUser } from './auth'

export const getConnections = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    try {
      const db = getAdminDb()
      const snapshot = await db
        .collection('connections')
        .where('userId', '==', user.userId)
        .get()

      return snapshot.docs.map((doc) => {
        const data = doc.data() as Connection
        return {
          id: doc.id,
          provider: data.provider,
          athleteId: data.athleteId,
          lastSyncedAt: data.lastSyncedAt,
        }
      })
    } catch (err) {
      console.error('getConnections error:', err)
      return []
    }
  },
)
