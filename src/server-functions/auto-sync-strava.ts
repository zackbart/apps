import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'

const ONE_HOUR_MS = 60 * 60 * 1000

export const autoSyncStrava = createServerFn({ method: 'POST' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) return { synced: false }

    try {
      const db = getAdminDb()
      const connSnapshot = await db
        .collection('connections')
        .where('userId', '==', user.userId)
        .where('provider', '==', 'strava')
        .get()

      if (connSnapshot.empty) return { synced: false }

      const connDoc = connSnapshot.docs[0]!
      const lastSyncedAt = connDoc.data().lastSyncedAt as string | null

      // Skip if synced within the last hour
      if (lastSyncedAt) {
        const lastSync = new Date(lastSyncedAt).getTime()
        if (Date.now() - lastSync < ONE_HOUR_MS) {
          return { synced: false }
        }
      }

      // Dynamically import syncStrava to avoid circular deps
      const { syncStrava } = await import('./sync-strava')
      await syncStrava()
      return { synced: true }
    } catch (err) {
      console.error('autoSyncStrava error:', err)
      return { synced: false }
    }
  },
)
