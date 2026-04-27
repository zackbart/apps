import { createMiddleware } from 'hono/factory'
import { getAuth } from 'firebase-admin/auth'
import { getDb } from '../lib/db'
import type { AuthEnv } from '../types'

/**
 * Verifies a Firebase ID token from the Authorization: Bearer header
 * and sets `userId` on the context. Used by web/iOS clients.
 */
export const authMiddleware = createMiddleware<AuthEnv>(async (c, next) => {
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ error: 'Missing or invalid Authorization header' }, 401)
  }

  const token = authHeader.slice(7)
  try {
    // Ensure Firebase app is initialized (getDb initializes the app as a side effect)
    getDb()
    const decoded = await getAuth().verifyIdToken(token)
    c.set('userId', decoded.uid)
    await next()
  } catch (err) {
    return c.json({ error: 'Invalid or expired token' }, 401)
  }
})
