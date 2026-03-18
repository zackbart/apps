import { createServerFn } from '@tanstack/react-start'
import { getSession, updateSession } from '@tanstack/start-server-core'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'

type SessionData = {
  userId: string
  displayName: string
  photoURL: string | null
  stravaOAuthState?: string
}

const sessionConfig = {
  password:
    process.env['SESSION_SECRET'] ??
    'default-dev-secret-change-in-production!!',
}

export const handleStravaCallback = createServerFn({ method: 'POST' })
  .inputValidator((data: { code: string; state: string }) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const session = await getSession<SessionData>(sessionConfig)
    const expectedState = session.data?.stravaOAuthState
    if (!expectedState || data.state !== expectedState) {
      throw new Error('Invalid OAuth state — possible CSRF attack')
    }

    // Clear the state from the session
    await updateSession<SessionData>(sessionConfig, {
      ...session.data,
      stravaOAuthState: undefined,
    })

    const clientId = process.env['STRAVA_CLIENT_ID']
    const clientSecret = process.env['STRAVA_CLIENT_SECRET']
    if (!clientId || !clientSecret) {
      throw new Error('Strava credentials not configured')
    }

    const tokenRes = await fetch('https://www.strava.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code: data.code,
        grant_type: 'authorization_code',
      }),
    })

    if (!tokenRes.ok) {
      const errorText = await tokenRes.text()
      throw new Error(`Strava token exchange failed: ${errorText}`)
    }

    const tokenData = await tokenRes.json()

    const db = getAdminDb()

    // Check if connection already exists
    const existingSnapshot = await db
      .collection('connections')
      .where('userId', '==', user.userId)
      .where('provider', '==', 'strava')
      .get()

    if (existingSnapshot.empty) {
      await db.collection('connections').add({
        userId: user.userId,
        provider: 'strava',
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresAt: tokenData.expires_at,
        athleteId: tokenData.athlete.id.toString(),
        lastSyncedAt: null,
      })
    } else {
      await db.collection('connections').doc(existingSnapshot.docs[0]!.id).update({
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresAt: tokenData.expires_at,
        athleteId: tokenData.athlete.id.toString(),
      })
    }

    return { ok: true }
  })
