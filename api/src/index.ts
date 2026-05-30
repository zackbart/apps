import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { HTTPException } from 'hono/http-exception'
import { authMiddleware } from './middleware/auth.js'
import { meals, analyzeMealHandler, confirmMealHandler } from './routes/meals.js'
import { burns } from './routes/burns.js'
import { steps } from './routes/steps.js'
import { strava } from './routes/strava.js'
import { connections } from './routes/connections.js'
import { profile } from './routes/profile.js'
import { dailySummaries } from './routes/daily-summaries.js'
import { challenges } from './routes/challenges.js'
import { crews } from './routes/crews.js'
import type { AuthEnv } from './types.js'

const app = new Hono()

// Defensive top-level error handler: never let an unhandled throw kill the
// container. HTTPExceptions (e.g. authMiddleware's 401) keep their original
// response.
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  console.error('[unhandled]', err instanceof Error ? err.stack : err)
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
// 6 MB body limit (accommodates base64 images up to ~4.5 MB decoded)
app.use('*', bodyLimit({ maxSize: 6 * 1024 * 1024 }))

app.get('/health', (c) => c.json({ ok: true }))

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
api.route('/crews', crews)

// iOS backward compatibility aliases
api.post('/api/analyze-meal', analyzeMealHandler)
api.post('/api/confirm-meal', confirmMealHandler)

app.route('/', api)

const port = parseInt(process.env['PORT'] ?? '3001', 10)
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Eater API running on port ${info.port}`)
})
