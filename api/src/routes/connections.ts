import { Hono } from 'hono'
import { getDb } from '../lib/db.js'
import type { AuthEnv, Connection } from '../types.js'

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

  // Delete connections and associated burns in batches
  const [connSnapshot, burnsSnapshot] = await Promise.all([
    db.collection('connections')
      .where('userId', '==', userId)
      .where('provider', '==', provider)
      .get(),
    db.collection('burns')
      .where('userId', '==', userId)
      .where('source', '==', provider)
      .get(),
  ])

  const batch = db.batch()
  for (const doc of connSnapshot.docs) {
    batch.delete(doc.ref)
  }
  for (const doc of burnsSnapshot.docs) {
    batch.delete(doc.ref)
  }
  await batch.commit()

  return c.json({ ok: true })
})
