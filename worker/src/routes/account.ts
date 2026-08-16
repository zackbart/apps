import { Hono } from 'hono'
import type { AppBindings } from '../types'
import { budgetSourceFor, stepsToCalories } from '../lib/calories'
import { computeBudgetForDate, refreshBudgetSnapshot } from '../lib/budgets'
import { getDayRange, getLogicalDate, resolveTimezone, validTimezone } from '../lib/time'
import { parseJson } from '../lib/db'
import { jsonWithETag } from '../lib/etag'
import { INVALID_JSON, jsonBody, parseLimit } from '../lib/http'

const routes = new Hono<AppBindings>()

// The only client-writable settings keys. Anything else stays out of
// data_json, which is otherwise an unbounded write surface.
const ALLOWED_SETTINGS = new Set([
  'dailySteps','budgetSource','macroGoalMode','proteinGoalG','carbsGoalG','fatGoalG',
  'proteinRatio','carbsRatio','fatRatio','timezone','displayName','hasSeenOnboarding','age','biologicalSex','heightCm',
  'latestBodyFatPct','latestLeanMassKg','latestWeightKg','bodyMetricsUpdatedAt','healthSyncEnabled','healthKitLastSyncAt',
])

function normalizeMacroGoalMode(value: unknown, fallback: string | null = null): string | null {
  if (value === 'ratio' || value === 'ratios') return 'ratios'
  if (value === 'grams' || value === 'none') return value
  return fallback
}

function allowedOnly(current: Record<string, unknown>, body: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...current }
  for (const [key, value] of Object.entries(body)) if (ALLOWED_SETTINGS.has(key)) merged[key] = value
  return merged
}

// display_name lives on users, not user_settings, and a user may have no
// settings row yet — so the read starts from users and joins settings in.
async function settings(db: D1Database, userId: string): Promise<Record<string, unknown> | null> {
  const row = await db.prepare(
    'SELECT user_settings.*, users.display_name FROM users LEFT JOIN user_settings ON user_settings.user_id = users.id WHERE users.id = ?',
  ).bind(userId).first<Record<string, unknown>>()
  if (!row) return null
  const data = parseJson<Record<string, unknown>>(row.data_json, {})
  const healthSyncEnabled = data.healthSyncEnabled ?? data.healthKitAuthorized ?? null
  delete data.healthKitAuthorized
  const dailySteps = typeof row.daily_steps === 'number' ? row.daily_steps : null
  return {
    ...data,
    healthSyncEnabled,
    displayName: row.display_name ?? data.displayName ?? null,
    dailySteps,
    dailyStepCalories: dailySteps == null ? null : stepsToCalories(dailySteps),
    budgetSource: row.budget_source,
    timezone: row.timezone,
    macroGoalMode: normalizeMacroGoalMode(row.macro_goal_mode),
    proteinGoalG: row.protein_goal_g,
    carbsGoalG: row.carbs_goal_g,
    fatGoalG: row.fat_goal_g,
    proteinRatio: row.protein_ratio,
    carbsRatio: row.carbs_ratio,
    fatRatio: row.fat_ratio,
  }
}

routes.get('/profile', async (c) => {
  const userId = c.get('user').uid
  const user = await c.env.DB.prepare('SELECT display_name FROM users WHERE id = ?').bind(userId).first<{ display_name: string | null }>()
  const value = await settings(c.env.DB, userId)
  return c.json({
    displayName: user?.display_name ?? null,
    budgetSource: value?.budgetSource ?? 'none',
    macroGoals: {
      mode: value?.macroGoalMode ?? 'ratios',
      proteinG: value?.proteinGoalG ?? null,
      carbsG: value?.carbsGoalG ?? null,
      fatG: value?.fatGoalG ?? null,
      proteinRatio: value?.proteinRatio ?? 30,
      carbsRatio: value?.carbsRatio ?? 40,
      fatRatio: value?.fatRatio ?? 30,
    },
  })
})

routes.post('/profile', async (c) => {
  const body = await jsonBody(c)
  if (!body) return c.json({ error: INVALID_JSON }, 400)
  const userId = c.get('user').uid
  const now = new Date().toISOString()
  if (typeof body.displayName === 'string') {
    await c.env.DB.prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?').bind(body.displayName.trim().slice(0, 100), now, userId).run()
  }
  const current = (await settings(c.env.DB, userId)) ?? {}
  const goals = body.macroGoals && typeof body.macroGoals === 'object' ? (body.macroGoals as Record<string, unknown>) : {}
  const number = (value: unknown, fallback: number | null, max: number): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : fallback
  const data = allowedOnly({}, body)
  await c.env.DB.prepare(
    `INSERT INTO user_settings
      (user_id, budget_source, macro_goal_mode, protein_goal_g, carbs_goal_g, fat_goal_g, protein_ratio, carbs_ratio, fat_ratio, updated_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, json(?))
     ON CONFLICT(user_id) DO UPDATE SET
      budget_source=excluded.budget_source, macro_goal_mode=excluded.macro_goal_mode,
      protein_goal_g=excluded.protein_goal_g, carbs_goal_g=excluded.carbs_goal_g, fat_goal_g=excluded.fat_goal_g,
      protein_ratio=excluded.protein_ratio, carbs_ratio=excluded.carbs_ratio, fat_ratio=excluded.fat_ratio,
      updated_at=excluded.updated_at, data_json=json_patch(COALESCE(user_settings.data_json,'{}'),excluded.data_json)`,
  ).bind(
    userId,
    typeof body.budgetSource === 'string' ? body.budgetSource : current.budgetSource ?? null,
    normalizeMacroGoalMode(goals.mode, normalizeMacroGoalMode(current.macroGoalMode, 'ratios')),
    number(goals.proteinG, number(current.proteinGoalG, null, 1000), 1000),
    number(goals.carbsG, number(current.carbsGoalG, null, 1000), 1000),
    number(goals.fatG, number(current.fatGoalG, null, 1000), 1000),
    number(goals.proteinRatio, number(current.proteinRatio, 30, 100), 100),
    number(goals.carbsRatio, number(current.carbsRatio, 40, 100), 100),
    number(goals.fatRatio, number(current.fatRatio, 30, 100), 100),
    now,
    JSON.stringify(data),
  ).run()
  const timezone = await resolveTimezone(c.env.DB,userId,c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE)
  await refreshBudgetSnapshot(c.env.DB,userId,getLogicalDate(new Date().toISOString(),timezone))
  return c.json({ updated: true })
})

routes.get('/settings/steps', async (c) => {
  const value = await settings(c.env.DB, c.get('user').uid)
  if (!value || typeof value.dailySteps !== 'number') return c.json(null)
  const timezone = await resolveTimezone(c.env.DB, c.get('user').uid, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const date = getLogicalDate(new Date().toISOString(), timezone)
  const budget = await computeBudgetForDate(c.env.DB,c.get('user').uid,date)
  return c.json({
    steps: value.dailySteps,
    calories: stepsToCalories(value.dailySteps),
    budgetSource: budgetSourceFor(budget),
    todayBudget: budget.budget,
  })
})

routes.post('/settings/steps', async (c) => {
  const body = await jsonBody(c)
  if (!body) return c.json({ error: INVALID_JSON }, 400)
  if (typeof body.steps !== 'number' || !Number.isFinite(body.steps) || body.steps < 0 || body.steps > 200_000) {
    return c.json({ error: 'Steps must be between 0 and 200000' }, 400)
  }
  const steps = Math.round(body.steps)
  const calories = stepsToCalories(steps)
  const userId = c.get('user').uid
  await c.env.DB.prepare(
    `INSERT INTO user_settings (user_id, daily_steps, daily_step_calories, budget_source, updated_at, data_json)
     VALUES (?, ?, ?, 'steps', ?, '{}')
     ON CONFLICT(user_id) DO UPDATE SET daily_steps=excluded.daily_steps, daily_step_calories=excluded.daily_step_calories,
       budget_source='steps', updated_at=excluded.updated_at`,
  ).bind(userId, steps, calories, new Date().toISOString()).run()
  const timezone = await resolveTimezone(c.env.DB,userId,c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE)
  await refreshBudgetSnapshot(c.env.DB,userId,getLogicalDate(new Date().toISOString(),timezone))
  return c.json({ steps, calories })
})

routes.get('/settings', async (c) => {
  return jsonWithETag(c, (await settings(c.env.DB, c.get('user').uid)) ?? {})
})

routes.patch('/settings', async (c) => {
  const body = await jsonBody(c)
  if (!body) return c.json({ error: INVALID_JSON }, 400)
  const userId = c.get('user').uid
  const patch = allowedOnly({}, body)
  if (body.macroGoalMode !== undefined) patch.macroGoalMode = normalizeMacroGoalMode(body.macroGoalMode)
  // A bad timezone is a client error, not a reason to drop the stored one.
  if (body.timezone !== undefined) {
    const timezone = validTimezone(typeof body.timezone === 'string' ? body.timezone : null)
    if (!timezone) return c.json({ error: 'timezone must be a valid IANA timezone' }, 400)
    patch.timezone = timezone
  }
  const nullableNumber = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
  const columnMap: Record<string,string> = {
    dailySteps: 'daily_steps', budgetSource: 'budget_source', macroGoalMode: 'macro_goal_mode',
    proteinGoalG: 'protein_goal_g', carbsGoalG: 'carbs_goal_g', fatGoalG: 'fat_goal_g',
    proteinRatio: 'protein_ratio', carbsRatio: 'carbs_ratio', fatRatio: 'fat_ratio', timezone: 'timezone',
  }
  const numericKeys = new Set(['dailySteps','proteinGoalG','carbsGoalG','fatGoalG','proteinRatio','carbsRatio','fatRatio'])
  const assignments = ["data_json=json_patch(COALESCE(data_json,'{}'),json(?))", 'updated_at=?']
  const values: unknown[] = [JSON.stringify(patch),new Date().toISOString()]
  for (const [key,column] of Object.entries(columnMap)) {
    if (body[key] === undefined) continue
    assignments.push(`${column}=?`)
    values.push(numericKeys.has(key) ? nullableNumber(patch[key]) : patch[key] ?? null)
  }
  if (body.dailySteps !== undefined) {
    assignments.push('daily_step_calories=?')
    const steps = nullableNumber(patch.dailySteps)
    values.push(steps == null ? null : stepsToCalories(steps))
  }
  const statements = [
    c.env.DB.prepare("INSERT INTO user_settings (user_id,updated_at,data_json) VALUES (?,?,'{}') ON CONFLICT(user_id) DO NOTHING")
      .bind(userId,new Date().toISOString()),
    c.env.DB.prepare(`UPDATE user_settings SET ${assignments.join(',')} WHERE user_id=?`).bind(...values,userId),
  ]
  if (typeof patch.displayName === 'string') {
    statements.push(c.env.DB.prepare('UPDATE users SET display_name=?,updated_at=? WHERE id=?').bind(patch.displayName,new Date().toISOString(),userId))
  }
  await c.env.DB.batch(statements)
  const timezone = await resolveTimezone(c.env.DB,userId,c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE)
  await refreshBudgetSnapshot(c.env.DB,userId,getLogicalDate(new Date().toISOString(),timezone))
  return c.json((await settings(c.env.DB, userId)) ?? {})
})

// Budgets are looked up by the dates actually returned; an independent
// ORDER BY date DESC LIMIT could miss the rows these summaries need.
async function budgetsFor(db: D1Database, userId: string, dates: string[]): Promise<Map<string, {budget:number;source:string}>> {
  const budgets = new Map<string, {budget:number;source:string}>()
  for (let offset = 0; offset < dates.length; offset += 80) {
    const chunk = dates.slice(offset, offset + 80)
    const rows = await db
      .prepare(`SELECT date,budget,data_json FROM daily_budgets WHERE user_id = ? AND date IN (${chunk.map(() => '?').join(',')})`)
      .bind(userId, ...chunk)
      .all<{ date: string; budget: number; data_json: string }>()
    for (const row of rows.results) {
      const data = parseJson<{budgetSource?:string}>(row.data_json,{})
      budgets.set(row.date, { budget: row.budget, source: data.budgetSource ?? 'healthkit' })
    }
  }
  return budgets
}

// Day totals are aggregated from meals on read; budgets merge in from
// daily_budgets. There is no rollup table to drift.
routes.get('/daily-summaries', async (c) => {
  const limit = parseLimit(c.req.query('limit'), 30)
  const userId = c.get('user').uid
  const rows = await c.env.DB.prepare(
    `SELECT consumed_date date, SUM(calories) calories, SUM(protein_g) protein_g, SUM(carbs_g) carbs_g,
      SUM(fat_g) fat_g, SUM(fiber_g) fiber_g, COUNT(*) meal_count, MAX(COALESCE(updated_at, created_at)) updated_at
     FROM meals WHERE user_id = ? GROUP BY consumed_date ORDER BY consumed_date DESC LIMIT ?`,
  ).bind(userId, limit).all<Record<string, unknown>>()
  const budgetMap = await budgetsFor(c.env.DB, userId, rows.results.map((row) => String(row.date)))
  return jsonWithETag(c, rows.results.map((row) => ({
    id: `${userId}_${row.date}`, userId, date: row.date,
    calories: row.calories, proteinG: row.protein_g, carbsG: row.carbs_g, fatG: row.fat_g, fiberG: row.fiber_g,
    mealCount: row.meal_count,
    budget: budgetMap.get(String(row.date))?.budget ?? null,
    budgetSource: budgetMap.get(String(row.date))?.source ?? 'none',
    updatedAt: row.updated_at,
  })))
})

routes.get('/budget/today', async (c) => {
  const userId = c.get('user').uid
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const range = getDayRange(timezone)
  const date = range.date
  const computed = await computeBudgetForDate(c.env.DB,userId,date)
  return c.json({ ...computed, budgetSource: budgetSourceFor(computed) })
})

routes.get('/budgets', async (c) => {
  const limit = parseLimit(c.req.query('limit'), 120)
  const rows = await c.env.DB.prepare('SELECT date,budget,data_json FROM daily_budgets WHERE user_id=? ORDER BY date DESC LIMIT ?')
    .bind(c.get('user').uid, limit).all<{ date: string; budget: number; data_json: string }>()
  return jsonWithETag(c, rows.results.map((row) => ({
    date: row.date, budget: row.budget,
    budgetSource: parseJson<{budgetSource?:string}>(row.data_json,{}).budgetSource ?? 'healthkit',
  })))
})

export default routes
