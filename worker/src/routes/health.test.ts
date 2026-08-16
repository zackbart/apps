import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import type { AppBindings, Env } from '../types'
import healthRoutes from './health'

class FakeStatement {
  bindings: unknown[] = []

  constructor(readonly sql: string, private readonly db: FakeDB) {}

  bind(...values: unknown[]): D1PreparedStatement {
    this.bindings = values
    return this as unknown as D1PreparedStatement
  }

  async all<T>(): Promise<D1Result<T>> {
    if (this.sql.includes('FROM daily_health WHERE')) {
      return { results: this.db.existingHealth as T[], success: true } as unknown as D1Result<T>
    }
    return { results: [], success: true } as unknown as D1Result<T>
  }

  async first<T>(): Promise<T | null> {
    if (this.sql.includes('SELECT data_json FROM user_settings')) {
      return { data_json: JSON.stringify(this.db.settings) } as T
    }
    return null
  }
}

class FakeDB {
  readonly prepared: FakeStatement[] = []
  batched: FakeStatement[] = []
  existingHealth: Array<{date:string;active_kcal:number|null;steps:number|null}> = []
  settings: Record<string,unknown> = {}

  prepare(sql: string): D1PreparedStatement {
    const statement = new FakeStatement(sql,this)
    this.prepared.push(statement)
    return statement as unknown as D1PreparedStatement
  }

  async batch(statements: D1PreparedStatement[]): Promise<D1Result<unknown>[]> {
    this.batched = statements as unknown as FakeStatement[]
    return []
  }
}

function testApp(db: FakeDB): Hono<AppBindings> {
  const app = new Hono<AppBindings>()
  app.use('*', async (c,next) => {
    c.set('user',{ uid: 'user-1' })
    await next()
  })
  app.route('/',healthRoutes)
  return app
}

function bindings(db: FakeDB): Env {
  return { DB: db as unknown as D1Database } as Env
}

test('Health sync preserves stored activity when a read returns no sample', async () => {
  const db = new FakeDB()
  db.settings = { latestWeightKg: 80, heightCm: 180, age: 35, biologicalSex: 'male' }
  db.existingHealth = [{ date: '2026-08-16', active_kcal: 400, steps: 8_000 }]

  const response = await testApp(db).request('/health/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      dailyHealth: [{ date: '2026-08-16', activeKcal: null, steps: null, updatedAt: '2026-08-16T15:00:00.000Z' }],
      profile: { updatedAt: '2026-08-16T15:00:00.000Z' },
    }),
  },bindings(db))

  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{ synced: 1 })
  const daily = db.batched.find((statement) => statement.sql.includes('INSERT INTO daily_health'))
  assert.ok(daily?.sql.includes('COALESCE(excluded.active_kcal,daily_health.active_kcal)'))
  assert.deepEqual(JSON.parse(String(daily?.bindings[5])),{
    date: '2026-08-16', activeKcal: 400, steps: 8_000, updatedAt: '2026-08-16T15:00:00.000Z',
  })
  const budget = db.batched.find((statement) => statement.sql.includes('INSERT INTO daily_budgets'))
  assert.equal(budget?.bindings[2],2_155)
})

test('Health profile sync atomically patches profile keys and snapshots source metadata', async () => {
  const db = new FakeDB()
  db.settings = { macroGoalMode: 'grams' }
  const clientTime = '2026-08-16T15:00:00.000Z'

  const response = await testApp(db).request('/health/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      dailyHealth: [{ date: '2026-08-16', activeKcal: 320, steps: 9_000, updatedAt: clientTime }],
      profile: { weightKg: 80, heightCm: 180, age: 35, biologicalSex: 'male', updatedAt: clientTime },
    }),
  },bindings(db))

  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{ synced: 2 })
  const profile = db.batched.find((statement) => statement.sql.includes('INSERT INTO user_settings'))
  assert.ok(profile?.sql.includes("json_patch(COALESCE(user_settings.data_json,'{}'),excluded.data_json)"))
  assert.notEqual(profile?.bindings[1],clientTime)
  assert.deepEqual(JSON.parse(String(profile?.bindings[2])),{
    latestWeightKg: 80, heightCm: 180, age: 35, biologicalSex: 'male', bodyMetricsUpdatedAt: clientTime,
  })
  const budget = db.batched.find((statement) => statement.sql.includes('INSERT INTO daily_budgets'))
  assert.equal(JSON.parse(String(budget?.bindings[4])).budgetSource,'healthkit')
})
