import express from 'express'
import { initLogger, log } from 'evlog'
import { evlog } from 'evlog/express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import { buildOAuthRouter } from './oauth/router.js'
import { oauthBearerMiddleware, getUserIdFromAuthInfo } from './middleware/bearer-auth.js'
import { createMcpServer } from './mcp/server.js'

// Structured logging — one JSON wide event per HTTP request. evlog auto-detects
// no-TTY (Railway) → compact JSON; pretty locally.
initLogger({
  env: {
    service: process.env['RAILWAY_SERVICE_NAME'] ?? 'eater-mcp',
    environment: process.env['NODE_ENV'] ?? 'development',
    ...(process.env['RAILWAY_GIT_COMMIT_SHA']
      ? { version: process.env['RAILWAY_GIT_COMMIT_SHA'] }
      : {}),
  },
})

const app = express()

app.disable('x-powered-by')
// Railway's edge sets X-Forwarded-For. The MCP SDK's auth router uses
// express-rate-limit, which throws on every request unless Express trusts
// the proxy. `1` = trust exactly one upstream hop (Railway's edge).
app.set('trust proxy', 1)
// evlog BEFORE express.json so body-parse failures are still captured as wide
// events. /health excluded so Railway's ~10s healthcheck doesn't flood the logs.
app.use(evlog({ exclude: ['/health'], redact: true }))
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

  // Surface the authed user + the JSON-RPC method/tool on the wide event. We
  // read it straight off the parsed body here — where req.log is guaranteed —
  // rather than relying on the logger surviving the MCP SDK's async dispatch.
  const rpc = req.body as { method?: unknown; params?: { name?: unknown } } | undefined
  req.log?.set({
    user: { id: userId },
    mcp: {
      ...(typeof rpc?.method === 'string' ? { method: rpc.method } : {}),
      ...(typeof rpc?.params?.name === 'string' ? { tool: rpc.params.name } : {}),
    },
  })

  const tz = (req.headers['x-timezone'] as string | undefined) || undefined
  const scopes = auth.scopes ?? []
  const server = createMcpServer({ userId, tz, scopes })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })

  res.on('close', () => {
    // Cleanup runs after the response — standalone structured lines, not the event.
    transport.close().catch((err) => log.error('mcp', `transport close error: ${err instanceof Error ? err.message : String(err)}`))
    server.close().catch((err) => log.error('mcp', `server close error: ${err instanceof Error ? err.message : String(err)}`))
  })

  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch (err) {
    req.log?.error(err instanceof Error ? err : new Error(String(err)), { op: 'mcp_request' })
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal Server Error' })
    }
  }
})

const port = parseInt(process.env['PORT'] ?? '3002', 10)
app.listen(port, () => {
  log.info('server', `Eater MCP running on port ${port}`)
})
