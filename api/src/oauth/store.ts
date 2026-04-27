import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { getDb, safeDocGet, safeTxGet } from '../lib/db'
import type {
  OAuthClientInformationFull,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'

export const ACCESS_TOKEN_TTL_S = 60 * 60 // 1 hour
export const REFRESH_TOKEN_TTL_S = 60 * 60 * 24 * 30 // 30 days
export const AUTH_REQUEST_TTL_S = 10 * 60 // 10 minutes
export const AUTH_CODE_TTL_S = 5 * 60 // 5 minutes

export function hashOpaque(plaintext: string): string {
  return createHash('sha256').update(plaintext).digest('hex')
}

function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url')
}

export type AuthRequestRecord = {
  id: string
  clientId: string
  redirectUri: string
  codeChallenge: string
  state: string | null
  scopes: string[]
  resource: string | null
  expiresAt: string
  createdAt: string
}

export type AuthCodeRecord = {
  codeHash: string
  clientId: string
  userId: string
  redirectUri: string
  codeChallenge: string
  scopes: string[]
  resource: string | null
  expiresAt: string
}

export type TokenRecord = {
  tokenHash: string
  type: 'access' | 'refresh'
  clientId: string
  userId: string
  scopes: string[]
  createdAt: string
  expiresAt: string
  revokedAt: string | null
}

// ---------- OAuth clients (Dynamic Client Registration) ----------

export async function getClient(clientId: string): Promise<OAuthClientInformationFull | undefined> {
  const snap = await safeDocGet(getDb().collection('oauthClients').doc(clientId))
  console.log('[oauth] getClient', clientId, '-> exists:', snap.exists)
  if (!snap.exists) return undefined
  return snap.data() as OAuthClientInformationFull
}

export async function registerClient(
  client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'>,
): Promise<OAuthClientInformationFull> {
  const client_id = randomUUID()
  const client_id_issued_at = Math.floor(Date.now() / 1000)
  const stored: OAuthClientInformationFull = {
    ...client,
    client_id,
    client_id_issued_at,
  }
  try {
    await getDb().collection('oauthClients').doc(client_id).set(stored)
    console.log('[oauth] registerClient wrote', client_id, 'project:', getDb().projectId)
  } catch (err) {
    console.error('[oauth] registerClient write failed:', err)
    throw err
  }
  // Read it back immediately to verify the write actually persisted.
  const verify = await safeDocGet(getDb().collection('oauthClients').doc(client_id))
  console.log('[oauth] registerClient verify', client_id, '-> exists:', verify.exists)
  // Sanity test 1: list all oauthClients to see what's actually stored.
  const all = await getDb().collection('oauthClients').limit(5).get()
  console.log('[oauth] oauthClients count:', all.size, 'ids:', all.docs.map((d) => d.id))
  // Sanity test 2: write a minimal doc with no undefined fields, then read it.
  const testId = 'sanity-' + client_id
  await getDb().collection('oauthClients').doc(testId).set({ test: true, id: testId })
  const testRead = await safeDocGet(getDb().collection('oauthClients').doc(testId))
  console.log('[oauth] sanity write+read', testId, '-> exists:', testRead.exists, 'data:', testRead.data())
  return stored
}

// ---------- Background sweep of expired docs ----------

// Opportunistic cleanup of expired docs in a collection. Called fire-and-forget
// from createAuthRequest / issueAuthCode so storage stays bounded without
// requiring a Blaze plan to enable native Firestore TTL. The query uses the
// auto-created single-field index on `expiresAt` and is capped at SWEEP_LIMIT
// docs per call so a backlog drains gradually rather than in one large batch.
const SWEEP_LIMIT = 50

async function sweepExpired(collection: string): Promise<void> {
  const db = getDb()
  const now = new Date().toISOString()
  const snapshot = await db
    .collection(collection)
    .where('expiresAt', '<', now)
    .limit(SWEEP_LIMIT)
    .get()
  if (snapshot.empty) return
  const batch = db.batch()
  snapshot.forEach((doc) => batch.delete(doc.ref))
  await batch.commit()
}

function backgroundSweep(collection: string): void {
  sweepExpired(collection).catch((err) =>
    console.error(`sweepExpired(${collection}) failed:`, err),
  )
}

// ---------- Authorization requests ----------

export async function createAuthRequest(input: {
  clientId: string
  redirectUri: string
  codeChallenge: string
  state: string | null
  scopes: string[]
  resource: string | null
}): Promise<AuthRequestRecord> {
  const id = randomUUID()
  const now = Date.now()
  const record: AuthRequestRecord = {
    id,
    ...input,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + AUTH_REQUEST_TTL_S * 1000).toISOString(),
  }
  await getDb().collection('oauthAuthRequests').doc(id).set(record)
  backgroundSweep('oauthAuthRequests')
  return record
}

export async function getAuthRequest(id: string): Promise<AuthRequestRecord | null> {
  const snap = await safeDocGet(getDb().collection('oauthAuthRequests').doc(id))
  if (!snap.exists) return null
  const data = snap.data() as AuthRequestRecord
  if (Date.now() > new Date(data.expiresAt).getTime()) return null
  return data
}

export async function deleteAuthRequest(id: string): Promise<void> {
  await getDb().collection('oauthAuthRequests').doc(id).delete()
}

// ---------- Authorization codes (one-shot) ----------

export async function issueAuthCode(input: {
  clientId: string
  userId: string
  redirectUri: string
  codeChallenge: string
  scopes: string[]
  resource: string | null
}): Promise<string> {
  const code = newOpaqueToken()
  const codeHash = hashOpaque(code)
  const record: AuthCodeRecord = {
    codeHash,
    ...input,
    expiresAt: new Date(Date.now() + AUTH_CODE_TTL_S * 1000).toISOString(),
  }
  await getDb().collection('oauthCodes').doc(codeHash).set(record)
  backgroundSweep('oauthCodes')
  return code
}

export async function consumeAuthCode(code: string): Promise<AuthCodeRecord | null> {
  const codeHash = hashOpaque(code)
  const db = getDb()
  const ref = db.collection('oauthCodes').doc(codeHash)

  return db.runTransaction(async (tx) => {
    const snap = await safeTxGet(tx, ref)
    if (!snap.exists) return null

    const data = snap.data() as AuthCodeRecord
    tx.delete(ref)

    if (Date.now() > new Date(data.expiresAt).getTime()) return null
    return data
  })
}

export async function peekAuthCode(code: string): Promise<AuthCodeRecord | null> {
  const codeHash = hashOpaque(code)
  const snap = await safeDocGet(getDb().collection('oauthCodes').doc(codeHash))
  if (!snap.exists) return null
  const data = snap.data() as AuthCodeRecord
  if (Date.now() > new Date(data.expiresAt).getTime()) return null
  return data
}

// ---------- Access + refresh tokens ----------

export async function issueTokens(input: {
  clientId: string
  userId: string
  scopes: string[]
}): Promise<OAuthTokens> {
  const access = newOpaqueToken()
  const refresh = newOpaqueToken()
  const now = Date.now()
  const accessRecord: TokenRecord = {
    tokenHash: hashOpaque(access),
    type: 'access',
    clientId: input.clientId,
    userId: input.userId,
    scopes: input.scopes,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ACCESS_TOKEN_TTL_S * 1000).toISOString(),
    revokedAt: null,
  }
  const refreshRecord: TokenRecord = {
    tokenHash: hashOpaque(refresh),
    type: 'refresh',
    clientId: input.clientId,
    userId: input.userId,
    scopes: input.scopes,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + REFRESH_TOKEN_TTL_S * 1000).toISOString(),
    revokedAt: null,
  }
  const db = getDb()
  await Promise.all([
    db.collection('oauthTokens').doc(accessRecord.tokenHash).set(accessRecord),
    db.collection('oauthTokens').doc(refreshRecord.tokenHash).set(refreshRecord),
  ])
  const tokens: OAuthTokens = {
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refresh,
  }
  if (input.scopes.length > 0) tokens.scope = input.scopes.join(' ')
  return tokens
}

export async function getToken(plaintext: string): Promise<TokenRecord | null> {
  const snap = await safeDocGet(getDb().collection('oauthTokens').doc(hashOpaque(plaintext)))
  if (!snap.exists) return null
  return snap.data() as TokenRecord
}

export async function revokeToken(plaintext: string): Promise<void> {
  await markTokenRevoked(plaintext)
}

export async function markTokenRevoked(plaintext: string): Promise<TokenRecord | null> {
  const ref = getDb().collection('oauthTokens').doc(hashOpaque(plaintext))
  return getDb().runTransaction(async (tx) => {
    const snap = await safeTxGet(tx, ref)
    if (!snap.exists) return null

    const data = snap.data() as TokenRecord
    if (data.revokedAt !== null) return null

    tx.update(ref, { revokedAt: new Date().toISOString() })
    return data
  })
}

// RFC 6819 §5.2.2.3 family revocation: when a previously-revoked refresh token
// is replayed, revoke every live token for the same (clientId, userId) pair.
// We filter clientId in code (not in the query) because adding a (userId, clientId)
// composite index for a token table that holds tens of rows per user is wasteful;
// the existing (userId, createdAt DESC) index covers the read. Writes are bounded
// by remaining live tokens, so repeated replays do not amplify load.
export async function revokeAllForClientUser(clientId: string, userId: string): Promise<void> {
  const db = getDb()
  const snapshot = await db.collection('oauthTokens').where('userId', '==', userId).get()
  const now = new Date().toISOString()
  const batch = db.batch()
  let writes = 0
  snapshot.forEach((doc) => {
    const data = doc.data() as TokenRecord
    if (data.clientId === clientId && data.revokedAt === null) {
      batch.update(doc.ref, { revokedAt: now })
      writes++
    }
  })
  if (writes > 0) await batch.commit()
}
