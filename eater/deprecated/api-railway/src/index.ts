import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { HTTPException } from 'hono/http-exception'
import { initLogger, log, EvlogError } from 'evlog'
import { evlog, type EvlogVariables } from 'evlog/hono'
import { authMiddleware } from './middleware/auth.js'
import { meals, analyzeMealHandler, confirmMealHandler } from './routes/meals.js'
import { burns } from './routes/burns.js'
import { steps } from './routes/steps.js'
import { profile } from './routes/profile.js'
import { dailySummaries } from './routes/daily-summaries.js'
import { challenges } from './routes/challenges.js'
import { crews } from './routes/crews.js'
import type { AuthEnv } from './types.js'

// Structured logging. evlog auto-detects no-TTY (Railway) → emits one compact
// JSON wide event per request; pretty single lines locally. Service/version come
// from Railway-injected env vars where available.
initLogger({
  env: {
    service: process.env['RAILWAY_SERVICE_NAME'] ?? 'eater-api',
    environment: process.env['NODE_ENV'] ?? 'development',
    ...(process.env['RAILWAY_GIT_COMMIT_SHA']
      ? { version: process.env['RAILWAY_GIT_COMMIT_SHA'] }
      : {}),
  },
})

// Root app carries the per-request `log` variable that evlog() attaches.
const app = new Hono<EvlogVariables>()

// Defensive top-level error handler: never let an unhandled throw kill the
// container. HTTPExceptions (e.g. authMiddleware's 401) keep their original
// response. Other throws are recorded on the request's wide event before a
// generic 500; EvlogErrors carry their own status + structured why/fix/link.
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  c.get('log')?.error(err)
  if (err instanceof EvlogError) {
    return c.json({ error: err.message, ...err.data }, err.status as never)
  }
  return c.json({ error: 'Internal Server Error' }, 500)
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
// evlog goes BEFORE bodyLimit so oversized-body 413s still emit a wide event,
// and BEFORE the /health route — which we exclude from emission so Railway's
// ~10s healthcheck doesn't flood the logs. redact:true scrubs PII defensively
// (Authorization/cookies are already stripped by evlog's safe-header filter).
app.use('*', evlog({ exclude: ['/health'], redact: true }))
// 6 MB body limit (accommodates base64 images up to ~4.5 MB decoded)
app.use('*', bodyLimit({ maxSize: 6 * 1024 * 1024 }))

app.get('/health', (c) => c.json({ ok: true }))

// Authenticated API routes. AuthEnv already includes the evlog `log` variable.
const api = new Hono<AuthEnv>()
api.use('*', authMiddleware)
api.route('/meals', meals)
api.route('/burns', burns)
api.route('/settings/steps', steps)
api.route('/profile', profile)
api.route('/daily-summaries', dailySummaries)
api.route('/challenges', challenges)
api.route('/crews', crews)

// iOS backward compatibility aliases
api.post('/api/analyze-meal', analyzeMealHandler)
api.post('/api/confirm-meal', confirmMealHandler)

app.route('/', api)

const port = parseInt(process.env['PORT'] ?? '3001', 10)
serve({ fetch: app.fetch, port }, (info) => {
  log.info('server', `Eater API running on port ${info.port}`)
})
