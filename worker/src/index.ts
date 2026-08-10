import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { bodyLimit } from 'hono/body-limit'
import { authMiddleware } from './lib/auth'
import type { AppBindings } from './types'
import meals from './routes/meals'
import account from './routes/account'
import health from './routes/health'
import workouts from './routes/workouts'
import social from './routes/social'
import { photonAttachment, photonResult, photonWebhook } from './routes/photon'

const app = new Hono<AppBindings>()

app.use('*', async (c, next) => {
  const startedAt = Date.now()
  const requestId = c.req.header('cf-ray') ?? crypto.randomUUID()
  c.set('requestId', requestId)
  c.header('x-request-id', requestId)
  await next()
  console.log(JSON.stringify({
    event: 'http_request', requestId, method: c.req.method, path: c.req.path,
    status: c.res.status, durationMs: Date.now() - startedAt,
  }))
})
app.use('*', secureHeaders())
app.use('*', cors({ origin: (origin) => origin || '*', allowHeaders: ['Authorization','Content-Type','X-Timezone'], allowMethods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'], maxAge: 86400 }))
app.use('*', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: 'Request body is too large' },413) }))

app.get('/health', (c) => c.json({ ok: true, service: 'eater', database: 'd1', ai: c.env.AI_PRIMARY_MODEL }))
app.post('/webhooks/photon', photonWebhook)
app.post('/webhooks/photon/attachment', photonAttachment)
app.get('/webhooks/photon/result/:messageId', photonResult)
app.use('*', (c, next) => c.req.path.startsWith('/webhooks/photon') ? next() : authMiddleware(c, next))

app.route('/meals', meals)
app.route('/', account)
app.route('/', health)
app.route('/', workouts)
app.route('/', social)
app.post('/api/analyze-meal', (c) => meals.fetch(new Request(new URL('/analyze', c.req.url), c.req.raw), c.env, c.executionCtx))
app.post('/api/confirm-meal', (c) => meals.fetch(new Request(new URL('/confirm', c.req.url), c.req.raw), c.env, c.executionCtx))

app.notFound((c) => c.json({ error: 'Not found' },404))
app.onError((error,c) => {
  console.error(JSON.stringify({ event:'request_error',requestId:c.get('requestId'),message:error.message,stack:error.stack }))
  return c.json({ error: 'Something went wrong. Please try again.' },500)
})

export default app
