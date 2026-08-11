import { Hono } from 'hono'
import type { AppBindings } from '../types'
import { computeBudget, stepsToCalories } from '../lib/calories'
import { getDayRange, getLogicalDate, resolveTimezone, validTimezone } from '../lib/time'
import { parseJson } from '../lib/db'
import { jsonWithETag } from '../lib/etag'

const routes = new Hono<AppBindings>()

function normalizeMacroGoalMode(value: unknown, fallback: string | null = null): string | null {
  if (value === 'ratio' || value === 'ratios') return 'ratios'
  if (value === 'grams' || value === 'none') return value
  return fallback
}

async function settings(db: D1Database, userId: string): Promise<Record<string, unknown> | null> {
  const row = await db.prepare('SELECT * FROM user_settings WHERE user_id = ?').bind(userId).first<Record<string, unknown>>()
  if (!row) return null
  return {
    ...parseJson<Record<string, unknown>>(row.data_json, {}),
    dailySteps: row.daily_steps,
    dailyStepCalories: row.daily_step_calories,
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
  const body = (await c.req.json()) as Record<string, unknown>
  const userId = c.get('user').uid
  const now = new Date().toISOString()
  if (typeof body.displayName === 'string') {
    await c.env.DB.prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?').bind(body.displayName.trim().slice(0, 100), now, userId).run()
  }
  const current = (await settings(c.env.DB, userId)) ?? {}
  const goals = body.macroGoals && typeof body.macroGoals === 'object' ? (body.macroGoals as Record<string, unknown>) : {}
  const number = (value: unknown, fallback: number | null, max: number): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : fallback
  const data = { ...current, ...body, macroGoals: undefined }
  await c.env.DB.prepare(
    `INSERT INTO user_settings
      (user_id, daily_steps, daily_step_calories, budget_source, macro_goal_mode, protein_goal_g, carbs_goal_g, fat_goal_g, protein_ratio, carbs_ratio, fat_ratio, updated_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
      budget_source=excluded.budget_source, macro_goal_mode=excluded.macro_goal_mode,
      protein_goal_g=excluded.protein_goal_g, carbs_goal_g=excluded.carbs_goal_g, fat_goal_g=excluded.fat_goal_g,
      protein_ratio=excluded.protein_ratio, carbs_ratio=excluded.carbs_ratio, fat_ratio=excluded.fat_ratio,
      updated_at=excluded.updated_at, data_json=excluded.data_json`,
  ).bind(
    userId,
    number(current.dailySteps, null, 200_000),
    number(current.dailyStepCalories, null, 20_000),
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
  return c.json({ updated: true })
})

routes.get('/settings/steps', async (c) => {
  const value = await settings(c.env.DB, c.get('user').uid)
  if (!value || typeof value.dailySteps !== 'number') return c.json(null)
  const timezone = await resolveTimezone(c.env.DB, c.get('user').uid, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const date = getLogicalDate(new Date().toISOString(), timezone)
  const budget = await c.env.DB.prepare('SELECT budget FROM daily_budgets WHERE user_id = ? AND date = ?')
    .bind(c.get('user').uid, date).first<{ budget: number }>()
  return c.json({
    steps: value.dailySteps,
    calories: value.dailyStepCalories ?? stepsToCalories(value.dailySteps),
    budgetSource: value.budgetSource ?? 'steps',
    todayBudget: budget?.budget ?? null,
  })
})

routes.post('/settings/steps', async (c) => {
  const body = (await c.req.json()) as { steps?: unknown }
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
  return c.json({ steps, calories })
})

routes.get('/settings', async (c) => {
  return jsonWithETag(c, (await settings(c.env.DB, c.get('user').uid)) ?? {})
})

routes.patch('/settings', async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>
  const userId = c.get('user').uid
  const current = (await settings(c.env.DB, userId)) ?? {}
  const allowed = new Set([
    'dailySteps','dailyStepCalories','budgetSource','macroGoalMode','proteinGoalG','carbsGoalG','fatGoalG',
    'proteinRatio','carbsRatio','fatRatio','timezone','displayName','hasSeenOnboarding','age','biologicalSex','heightCm',
    'latestBodyFatPct','latestLeanMassKg','latestWeightKg','bodyMetricsUpdatedAt','healthKitAuthorized','healthKitLastSyncAt',
  ])
  const merged = { ...current }
  for (const [key, value] of Object.entries(body)) if (allowed.has(key)) merged[key] = value
  merged.macroGoalMode = normalizeMacroGoalMode(merged.macroGoalMode)
  merged.timezone = validTimezone(typeof merged.timezone === 'string' ? merged.timezone : null)
  const nullableNumber = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
  await c.env.DB.prepare(
    `INSERT INTO user_settings (user_id,daily_steps,daily_step_calories,budget_source,macro_goal_mode,protein_goal_g,carbs_goal_g,fat_goal_g,protein_ratio,carbs_ratio,fat_ratio,timezone,updated_at,data_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET daily_steps=excluded.daily_steps,daily_step_calories=excluded.daily_step_calories,
      budget_source=excluded.budget_source,macro_goal_mode=excluded.macro_goal_mode,protein_goal_g=excluded.protein_goal_g,
      carbs_goal_g=excluded.carbs_goal_g,fat_goal_g=excluded.fat_goal_g,protein_ratio=excluded.protein_ratio,
      carbs_ratio=excluded.carbs_ratio,fat_ratio=excluded.fat_ratio,timezone=excluded.timezone,updated_at=excluded.updated_at,data_json=excluded.data_json`,
  ).bind(userId,nullableNumber(merged.dailySteps),nullableNumber(merged.dailyStepCalories),merged.budgetSource ?? null,merged.macroGoalMode ?? null,nullableNumber(merged.proteinGoalG),nullableNumber(merged.carbsGoalG),nullableNumber(merged.fatGoalG),nullableNumber(merged.proteinRatio),nullableNumber(merged.carbsRatio),nullableNumber(merged.fatRatio),merged.timezone,new Date().toISOString(),JSON.stringify(merged)).run()
  if (typeof merged.displayName === 'string') {
    await c.env.DB.prepare('UPDATE users SET display_name=?,updated_at=? WHERE id=?').bind(merged.displayName,new Date().toISOString(),userId).run()
  }
  return c.json(merged)
})

// Day totals are aggregated from meals on read; budgets merge in from
// daily_budgets. There is no rollup table to drift.
routes.get('/daily-summaries', async (c) => {
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') ?? 30)))
  const userId = c.get('user').uid
  const [rows, budgets] = await Promise.all([
    c.env.DB.prepare(
      `SELECT consumed_date date, SUM(calories) calories, SUM(protein_g) protein_g, SUM(carbs_g) carbs_g,
        SUM(fat_g) fat_g, SUM(fiber_g) fiber_g, COUNT(*) meal_count, MAX(COALESCE(updated_at, created_at)) updated_at
       FROM meals WHERE user_id = ? GROUP BY consumed_date ORDER BY consumed_date DESC LIMIT ?`,
    ).bind(userId, limit).all<Record<string, unknown>>(),
    c.env.DB.prepare('SELECT date, budget FROM daily_budgets WHERE user_id = ? ORDER BY date DESC LIMIT ?')
      .bind(userId, limit).all<{ date: string; budget: number }>(),
  ])
  const budgetMap = new Map(budgets.results.map((row) => [row.date, row.budget]))
  return jsonWithETag(c, rows.results.map((row) => ({
    id: `${userId}_${row.date}`, userId, date: row.date,
    calories: row.calories, proteinG: row.protein_g, carbsG: row.carbs_g, fatG: row.fat_g, fiberG: row.fiber_g,
    mealCount: row.meal_count,
    budget: budgetMap.get(String(row.date)) ?? 0,
    budgetSource: budgetMap.has(String(row.date)) ? 'healthkit' : 'none',
    updatedAt: row.updated_at,
  })))
})

routes.get('/budget/today', async (c) => {
  const userId = c.get('user').uid
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const range = getDayRange(timezone)
  const date = range.date
  const [daily, health, burns, value] = await Promise.all([
    c.env.DB.prepare('SELECT budget FROM daily_budgets WHERE user_id=? AND date=?').bind(userId, date).first<{ budget: number }>(),
    c.env.DB.prepare('SELECT steps, active_kcal FROM daily_health WHERE user_id=? AND date=?').bind(userId, date).first<{ steps: number | null; active_kcal: number | null }>(),
    c.env.DB.prepare('SELECT COALESCE(SUM(calories), 0) total FROM burns WHERE user_id=? AND created_at>=? AND created_at<?').bind(userId, range.start, range.end).first<{ total: number }>(),
    settings(c.env.DB, userId),
  ])
  if (daily) return c.json({ budget: daily.budget, budgetSource: 'healthkit' })
  const computed = computeBudget({ settings: value, steps: health?.steps ?? (value?.dailySteps as number | undefined) ?? null, activityCalories: health?.active_kcal ?? burns?.total ?? null })
  return c.json({ ...computed, budgetSource: computed.activitySource === 'none' ? 'none' : computed.activitySource })
})

routes.get('/budgets', async (c) => {
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') ?? 120)))
  const rows = await c.env.DB.prepare('SELECT date,budget FROM daily_budgets WHERE user_id=? ORDER BY date DESC LIMIT ?')
    .bind(c.get('user').uid, limit).all<{ date: string; budget: number }>()
  return jsonWithETag(c, rows.results)
})

export default routes
