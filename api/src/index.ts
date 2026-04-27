import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { HTTPException } from 'hono/http-exception'
import { StreamableHTTPTransport } from '@hono/mcp'
import { authMiddleware } from './middleware/auth'
import { meals, analyzeMealHandler, confirmMealHandler } from './routes/meals'
import { burns } from './routes/burns'
import { steps } from './routes/steps'
import { strava } from './routes/strava'
import { connections } from './routes/connections'
import { profile } from './routes/profile'
import { dailySummaries } from './routes/daily-summaries'
import { challenges } from './routes/challenges'
import { createMcpServer } from './mcp/server'
import { buildOAuthRouter, oauthBearerMiddleware } from './oauth/router'
import type { AuthEnv, OAuthEnv } from './types'

const app = new Hono()

// Top-level error handler so an uncaught exception in any middleware/handler
// returns a 500 instead of crashing the Bun process. Railway's container is
// killed on unhandled rejections; without this, a single bad request takes
// down the whole service.
//
// HTTPException is delegated to Hono's own response so that intentional errors
// (e.g. bearerAuth's 401 with `WWW-Authenticate: Bearer …` on /mcp) reach the
// client unchanged — Claude.ai uses that header to discover the OAuth flow.
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  console.error('[unhandled]', err instanceof Error ? err.stack : err)
  return new Response(
    JSON.stringify({ error: 'Internal Server Error' }),
    { status: 500, headers: { 'Content-Type': 'application/json' } },
  )
})

// CORS for web + iOS clients (this layer does NOT cover /mcp or /oauth/* —
// those have their own CORS rules wired below)
const allowedOrigins = (process.env['ALLOWED_ORIGINS'] ?? 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())

// Prime a default status of 200 on every request. Hono's `c.json(body)` and
// friends fall back to `this.#status` which is otherwise undefined; on Linux
// Bun (Railway runtime) `new Response(body, { status: undefined })` is treated
// as status 0 and throws RangeError, taking down the container. Setting a
// default here lets handlers omit the status code as they normally would and
// still return a valid response. Handlers that need a different status can
// pass it explicitly to c.json/c.body or call c.status(...).
app.use('*', async (c, next) => {
  c.status(200)
  await next()
})

app.use('*', secureHeaders())
app.use(
  '*',
  cors({
    origin: (origin) => {
      // iOS/native apps send no origin — allow but don't reflect wildcard
      if (!origin) return allowedOrigins[0] ?? ''
      return allowedOrigins.includes(origin) ? origin : ''
    },
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Timezone', 'Mcp-Session-Id'],
    exposeHeaders: ['Mcp-Session-Id'],
  }),
)
// 6 MB body limit (accommodates base64 images up to ~4.5 MB decoded)
app.use('*', bodyLimit({ maxSize: 6 * 1024 * 1024 }))

// Health check (no auth). Bypasses Hono's c.json/c.body to dodge a
// Bun-on-Railway crash where unspecified-status responses materialise as
// `status: 0` and reject the Response constructor.
app.get('/health', () =>
  new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }),
)

// OAuth 2.1 endpoints — must be unauthenticated (Claude.ai discovers and calls these)
app.route('/', buildOAuthRouter())

// MCP endpoint — authenticated via OAuth bearer token (NOT Firebase ID token).
// Claude.ai obtains the access token via the OAuth flow above.
app.all('/mcp', oauthBearerMiddleware, async (c) => {
  const oc = c as unknown as import('hono').Context<OAuthEnv>
  const userId = oc.get('userId')
  const tz = c.req.header('X-Timezone') || undefined
  const server = createMcpServer({ userId, tz })
  const transport = new StreamableHTTPTransport()
  await server.connect(transport)
  return (await transport.handleRequest(c)) ?? c.body(null, 204)
})

// Authenticated API routes (Firebase ID tokens — for web + iOS clients).
// authMiddleware is wrapped to skip OAuth/MCP paths because mounting `api`
// at `/` makes its wildcard middleware effective for the entire parent app,
// which would otherwise 401 the unauthenticated discovery endpoints.
const FIREBASE_AUTH_SKIP_PREFIXES = [
  '/.well-known/',
  '/oauth/',
  '/mcp',
  '/authorize',
  '/token',
  '/register',
  '/revoke',
  '/health',
]
const isOAuthPath = (path: string): boolean =>
  FIREBASE_AUTH_SKIP_PREFIXES.some(
    (p) => path === p || path === p.replace(/\/$/, '') || path.startsWith(p),
  )

const api = new Hono<AuthEnv>()
api.use('*', async (c, next) => {
  // Don't `return next()` — it resolves to the Hono Context, which compose.js
  // then assigns to c.res, crashing Bun's stricter Response constructor with
  // a status-0 RangeError. await-then-return-undefined is the correct shape.
  if (isOAuthPath(c.req.path)) {
    await next()
    return
  }
  return authMiddleware(c, next)
})
api.route('/meals', meals)
api.route('/burns', burns)
api.route('/settings/steps', steps)
api.route('/strava', strava)
api.route('/connections', connections)
api.route('/profile', profile)
api.route('/daily-summaries', dailySummaries)
api.route('/challenges', challenges)

// iOS backward compatibility aliases
api.post('/api/analyze-meal', analyzeMealHandler)
api.post('/api/confirm-meal', confirmMealHandler)

app.route('/', api)

const port = parseInt(process.env['PORT'] ?? '3001', 10)
console.log(`Eater API running on port ${port}`)

export default {
  port,
  fetch: app.fetch,
}
