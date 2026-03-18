import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import type { Connection } from '../db/schema'
import { getSessionUser } from './auth'

export const syncStrava = createServerFn({ method: 'POST' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const db = getAdminDb()

    const connSnapshot = await db
      .collection('connections')
      .where('userId', '==', user.userId)
      .where('provider', '==', 'strava')
      .get()

    if (connSnapshot.empty) {
      throw new Error('No Strava connection found')
    }

    const connDoc = connSnapshot.docs[0]
    const connection = { id: connDoc.id, ...connDoc.data() } as Connection

    let accessToken = connection.accessToken

    if (connection.expiresAt < Date.now() / 1000) {
      const clientId = process.env['STRAVA_CLIENT_ID']
      const clientSecret = process.env['STRAVA_CLIENT_SECRET']

      const tokenRes = await fetch('https://www.strava.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: connection.refreshToken,
        }),
      })

      if (!tokenRes.ok) {
        throw new Error(`Strava token refresh failed: ${await tokenRes.text()}`)
      }

      const tokenData = await tokenRes.json()

      accessToken = tokenData.access_token
      await db.collection('connections').doc(connDoc.id).update({
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresAt: tokenData.expires_at,
      })
    }

    const afterTimestamp = Math.floor((Date.now() - 7 * 86400000) / 1000)
    const activitiesRes = await fetch(
      `https://www.strava.com/api/v3/athlete/activities?per_page=30&after=${afterTimestamp}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    )

    if (!activitiesRes.ok) {
      throw new Error(`Strava API error: ${await activitiesRes.text()}`)
    }

    const activities = await activitiesRes.json()

    let synced = 0

    for (const activity of activities) {
      const externalId = activity.id.toString()

      const existingSnapshot = await db
        .collection('burns')
        .where('externalId', '==', externalId)
        .where('userId', '==', user.userId)
        .get()

      if (!existingSnapshot.empty) {
        continue
      }

      const detailRes = await fetch(
        `https://www.strava.com/api/v3/activities/${activity.id}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      )

      const detail = await detailRes.json()

      await db.collection('burns').add({
        userId: user.userId,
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
  },
)
