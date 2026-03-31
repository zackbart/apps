import { Hono } from 'hono'
import { getDb } from '../lib/db'
import type { AuthEnv, Connection } from '../types'

export const strava = new Hono<AuthEnv>()

const STRAVA_CLIENT_ID = () => process.env['STRAVA_CLIENT_ID'] ?? ''
const STRAVA_CLIENT_SECRET = () => process.env['STRAVA_CLIENT_SECRET'] ?? ''
const STATE_SECRET = () => {
  const secret = process.env['SESSION_SECRET']
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must be set and at least 32 characters')
  }
  return secret
}
const ONE_HOUR_MS = 60 * 60 * 1000

// Simple signed state: userId:timestamp:signature
function createState(userId: string): string {
  const timestamp = Date.now().toString()
  const payload = `${userId}:${timestamp}`
  const hmac = new Bun.CryptoHasher('sha256')
  hmac.update(payload + STATE_SECRET())
  const signature = hmac.digest('hex')
  return Buffer.from(`${payload}:${signature}`).toString('base64url')
}

function verifyState(state: string, userId: string): boolean {
  try {
    const decoded = Buffer.from(state, 'base64url').toString()
    const [stateUserId, timestamp, signature] = decoded.split(':')
    if (stateUserId !== userId) return false

    // Check 10-minute expiry
    const age = Date.now() - parseInt(timestamp!)
    if (age > 10 * 60 * 1000) return false

    // Verify signature
    const payload = `${stateUserId}:${timestamp}`
    const hmac = new Bun.CryptoHasher('sha256')
    hmac.update(payload + STATE_SECRET())
    const expected = hmac.digest('hex')
    return signature === expected
  } catch {
    return false
  }
}

// Shared sync logic used by both /sync and /auto-sync
async function performSync(userId: string): Promise<{ synced: number }> {
  const db = getDb()

  const connSnapshot = await db
    .collection('connections')
    .where('userId', '==', userId)
    .where('provider', '==', 'strava')
    .get()

  if (connSnapshot.empty) {
    throw new Error('No Strava connection found')
  }

  const connDoc = connSnapshot.docs[0]!
  const connection = { id: connDoc.id, ...connDoc.data() } as Connection

  let accessToken = connection.accessToken

  // Refresh token if expired
  if (connection.expiresAt < Date.now() / 1000) {
    const tokenRes = await fetch('https://www.strava.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: STRAVA_CLIENT_ID(),
        client_secret: STRAVA_CLIENT_SECRET(),
        grant_type: 'refresh_token',
        refresh_token: connection.refreshToken,
      }),
    })

    if (!tokenRes.ok) {
      throw new Error('Strava token refresh failed')
    }

    const tokenData = (await tokenRes.json()) as Record<string, any>
    accessToken = tokenData.access_token

    await db.collection('connections').doc(connDoc.id).update({
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: tokenData.expires_at,
    })
  }

  // Fetch last 7 days of activities
  const afterTimestamp = Math.floor((Date.now() - 7 * 86400000) / 1000)
  const activitiesRes = await fetch(
    `https://www.strava.com/api/v3/athlete/activities?per_page=30&after=${afterTimestamp}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )

  if (!activitiesRes.ok) {
    console.error('Strava API error:', activitiesRes.status, await activitiesRes.text())
    throw new Error('Failed to fetch activities from Strava')
  }

  const activities = (await activitiesRes.json()) as Record<string, any>[]

  // Pre-fetch existing burns for this user to avoid N+1 queries
  const existingBurnsSnapshot = await db
    .collection('burns')
    .where('userId', '==', userId)
    .where('source', '==', 'strava')
    .select('externalId')
    .get()

  const existingExternalIds = new Set(
    existingBurnsSnapshot.docs.map((doc) => doc.data().externalId as string),
  )

  let synced = 0
  for (const activity of activities) {
    const externalId = String(activity.id)

    if (existingExternalIds.has(externalId)) continue

    const detailRes = await fetch(
      `https://www.strava.com/api/v3/activities/${activity.id}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    )
    const detail = (await detailRes.json()) as Record<string, any>

    await db.collection('burns').add({
      userId,
      source: 'strava',
      activityName: activity.name,
      calories: detail.calories,
      durationMinutes: Math.round(activity.moving_time / 60),
      createdAt: new Date(activity.start_date).toISOString(),
      externalId,
    })

    synced++
  }

  await db.collection('connections').doc(connDoc.id).update({
    lastSyncedAt: new Date().toISOString(),
  })

  return { synced }
}

// POST /strava/auth-url — Generate OAuth URL with signed state
strava.post('/auth-url', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { redirectUri } = body as { redirectUri: string }

  // Validate redirect URI against allowed origins
  const allowedOrigins = (process.env['ALLOWED_ORIGINS'] ?? 'http://localhost:3000,http://localhost:5173')
    .split(',')
    .map((o) => o.trim())

  let redirectAllowed = false
  try {
    const redirectUrl = new URL(redirectUri)
    redirectAllowed = allowedOrigins.some((origin) => {
      const allowed = new URL(origin)
      return redirectUrl.origin === allowed.origin
    })
  } catch {
    return c.json({ error: 'Invalid redirect URI' }, 400)
  }

  if (!redirectAllowed) {
    return c.json({ error: 'Redirect URI not allowed' }, 400)
  }

  const state = createState(userId)

  const params = new URLSearchParams({
    client_id: STRAVA_CLIENT_ID(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'activity:read_all',
    state,
  })

  return c.json({ url: `https://www.strava.com/oauth/authorize?${params.toString()}` })
})

// POST /strava/callback — Exchange code for tokens
strava.post('/callback', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { code, state } = body as { code: string; state: string }

  if (!verifyState(state, userId)) {
    return c.json({ error: 'Invalid OAuth state' }, 400)
  }

  const tokenRes = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: STRAVA_CLIENT_ID(),
      client_secret: STRAVA_CLIENT_SECRET(),
      code,
      grant_type: 'authorization_code',
    }),
  })

  if (!tokenRes.ok) {
    console.error('Strava token exchange failed:', tokenRes.status, await tokenRes.text())
    return c.json({ error: 'Failed to connect Strava' }, 502)
  }

  const tokenData = (await tokenRes.json()) as Record<string, any>
  const db = getDb()

  const existing = await db
    .collection('connections')
    .where('userId', '==', userId)
    .where('provider', '==', 'strava')
    .get()

  if (existing.empty) {
    await db.collection('connections').add({
      userId,
      provider: 'strava',
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: tokenData.expires_at,
      athleteId: String(tokenData.athlete.id),
      lastSyncedAt: null,
    })
  } else {
    await db
      .collection('connections')
      .doc(existing.docs[0]!.id)
      .update({
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresAt: tokenData.expires_at,
        athleteId: String(tokenData.athlete.id),
      })
  }

  return c.json({ ok: true })
})

// POST /strava/sync — Sync activities from Strava
strava.post('/sync', async (c) => {
  const userId = c.get('userId')

  try {
    const result = await performSync(userId)
    return c.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed'
    const status = message.includes('No Strava connection') ? 404 : 502
    return c.json({ error: message }, status)
  }
})

// POST /strava/auto-sync — Auto-sync if stale (>1 hour)
strava.post('/auto-sync', async (c) => {
  const userId = c.get('userId')
  const db = getDb()

  try {
    const connSnapshot = await db
      .collection('connections')
      .where('userId', '==', userId)
      .where('provider', '==', 'strava')
      .get()

    if (connSnapshot.empty) return c.json({ synced: false })

    const lastSyncedAt = connSnapshot.docs[0]!.data().lastSyncedAt as string | null
    if (lastSyncedAt) {
      const lastSync = new Date(lastSyncedAt).getTime()
      if (Date.now() - lastSync < ONE_HOUR_MS) {
        return c.json({ synced: false })
      }
    }

    await performSync(userId)
    return c.json({ synced: true })
  } catch (err) {
    console.error('autoSyncStrava error:', err)
    return c.json({ synced: false })
  }
})
