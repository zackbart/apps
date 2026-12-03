import { decodeProtectedHeader, importX509, jwtVerify } from 'jose'
import type { Context, Next } from 'hono'
import type { AppBindings, FirebaseUser } from '../types'

const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
let cachedCerts: { expiresAt: number; values: Record<string, string> } | undefined
const importedKeys = new Map<string, CryptoKey>()

function bearerToken(header: string | undefined): string | null {
  if (!header?.startsWith('Bearer ')) return null
  const token = header.slice(7).trim()
  return token.length > 0 ? token : null
}

async function loadCertificates(): Promise<Record<string, string>> {
  if (cachedCerts && cachedCerts.expiresAt > Date.now()) return cachedCerts.values

  const response = await fetch(CERT_URL, { cf: { cacheTtl: 3600, cacheEverything: true } })
  if (!response.ok) throw new Error(`Firebase certificate fetch failed (${response.status})`)
  const values = (await response.json()) as Record<string, string>
  const maxAge = /max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')
  const ttlMs = Math.max(60, Number(maxAge?.[1] ?? 3600)) * 1000
  cachedCerts = { values, expiresAt: Date.now() + ttlMs }
  return values
}

export async function verifyFirebaseIdToken(token: string, projectId: string): Promise<FirebaseUser> {
  const { kid, alg } = decodeProtectedHeader(token)
  if (!kid || alg !== 'RS256') throw new Error('Invalid Firebase token header')

  const certificates = await loadCertificates()
  const certificate = certificates[kid]
  if (!certificate) {
    cachedCerts = undefined
    importedKeys.delete(kid)
    const refreshed = await loadCertificates()
    if (!refreshed[kid]) throw new Error('Unknown Firebase signing key')
  }

  let key = importedKeys.get(kid)
  if (!key) {
    key = await importX509((cachedCerts?.values[kid] ?? certificates[kid])!, 'RS256')
    importedKeys.set(kid, key)
  }

  const { payload } = await jwtVerify(token, key, {
    algorithms: ['RS256'],
    audience: projectId,
    issuer: `https://securetoken.google.com/${projectId}`,
  })
  const now = Math.floor(Date.now() / 1000)
  if (!payload.sub || payload.sub.length > 128) throw new Error('Invalid Firebase subject')
  if (typeof payload.auth_time !== 'number' || payload.auth_time > now) throw new Error('Invalid Firebase auth time')
  if (typeof payload.iat !== 'number' || payload.iat > now + 60) throw new Error('Invalid Firebase issued-at time')

  return {
    uid: payload.sub,
    ...(typeof payload.email === 'string' ? { email: payload.email } : {}),
    ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
    ...(typeof payload.picture === 'string' ? { picture: payload.picture } : {}),
  }
}

export async function authMiddleware(c: Context<AppBindings>, next: Next): Promise<Response | void> {
  const token = bearerToken(c.req.header('authorization'))
  if (!token) return c.json({ error: 'Authentication required' }, 401)

  try {
    const user =
      c.env.DEV_AUTH_USER_ID && c.env.DEV_AUTH_TOKEN && token === c.env.DEV_AUTH_TOKEN
        ? { uid: c.env.DEV_AUTH_USER_ID }
        : await verifyFirebaseIdToken(token, c.env.FIREBASE_PROJECT_ID)
    c.set('user', user)
    await ensureUser(c.env.DB, user)
    return await next()
  } catch (error) {
    console.warn(JSON.stringify({ event: 'auth_failed', reason: error instanceof Error ? error.message : 'unknown' }))
    return c.json({ error: 'Invalid or expired Firebase token' }, 401)
  }
}

async function ensureUser(db: D1Database, user: FirebaseUser): Promise<void> {
  const now = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO users (id, display_name, photo_url, email, created_at, updated_at, data_json)
       VALUES (?, ?, ?, ?, ?, ?, '{}')
       ON CONFLICT(id) DO UPDATE SET
         display_name = COALESCE(excluded.display_name, users.display_name),
         photo_url = COALESCE(excluded.photo_url, users.photo_url),
         email = COALESCE(excluded.email, users.email),
         updated_at = excluded.updated_at`,
    )
    .bind(user.uid, user.name ?? null, user.picture ?? null, user.email ?? null, now, now)
    .run()
}
