import { Router, type Request, type Response } from 'express'
import cors from 'cors'
import { log } from 'evlog'
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js'
import { getAuth } from 'firebase-admin/auth'
import { getDb } from '../lib/db.js'
import { eaterOAuthProvider, SUPPORTED_SCOPES } from './provider.js'
import { deleteAuthRequest, getAuthRequest, getClient, issueAuthCode } from './store.js'
import { firebaseWebConfigFromEnv, renderConsentPage } from './consent-page.js'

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
  const firebaseWebConfig = firebaseWebConfigFromEnv()
  // Fail loud at startup: without these the consent page's Firebase sign-in
  // throws in the browser and users just see a broken screen.
  if (!firebaseWebConfig.apiKey || !firebaseWebConfig.appId) {
    log.warn(
      'oauth',
      'FIREBASE_WEB_API_KEY / FIREBASE_WEB_APP_ID are not set — the consent page ' +
        'Google sign-in will fail. Set the public Firebase web config.',
    )
  }
  // The consent page is static per-deploy (config injected from env), so render
  // the HTML once rather than on every request.
  const consentHtml = renderConsentPage(firebaseWebConfig)
  const router: Router = Router()

  // Fail-closed CORS for the consent-page endpoints. The consent page is now
  // served same-origin (GET /oauth/consent below), so no external origin is
  // allowed — only no-origin callers (same-origin fetch / curl / iOS).
  router.use(
    '/oauth',
    cors({
      origin: (origin, cb) => cb(null, !origin),
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  )

  // The OAuth consent page. The provider's authorize() redirects the browser
  // here (relative URL, same-origin with the endpoints below). Allow popups so
  // Firebase signInWithPopup can reach back to its opener after Google sign-in.
  // frame-ancestors/X-Frame-Options block clickjacking of the consent screen;
  // we don't restrict script/connect-src so Firebase's own popup/iframe flow
  // keeps working.
  router.get('/oauth/consent', (_req: Request, res: Response) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.send(consentHtml)
  })

  router.get('/oauth/auth-request/:id', async (req: Request, res: Response) => {
    // Express 5 types route params as string | string[]; this route has a single :id.
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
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
