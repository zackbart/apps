import { createServerFn } from '@tanstack/react-start'
import {
  getSession,
  updateSession,
  clearSession,
} from '@tanstack/start-server-core'

type SessionData = {
  userId: string
  displayName: string
  photoURL: string | null
}

const sessionConfig = {
  password:
    process.env['SESSION_SECRET'] ??
    'default-dev-secret-change-in-production!!',
  cookieOptions: {
    maxAge: 60 * 60 * 24 * 7, // 1 week
  },
}

export const createSession = createServerFn({ method: 'POST' })
  .inputValidator(
    (data: { userId: string; displayName: string; photoURL: string | null }) =>
      data,
  )
  .handler(async ({ data }) => {
    await updateSession<SessionData>(sessionConfig, {
      userId: data.userId,
      displayName: data.displayName,
      photoURL: data.photoURL,
    })
    return { ok: true }
  })

export const getSessionUser = createServerFn({ method: 'GET' }).handler(
  async () => {
    const session = await getSession<SessionData>(sessionConfig)
    if (!session.data?.userId) {
      return null
    }
    return {
      userId: session.data.userId,
      displayName: session.data.displayName ?? 'User',
      photoURL: session.data.photoURL ?? null,
    }
  },
)

export const destroySession = createServerFn({ method: 'POST' }).handler(
  async () => {
    await clearSession(sessionConfig)
    return { ok: true }
  },
)
