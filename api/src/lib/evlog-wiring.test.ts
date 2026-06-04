// Asserts the evlog request-logging wiring (not eyeballed): that the middleware
// attaches a per-request `log`, emits one wide event with method/path/status +
// any context we set, excludes /health, and — because evlog is registered in
// front of bodyLimit and the routes — still emits a wide event when a downstream
// handler throws.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { initLogger } from 'evlog'
import { evlog, type EvlogVariables } from 'evlog/hono'

initLogger({ env: { service: 'eater-api-test', environment: 'test' } })

type CapturedEvent = {
  method?: string
  path?: string
  status?: number
  user?: { id?: string }
}

// Mirror index.ts wiring order: evlog BEFORE bodyLimit, /health excluded.
function makeApp(events: CapturedEvent[]): Hono<EvlogVariables> {
  const app = new Hono<EvlogVariables>()
  app.use('*', evlog({ exclude: ['/health'], drain: (ctx) => { events.push(ctx.event as CapturedEvent) } }))
  app.use('*', bodyLimit({ maxSize: 10 }))
  app.get('/health', (c) => c.json({ ok: true }))
  app.get('/api/thing', (c) => {
    // The logger must be present on the context for non-excluded routes.
    const log = c.get('log')
    assert.ok(log, 'expected c.get("log") to be attached by evlog middleware')
    log.set({ user: { id: 'u1' } })
    return c.json({ ok: true })
  })
  app.get('/api/boom', () => {
    throw new Error('boom')
  })
  return app
}

test('emits one wide event with method/path/status and attached user context', async () => {
  const events: CapturedEvent[] = []
  const res = await makeApp(events).request('/api/thing')
  assert.equal(res.status, 200)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.method, 'GET')
  assert.equal(events[0]?.path, '/api/thing')
  assert.equal(events[0]?.status, 200)
  assert.equal(events[0]?.user?.id, 'u1')
})

test('excludes /health from emission (no healthcheck flood)', async () => {
  const events: CapturedEvent[] = []
  const res = await makeApp(events).request('/health')
  assert.equal(res.status, 200)
  assert.equal(events.length, 0)
})

test('sits in front of failures: still emits a wide event when a handler throws', async () => {
  const events: CapturedEvent[] = []
  // evlog wraps next() — a downstream throw must still produce one wide event
  // (this is why evlog is registered before bodyLimit and the routes).
  await makeApp(events).request('/api/boom')
  assert.equal(events.length, 1)
  assert.equal(events[0]?.path, '/api/boom')
  assert.equal(events[0]?.method, 'GET')
})
