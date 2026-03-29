import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { authMiddleware } from './middleware/auth'
import { meals, analyzeMealHandler, confirmMealHandler } from './routes/meals'
import { burns } from './routes/burns'
import { steps } from './routes/steps'
import { strava } from './routes/strava'
import { connections } from './routes/connections'
import { profile } from './routes/profile'
import { dailySummaries } from './routes/daily-summaries'
import type { AuthEnv } from './types'

const app = new Hono()

// CORS for web + iOS clients
// CORS — restrict to known origins
const allowedOrigins = (process.env['ALLOWED_ORIGINS'] ?? 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())

app.use(
  '*',
  cors({
    origin: (origin) => {
      // Allow iOS (no origin header) and whitelisted web origins
      if (!origin) return '*'
      return allowedOrigins.includes(origin) ? origin : ''
    },
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  }),
)

// Health check (no auth)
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
