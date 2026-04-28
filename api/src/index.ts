import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { HTTPException } from 'hono/http-exception'
import { authMiddleware } from './middleware/auth'
import { meals, analyzeMealHandler, confirmMealHandler } from './routes/meals'
import { burns } from './routes/burns'
import { steps } from './routes/steps'
import { strava } from './routes/strava'
import { connections } from './routes/connections'
import { profile } from './routes/profile'
import { dailySummaries } from './routes/daily-summaries'
import { challenges } from './routes/challenges'
import type { AuthEnv } from './types'

const app = new Hono()

// Top-level error handler. On Linux Bun (Railway), Hono's c.json/c.body fall
// back to `this.#status === undefined`, which `new Response(body, { status: undefined })`
// materialises as `status: 0` and rejects with RangeError, taking down the
// container. Catch and serialise a real Response here instead.
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  console.error('[unhandled]', err instanceof Error ? err.stack : err)
  return new Response(JSON.stringify({ error: 'Internal Server Error' }), {
    status: 500,
    headers: { 'Content-Type': 'application/json' },
  })
})

// Prime a default status of 200 on every request so downstream handlers'
// `c.json(body)` calls don't fall through to status:undefined → status:0
// RangeError on Linux Bun.
app.use('*', async (c, next) => {
  c.status(200)
  await next()
})

// CORS — restrict to known origins
const allowedOrigins = (process.env['ALLOWED_ORIGINS'] ?? 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())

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
    allowHeaders: ['Content-Type', 'Authorization', 'X-Timezone'],
  }),
)
// 6 MB body limit (accommodates base64 images up to ~4.5 MB decoded)
app.use('*', bodyLimit({ maxSize: 6 * 1024 * 1024 }))

// Health check (no auth). Bypasses Hono's c.json to dodge the Linux Bun
// status-0 crash before the prime-status middleware even runs.
app.get('/health', () =>
  new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }),
)

// Authenticated API routes
const api = new Hono<AuthEnv>()
api.use('*', authMiddleware)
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
