import { Router, type Request, type Response } from 'express'
import cors from 'cors'
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js'
import { getAuth } from 'firebase-admin/auth'
import { getDb } from '../lib/db.js'
import { eaterOAuthProvider, SUPPORTED_SCOPES } from './provider.js'
import { deleteAuthRequest, getAuthRequest, getClient, issueAuthCode } from './store.js'

/**
 * OAuth 2.1 endpoints for the Streamable HTTP MCP custom-connector flow.
 *
 *   GET  /.well-known/oauth-authorization-server
 *   GET  /.well-known/oauth-protected-resource
 *   GET/POST /authorize
 *   POST /token
 *   POST /register
 *   POST /revoke
 *   GET  /oauth/auth-request/:id  (custom — consent UI metadata)
 *   POST /oauth/approve            (custom — consent UI submits Firebase ID token)
 *   POST /oauth/deny               (custom)
 *
 * DCR is open by design (Claude.ai connectors must self-register). The
 * per-user authorisation boundary is the consent page (Firebase Google
 * sign-in + redirect-uri host display so users can spot a spoofed
 * client_name). Expired oauthAuthRequests / oauthCodes are swept
 * opportunistically inside store.ts (Spark plan has no native Firestore TTL).
 */
export function buildOAuthRouter(): Router {
  const issuerUrl = new URL(process.env['MCP_BASE_URL'] ?? 'http://localhost:3002')
  const webBaseUrl = process.env['WEB_BASE_URL']
  const router: Router = Router()

  // Fail-closed CORS for the consent-page endpoints: only allow the configured
  // web origin. Mounted before the routes themselves so preflights are handled.
  router.use(
    '/oauth',
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true) // same-origin / curl / iOS
        if (webBaseUrl && origin === webBaseUrl) return cb(null, true)
        cb(null, false)
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  )

  router.get('/oauth/auth-request/:id', async (req: Request, res: Response) => {
    const id = req.params.id
    if (!id) {
      res.status(400).json({ error: 'invalid_request' })
      return
    }
    const authReq = await getAuthRequest(id)
    if (!authReq) {
      res.status(404).json({ error: 'invalid_or_expired_request' })
      return
    }
    const client = await getClient(authReq.clientId)
    res.json({
      id: authReq.id,
      clientId: authReq.clientId,
      clientName: client?.client_name ?? authReq.clientId,
      scopes: authReq.scopes,
      // Surfaced so the consent page can show the redirect host —
      // phishing mitigation against attacker-registered DCR clients.
      redirectUri: authReq.redirectUri,
    })
  })

  router.post('/oauth/approve', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { req?: unknown; idToken?: unknown }
    const reqId = typeof body.req === 'string' ? body.req : null
    const idToken = typeof body.idToken === 'string' ? body.idToken : null
    if (!reqId || !idToken) {
      res
        .status(400)
        .json({ error: 'invalid_request', error_description: 'req and idToken required' })
      return
    }

    let userId: string
    try {
      getDb()
      const decoded = await getAuth().verifyIdToken(idToken)
      userId = decoded.uid
    } catch {
      res
        .status(401)
        .json({ error: 'invalid_token', error_description: 'Firebase token invalid' })
      return
    }

    const authReq = await getAuthRequest(reqId)
    if (!authReq) {
      res.status(404).json({ error: 'invalid_or_expired_request' })
      return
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

    res.json({ redirectUrl: redirectUrl.toString() })
  })

  router.post('/oauth/deny', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { req?: unknown }
    const reqId = typeof body.req === 'string' ? body.req : null
    if (!reqId) {
      res.status(400).json({ error: 'invalid_request' })
      return
    }
    const authReq = await getAuthRequest(reqId)
    if (!authReq) {
      res.status(404).json({ error: 'invalid_or_expired_request' })
      return
    }
    await deleteAuthRequest(reqId)
    const redirectUrl = new URL(authReq.redirectUri)
    redirectUrl.searchParams.set('error', 'access_denied')
    if (authReq.state) redirectUrl.searchParams.set('state', authReq.state)
    res.json({ redirectUrl: redirectUrl.toString() })
  })

  // SDK-provided routes: well-known discovery + /authorize + /token + /register + /revoke
  router.use(
    mcpAuthRouter({
      provider: eaterOAuthProvider,
      issuerUrl,
      scopesSupported: SUPPORTED_SCOPES,
      resourceName: 'Eater',
    }),
  )

  return router
}
