import express from 'express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import { buildOAuthRouter } from './oauth/router.js'
import { oauthBearerMiddleware, getUserIdFromAuthInfo } from './middleware/bearer-auth.js'
import { createMcpServer } from './mcp/server.js'

const app = express()

app.disable('x-powered-by')
// Railway's edge sets X-Forwarded-For. The MCP SDK's auth router uses
// express-rate-limit, which throws on every request unless Express trusts
// the proxy. `1` = trust exactly one upstream hop (Railway's edge).
app.set('trust proxy', 1)
app.use(express.json({ limit: '1mb' }))

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true })
})

// OAuth discovery, authorize, token, register, revoke + the consent-page
// helper endpoints. All unauthenticated.
app.use(buildOAuthRouter())

// MCP endpoint — authenticated via OAuth access token. Stateless: each request
// gets a fresh server + transport pair scoped to the bearer's userId.
app.all('/mcp', oauthBearerMiddleware, async (req, res) => {
  const auth = (req as { auth?: AuthInfo }).auth
  if (!auth) {
    res.status(401).json({ error: 'invalid_token' })
    return
  }
  const userId = getUserIdFromAuthInfo(auth)
  if (!userId) {
    res.status(401).json({ error: 'invalid_token' })
    return
  }

  const tz = (req.headers['x-timezone'] as string | undefined) || undefined
  const scopes = auth.scopes ?? []
  const server = createMcpServer({ userId, tz, scopes })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })

  res.on('close', () => {
    transport.close().catch((err) => console.error('[mcp] transport close error', err))
    server.close().catch((err) => console.error('[mcp] server close error', err))
  })

  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch (err) {
    console.error('[mcp] request error', err)
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal Server Error' })
    }
  }
})

const port = parseInt(process.env['PORT'] ?? '3002', 10)
app.listen(port, () => {
  console.log(`Eater MCP running on port ${port}`)
})
