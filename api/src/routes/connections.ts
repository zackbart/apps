import { Hono } from 'hono'
import { getDb } from '../lib/db'
import type { AuthEnv, Connection } from '../types'

export const connections = new Hono<AuthEnv>()

// GET /connections
connections.get('/', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  try {
    const snapshot = await db
      .collection('connections')
      .where('userId', '==', userId)
      .get()

    const data = snapshot.docs.map((doc) => {
      const d = doc.data() as Connection
      return {
        id: doc.id,
        provider: d.provider,
        athleteId: d.athleteId,
        lastSyncedAt: d.lastSyncedAt,
      }
    })

    return c.json(data)
  } catch (err) {
    console.error('getConnections error:', err)
    return c.json([])
  }
})

// POST /connections/:provider/disconnect
connections.post('/:provider/disconnect', async (c) => {
  const userId = c.get('userId')
  const provider = c.req.param('provider')
  const db = getDb()

  // Delete connections
  const connSnapshot = await db
    .collection('connections')
    .where('userId', '==', userId)
    .where('provider', '==', provider)
    .get()

  for (const doc of connSnapshot.docs) {
    await doc.ref.delete()
  }

  // Delete associated burns
  const burnsSnapshot = await db
    .collection('burns')
    .where('userId', '==', userId)
    .where('source', '==', provider)
    .get()

  for (const doc of burnsSnapshot.docs) {
    await doc.ref.delete()
  }

  return c.json({ ok: true })
})
