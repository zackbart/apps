import { createServerFn } from '@tanstack/react-start'
import { getSession, updateSession } from '@tanstack/start-server-core'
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

export const getStravaAuthUrl = createServerFn({ method: 'POST' })
  .inputValidator((data: { redirectUri: string }) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const clientId = process.env['STRAVA_CLIENT_ID']
    if (!clientId) {
      throw new Error('STRAVA_CLIENT_ID is not configured')
    }

    const state = crypto.randomUUID()

    const session = await getSession<SessionData>(sessionConfig)
    await updateSession<SessionData>(sessionConfig, {
      ...session.data,
      stravaOAuthState: state,
    })

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: data.redirectUri,
      response_type: 'code',
      scope: 'activity:read_all',
      state,
    })

    return `https://www.strava.com/oauth/authorize?${params.toString()}`
  })
