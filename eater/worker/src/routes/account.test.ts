import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import type { AppBindings, Env } from '../types'
import accountRoutes from './account'

class FakeStatement {
  bindings: unknown[] = []

  constructor(readonly sql: string, private readonly db: FakeDB) {}

  bind(...values: unknown[]): D1PreparedStatement {
    this.bindings = values
    return this as unknown as D1PreparedStatement
  }

  async first<T>(): Promise<T | null> {
    if (this.sql.includes('SELECT timezone FROM user_settings')) return { timezone: 'UTC' } as T
    if (this.sql.includes('SELECT daily_steps,data_json FROM user_settings')) {
      return { daily_steps: this.db.dailySteps, data_json: JSON.stringify(this.db.settings) } as T
    }
    if (this.sql.includes('SELECT steps,active_kcal FROM daily_health')) return this.db.health as T
    if (this.sql.includes('SELECT user_settings.*, users.display_name')) {
      return { daily_steps: this.db.dailySteps, data_json: JSON.stringify(this.db.settings) } as T
    }
    return null
  }

  async run(): Promise<D1Result<unknown>> {
    this.db.ran.push(this)
    if (this.sql.includes('INSERT INTO user_settings (user_id, daily_steps, daily_step_calories')) {
      this.db.dailySteps = Number(this.bindings[1])
    }
    return { success: true } as D1Result<unknown>
  }
}

class FakeDB {
  readonly prepared: FakeStatement[] = []
  readonly ran: FakeStatement[] = []
  batched: FakeStatement[] = []
  dailySteps: number | null = null
  settings: Record<string,unknown> = {
    latestWeightKg: 80, heightCm: 180, age: 35, biologicalSex: 'male', macroGoalMode: 'grams',
  }
  health: { steps: number | null; active_kcal: number | null } | null = null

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
  app.route('/',accountRoutes)
  return app
}

function bindings(db: FakeDB): Env {
  return { DB: db as unknown as D1Database, DEFAULT_TIMEZONE: 'UTC' } as Env
}

test('step settings refresh the current snapshot with the live budget rules', async () => {
  const db = new FakeDB()
  const response = await testApp(db).request('/settings/steps', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-timezone': 'UTC' },
    body: JSON.stringify({ steps: 10_000 }),
  },bindings(db))

  assert.equal(response.status,200)
  const snapshot = db.ran.find((statement) => statement.sql.includes('INSERT INTO daily_budgets'))
  assert.equal(snapshot?.bindings[2],2_105)
  assert.equal(JSON.parse(String(snapshot?.bindings[4])).budgetSource,'steps')
})

test('settings patches maintain the derived step calories column', async () => {
  const db = new FakeDB()
  const response = await testApp(db).request('/settings', {
    method: 'PATCH', headers: { 'content-type': 'application/json', 'x-timezone': 'UTC' },
    body: JSON.stringify({ dailySteps: 8_000 }),
  },bindings(db))

  assert.equal(response.status,200)
  const update = db.batched.find((statement) => statement.sql.includes('UPDATE user_settings SET'))
  assert.ok(update?.sql.includes('daily_step_calories=?'))
  assert.ok(update?.bindings.includes(280))
})

test('profile updates patch JSON instead of replacing unrelated settings', async () => {
  const db = new FakeDB()
  const response = await testApp(db).request('/profile', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-timezone': 'UTC' },
    body: JSON.stringify({ macroGoals: { mode: 'ratios', proteinRatio: 30, carbsRatio: 40, fatRatio: 30 } }),
  },bindings(db))

  assert.equal(response.status,200)
  const profile = db.ran.find((statement) => statement.sql.includes('macro_goal_mode'))
  assert.ok(profile?.sql.includes("json_patch(COALESCE(user_settings.data_json,'{}'),excluded.data_json)"))
})
