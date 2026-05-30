import {
  InvalidGrantError,
  InvalidScopeError,
  InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js'
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js'
import type { OAuthServerProvider, AuthorizationParams } from '@modelcontextprotocol/sdk/server/auth/provider.js'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import type {
  OAuthClientInformationFull,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'
import type { Response } from 'express'
import {
  consumeAuthCode,
  createAuthRequest,
  getClient,
  getToken,
  issueTokens,
  markTokenRevoked,
  peekAuthCode,
  registerClient,
  revokeAllForClientUser,
  revokeToken,
} from './store.js'

/**
 * Reads the verified OAuth user id off an MCP SDK AuthInfo. Returns null if the
 * shape is unexpected — callers should treat that as auth failure.
 */
export function getUserIdFromAuthInfo(info: AuthInfo): string | null {
  const raw = info.extra?.['userId']
  return typeof raw === 'string' && raw.length > 0 ? raw : null
}

// `read` covers all nutrition/activity history; `write` additionally permits
// managing planned workouts (plan/complete/cancel). Both are advertised in the
// discovery metadata (router.ts scopesSupported). A client may request a subset
// (e.g. read-only); absent an explicit request we grant both, and the consent
// page lists each granted scope so the user sees exactly what they approve.
export const SUPPORTED_SCOPES = ['read', 'write']
const DEFAULT_SCOPES = ['read', 'write']

const clientsStore: OAuthRegisteredClientsStore = {
  getClient,
  registerClient,
}

export const eaterOAuthProvider: OAuthServerProvider = {
  get clientsStore() {
    return clientsStore
  },

  async authorize(client, params: AuthorizationParams, res: Response) {
    const webBase = (process.env['WEB_BASE_URL'] ?? 'http://localhost:3000').replace(/\/$/, '')

    const authReq = await createAuthRequest({
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      codeChallenge: params.codeChallenge,
      state: params.state ?? null,
      scopes: params.scopes ?? DEFAULT_SCOPES,
      resource: params.resource ? params.resource.toString() : null,
    })

    const consentUrl = new URL(`${webBase}/oauth/consent`)
    consentUrl.searchParams.set('req', authReq.id)
    consentUrl.searchParams.set('client_name', client.client_name ?? client.client_id)
    res.redirect(consentUrl.toString())
  },

  async challengeForAuthorizationCode(_client, authorizationCode) {
    const code = await peekAuthCode(authorizationCode)
    if (!code) throw new InvalidGrantError('Invalid or expired authorization code')
    return code.codeChallenge
  },

  async exchangeAuthorizationCode(client, authorizationCode, _codeVerifier, redirectUri) {
    const code = await consumeAuthCode(authorizationCode)
    if (!code) throw new InvalidGrantError('Invalid or expired authorization code')
    if (code.clientId !== client.client_id) {
      throw new InvalidGrantError('Authorization code was not issued to this client')
    }
    if (redirectUri !== undefined && code.redirectUri !== redirectUri) {
      throw new InvalidGrantError('redirect_uri mismatch')
    }
    return issueTokens({
      clientId: code.clientId,
      userId: code.userId,
      scopes: code.scopes,
    })
  },

  async exchangeRefreshToken(client, refreshToken, scopes) {
    const record = await getToken(refreshToken)
    if (!record || record.type !== 'refresh') {
      throw new InvalidGrantError('Invalid refresh token')
    }
    // Reuse of a revoked refresh token signals theft (or a legitimate retry on
    // a network failure). Per RFC 6819 §5.2.2.3 we revoke the entire token
    // family for this (clientId, userId) and force re-auth.
    if (record.revokedAt) {
      await revokeAllForClientUser(record.clientId, record.userId)
      throw new InvalidGrantError('Refresh token revoked')
    }
    if (Date.now() > new Date(record.expiresAt).getTime()) {
      throw new InvalidGrantError('Refresh token expired')
    }
    if (record.clientId !== client.client_id) {
      throw new InvalidGrantError('Refresh token was not issued to this client')
    }

    // RFC 6749 §6: refreshed token MUST NOT include any scope not originally
    // granted. If a non-empty scope set is requested, it must be a subset.
    let nextScopes: string[] = record.scopes
    if (scopes && scopes.length > 0) {
      const original = new Set(record.scopes)
      for (const s of scopes) {
        if (!original.has(s)) {
          throw new InvalidScopeError(`Scope ${s} was not granted to this token`)
        }
      }
      nextScopes = scopes
    }

    // Rotate atomically: only one concurrent refresh wins. A lost race is
    // treated as replay.
    const revokedRecord = await markTokenRevoked(refreshToken)
    if (!revokedRecord) {
      await revokeAllForClientUser(record.clientId, record.userId)
      throw new InvalidGrantError('Refresh token revoked')
    }

    return issueTokens({
      clientId: record.clientId,
      userId: record.userId,
      scopes: nextScopes,
    })
  },

  async verifyAccessToken(token): Promise<AuthInfo> {
    const record = await getToken(token)
    if (!record || record.type !== 'access') throw new InvalidTokenError('Invalid token')
    if (record.revokedAt) throw new InvalidTokenError('Token revoked')
    if (Date.now() > new Date(record.expiresAt).getTime()) {
      throw new InvalidTokenError('Token expired')
    }
    return {
      token,
      clientId: record.clientId,
      scopes: record.scopes,
      expiresAt: Math.floor(new Date(record.expiresAt).getTime() / 1000),
      extra: { userId: record.userId },
    }
  },

  async revokeToken(_client, request) {
    if (request.token) await revokeToken(request.token)
  },
}

export type { OAuthTokens, OAuthClientInformationFull }
