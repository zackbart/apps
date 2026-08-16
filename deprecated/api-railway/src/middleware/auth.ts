import { createMiddleware } from 'hono/factory'
import { getAuth } from 'firebase-admin/auth'
import { getDb } from '../lib/db.js'
import type { AuthEnv } from '../types.js'

export const authMiddleware = createMiddleware<AuthEnv>(async (c, next) => {
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    // Note the failure reason on the wide event — never the token itself.
    c.get('log')?.set({ auth: { ok: false, reason: 'missing_bearer' } })
    return c.json({ error: 'Missing or invalid Authorization header' }, 401)
  }

  const token = authHeader.slice(7)
  try {
    // Ensure Firebase app is initialized (getDb initializes the app as a side effect)
    getDb()
    const decoded = await getAuth().verifyIdToken(token)
    c.set('userId', decoded.uid)
    // Attach the authenticated user id (only the id — no email/PII) so every
    // authed request event is filterable by user in Railway.
    c.get('log')?.set({ user: { id: decoded.uid } })
    await next()
  } catch (err) {
    c.get('log')?.set({
      auth: { ok: false, reason: err instanceof Error ? err.message : 'verify_failed' },
    })
    return c.json({ error: 'Invalid or expired token' }, 401)
  }
})
