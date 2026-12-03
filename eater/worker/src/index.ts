import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { bodyLimit } from 'hono/body-limit'
import { authMiddleware } from './lib/auth'
import { ANALYSIS_ERROR_MESSAGE, AnalysisError } from './lib/ai'
import type { AppBindings } from './types'
import meals from './routes/meals'
import account from './routes/account'
import health from './routes/health'
import { photonAttachment, photonPollVote, photonRegisterPoll, photonResult, photonWebhook } from './routes/photon'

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
app.post('/webhooks/photon/poll-vote', photonPollVote)
app.post('/webhooks/photon/prompts/:promptId/poll', photonRegisterPoll)
app.get('/webhooks/photon/result/:messageId', photonResult)
app.use('*', (c, next) => c.req.path.startsWith('/webhooks/photon') ? next() : authMiddleware(c, next))

app.route('/meals', meals)
app.route('/', account)
app.route('/', health)

app.notFound((c) => c.json({ error: 'Not found' },404))
app.onError((error,c) => {
  console.error(JSON.stringify({ event:'request_error',requestId:c.get('requestId'),message:error.message,stack:error.stack }))
  // An unusable model response is an upstream failure, not an app bug.
  if (error instanceof AnalysisError) return c.json({ error: ANALYSIS_ERROR_MESSAGE },502)
  return c.json({ error: 'Something went wrong. Please try again.' },500)
})

export default app
