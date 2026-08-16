import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js'
import type { RequestHandler } from 'express'
import { eaterOAuthProvider, getUserIdFromAuthInfo } from '../oauth/provider.js'

/**
 * Express middleware enforcing OAuth bearer auth on /mcp. On success the
 * SDK attaches `req.auth: AuthInfo`; downstream handlers read userId via
 * `getUserIdFromAuthInfo(req.auth)`.
 */
export const oauthBearerMiddleware: RequestHandler = requireBearerAuth({
  verifier: { verifyAccessToken: eaterOAuthProvider.verifyAccessToken.bind(eaterOAuthProvider) },
  requiredScopes: ['read'],
})

export { getUserIdFromAuthInfo }
