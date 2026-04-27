import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { bearerAuth, mcpAuthRouter } from '@hono/mcp/auth'
import { getAuth } from 'firebase-admin/auth'
import { getDb } from '../lib/db'
import { eaterOAuthProvider, getUserIdFromAuthInfo } from './provider'
import {
  consumeAuthCode,
  deleteAuthRequest,
  getAuthRequest,
  getClient,
  issueAuthCode,
} from './store'
import type { OAuthEnv } from '../types'

/**
 * OAuth 2.1 endpoints (Streamable HTTP MCP custom-connector flow).
 *
 * Mounted on the API root so the well-known metadata is at the canonical URL.
 *   GET  /.well-known/oauth-authorization-server
 *   GET  /.well-known/oauth-protected-resource
 *   GET/POST /authorize
 *   POST /token
 *   POST /register
 *   POST /revoke
 *   POST /oauth/approve  (custom — called by web consent page)
 *   GET  /oauth/auth-request/:id  (custom — read-only, for consent UI)
 *
 * Operational notes:
 * - Dynamic Client Registration is open by design. Claude.ai connectors must
 *   self-register; the per-user authorization boundary is the consent page
 *   (Firebase Google sign-in + redirect-uri display so users can spot a
 *   spoofed client_name). If user count grows enough that DCR abuse becomes
 *   a real signal, gate /register behind an admin-issued initial access
 *   token (RFC 7591 §3).
 * - The DCR/token/revoke rate limiters from @hono/mcp use a single global
 *   bucket (50 req / 15 min). One abusive client can DoS legitimate flows.
 *   Front this with Cloudflare/Railway IP-based limits if it becomes a problem.
 * - Expired oauthAuthRequests and oauthCodes are cleaned up opportunistically
 *   inside store.ts (`backgroundSweep` fired from createAuthRequest /
 *   issueAuthCode). Native Firestore TTL would be cleaner but requires the
 *   Blaze plan; the app-level sweep keeps storage bounded on the Spark plan.
 */
export function buildOAuthRouter() {
  const issuerUrl = process.env['API_BASE_URL'] ?? 'http://localhost:3001'
  const webBaseUrl = process.env['WEB_BASE_URL']
  const router = new Hono()

  router.route(
    '/',
    mcpAuthRouter({
      provider: eaterOAuthProvider,
      issuerUrl,
      scopesSupported: ['read'],
      resourceName: 'Eater',
    }),
  )

  // Custom endpoints used by the web consent page. Restrict CORS to WEB_BASE_URL
  // when set; otherwise return null so no Access-Control-Allow-Origin header is
  // emitted (browsers reject the cross-origin call). Fail-closed when unconfigured.
  router.use(
    '/oauth/*',
    cors({
      origin: (origin) => (webBaseUrl && origin === webBaseUrl ? origin : null),
    }),
  )

  router.get('/oauth/auth-request/:id', async (c) => {
    const id = c.req.param('id')
    const req = await getAuthRequest(id)
    if (!req) return c.json({ error: 'invalid_or_expired_request' }, 404)
    const client = await getClient(req.clientId)
    return c.json({
      id: req.id,
      clientId: req.clientId,
      clientName: client?.client_name ?? req.clientId,
      scopes: req.scopes,
      // Surfaced so the consent page can display the redirect host to the user
      // — phishing mitigation against attacker-registered DCR clients with a
      // misleading client_name. The consent UI extracts host via new URL().
      redirectUri: req.redirectUri,
    })
  })

  router.post('/oauth/approve', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      req?: unknown
      idToken?: unknown
    }
    const reqId = typeof body.req === 'string' ? body.req : null
    const idToken = typeof body.idToken === 'string' ? body.idToken : null
    if (!reqId || !idToken) {
      return c.json({ error: 'invalid_request', error_description: 'req and idToken required' }, 400)
    }

    let userId: string
    try {
      getDb()
      const decoded = await getAuth().verifyIdToken(idToken)
      userId = decoded.uid
    } catch {
      return c.json({ error: 'invalid_token', error_description: 'Firebase token invalid' }, 401)
    }

    const authReq = await getAuthRequest(reqId)
    if (!authReq) {
      return c.json({ error: 'invalid_or_expired_request' }, 404)
    }

    const code = await issueAuthCode({
      clientId: authReq.clientId,
      userId,
      redirectUri: authReq.redirectUri,
      codeChallenge: authReq.codeChallenge,
      scopes: authReq.scopes,
      resource: authReq.resource,
    })
    await deleteAuthRequest(reqId)

    const redirectUrl = new URL(authReq.redirectUri)
    redirectUrl.searchParams.set('code', code)
    if (authReq.state) redirectUrl.searchParams.set('state', authReq.state)

    return c.json({ redirectUrl: redirectUrl.toString() })
  })

  router.post('/oauth/deny', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { req?: unknown }
    const reqId = typeof body.req === 'string' ? body.req : null
    if (!reqId) return c.json({ error: 'invalid_request' }, 400)
    const authReq = await getAuthRequest(reqId)
    if (!authReq) return c.json({ error: 'invalid_or_expired_request' }, 404)
    await deleteAuthRequest(reqId)
    const redirectUrl = new URL(authReq.redirectUri)
    redirectUrl.searchParams.set('error', 'access_denied')
    if (authReq.state) redirectUrl.searchParams.set('state', authReq.state)
    return c.json({ redirectUrl: redirectUrl.toString() })
  })

  return router
}

/**
 * Hono bearer-auth middleware that verifies an OAuth access token via the
 * provider and stores `userId`, `clientId`, `scopes` on the context.
 */
export const oauthBearerMiddleware = bearerAuth({
  verifyToken: async (token, c) => {
    try {
      const info = await eaterOAuthProvider.verifyAccessToken(token)
      const userId = getUserIdFromAuthInfo(info)
      if (!userId) return false
      const ctx = c as unknown as { set: (k: string, v: unknown) => void }
      ctx.set('userId', userId)
      ctx.set('clientId', info.clientId)
      ctx.set('scopes', info.scopes)
      return true
    } catch {
      return false
    }
  },
}) as unknown as import('hono').MiddlewareHandler<OAuthEnv>

// Re-export OAuthEnv type for convenience
export type { OAuthEnv } from '../types'

// Used inline in tests to seed an OAuth code without going through the SDK
export const __testHelpers = {
  consumeAuthCode,
}
