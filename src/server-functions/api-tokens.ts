import { createServerFn } from '@tanstack/react-start'
import { getAdminDb } from '../db/admin'
import { getSessionUser } from './auth'

async function hashToken(token: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(token)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function generateRandomHex(bytes: number): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export const generateApiToken = createServerFn({ method: 'POST' })
  .inputValidator((data: { label: string }) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const token = generateRandomHex(32)
    const tokenHash = await hashToken(token)

    const db = getAdminDb()
    await db.collection('api_tokens').add({
      userId: user.userId,
      tokenHash,
      label: data.label || 'API Token',
      createdAt: new Date().toISOString(),
    })

    // Return the raw token ONCE — it cannot be retrieved again
    return { token }
  })

export const getApiTokens = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    try {
      const db = getAdminDb()
      const snapshot = await db
        .collection('api_tokens')
        .where('userId', '==', user.userId)
        .get()

      return snapshot.docs.map((d) => ({
        id: d.id,
        label: d.data().label as string,
        createdAt: d.data().createdAt as string,
      }))
    } catch (err) {
      console.error('getApiTokens error:', err)
      return []
    }
  },
)

export const revokeApiToken = createServerFn({ method: 'POST' })
  .inputValidator((data: { tokenId: string }) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const db = getAdminDb()

    // Verify the token belongs to this user
    const snapshot = await db
      .collection('api_tokens')
      .where('userId', '==', user.userId)
      .get()

    const tokenDoc = snapshot.docs.find((d) => d.id === data.tokenId)
    if (!tokenDoc) {
      throw new Error('Token not found')
    }

    await db.collection('api_tokens').doc(data.tokenId).delete()
    return { ok: true }
  })

// Exported for use in server.mjs webhook handler
export { hashToken }
