import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { authMiddleware } from './middleware/auth'
import { meals, analyzeMealHandler } from './routes/meals'
import { burns } from './routes/burns'
import { steps } from './routes/steps'
import { strava } from './routes/strava'
import { connections } from './routes/connections'
import type { AuthEnv } from './types'

const app = new Hono()

// CORS for web + iOS clients
app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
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

// iOS backward compatibility alias
api.post('/api/analyze-meal', analyzeMealHandler)

app.route('/', api)

const port = parseInt(process.env['PORT'] ?? '3001', 10)
console.log(`Eater API running on port ${port}`)

export default {
  port,
  fetch: app.fetch,
}
