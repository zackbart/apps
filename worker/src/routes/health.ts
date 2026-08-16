import { Hono } from 'hono'
import type { AppBindings } from '../types'
import { getDayRange, resolveTimezone } from '../lib/time'
import { parseJson } from '../lib/db'
import { jsonWithETag } from '../lib/etag'
import { healthSyncSchema } from '../lib/health-sync'
import { budgetSourceFor, computeBudget } from '../lib/calories'
import { INVALID_JSON, jsonBody, parseLimit } from '../lib/http'

const routes = new Hono<AppBindings>()

routes.post('/health/sync', async (c) => {
  const body = await jsonBody(c)
  if (!body) return c.json({ error: INVALID_JSON }, 400)
  const parsed = healthSyncSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid Health sync payload' }, 400)
  }
  const userId = c.get('user').uid
  const statements: D1PreparedStatement[] = []
  const serverNow = new Date().toISOString()

  const dates = parsed.data.dailyHealth.map((item) => item.date)
  const existingHealth = new Map<string, { active_kcal: number | null; steps: number | null }>()
  if (dates.length > 0) {
    const rows = await c.env.DB.prepare(
      `SELECT date,active_kcal,steps FROM daily_health WHERE user_id=? AND date IN (${dates.map(() => '?').join(',')})`,
    ).bind(userId,...dates).all<{date:string;active_kcal:number|null;steps:number|null}>()
    for (const row of rows.results) existingHealth.set(row.date,row)
  }

  const currentRow = await c.env.DB.prepare('SELECT data_json FROM user_settings WHERE user_id=?').bind(userId).first<{data_json:string}>()
  const currentSettings = parseJson<Record<string,unknown>>(currentRow?.data_json,{})
  const profile = parsed.data.profile
  const profilePatch: Record<string,unknown> = {}
  if (profile.weightKg !== undefined) profilePatch.latestWeightKg = profile.weightKg
  if (profile.heightCm !== undefined) profilePatch.heightCm = profile.heightCm
  if (profile.age !== undefined) profilePatch.age = profile.age
  if (profile.biologicalSex !== undefined) profilePatch.biologicalSex = profile.biologicalSex
  if (Object.keys(profilePatch).length > 0) profilePatch.bodyMetricsUpdatedAt = new Date(profile.updatedAt).toISOString()
  const budgetSettings = { ...currentSettings, ...profilePatch }

  for (const item of parsed.data.dailyHealth) {
    const updatedAt = new Date(item.updatedAt).toISOString()
    const existing = existingHealth.get(item.date)
    const activeKcal = item.activeKcal ?? existing?.active_kcal ?? null
    const steps = item.steps ?? existing?.steps ?? null
    const stored = {
      date: item.date,
      activeKcal,
      steps,
      updatedAt,
    }
    statements.push(c.env.DB.prepare(
      `INSERT INTO daily_health (user_id,date,active_kcal,steps,updated_at,data_json)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(user_id,date) DO UPDATE SET basal_kcal=NULL,
        active_kcal=COALESCE(excluded.active_kcal,daily_health.active_kcal),steps=COALESCE(excluded.steps,daily_health.steps),
        updated_at=excluded.updated_at,data_json=excluded.data_json`,
    ).bind(userId,item.date,item.activeKcal ?? null,item.steps ?? null,updatedAt,JSON.stringify(stored)))

    const computed = computeBudget({ settings: budgetSettings, activityCalories: activeKcal, steps })
    if (computed.budget == null) {
      statements.push(c.env.DB.prepare('DELETE FROM daily_budgets WHERE user_id=? AND date=?').bind(userId,item.date))
    } else {
      const budgetSource = budgetSourceFor(computed)
      statements.push(c.env.DB.prepare(
        `INSERT INTO daily_budgets (user_id,date,budget,updated_at,data_json) VALUES (?,?,?,?,?)
         ON CONFLICT(user_id,date) DO UPDATE SET budget=excluded.budget,updated_at=excluded.updated_at,data_json=excluded.data_json`,
      ).bind(userId,item.date,computed.budget,serverNow,JSON.stringify({ ...computed, budgetSource })))
    }
  }

  if (Object.keys(profilePatch).length > 0) {
    statements.push(c.env.DB.prepare(
      `INSERT INTO user_settings (user_id,updated_at,data_json) VALUES (?,?,json(?))
       ON CONFLICT(user_id) DO UPDATE SET updated_at=excluded.updated_at,
        data_json=json_patch(COALESCE(user_settings.data_json,'{}'),excluded.data_json)`,
    ).bind(userId,serverNow,JSON.stringify(profilePatch)))
  }

  await c.env.DB.batch(statements)
  return c.json({ synced: parsed.data.dailyHealth.length + (Object.keys(profilePatch).length > 0 ? 1 : 0) })
})

routes.delete('/health', async (c) => {
  const userId = c.get('user').uid
  const value = await c.env.DB.prepare('SELECT data_json FROM user_settings WHERE user_id=?').bind(userId).first<{data_json:string}>()
  const settings = parseJson<Record<string,unknown>>(value?.data_json,{})
  for (const key of ['latestWeightKg','latestBodyFatPct','latestLeanMassKg','heightCm','age','biologicalSex','bodyMetricsUpdatedAt','healthKitAuthorized','healthSyncEnabled','healthKitLastSyncAt']) delete settings[key]
  settings.budgetSource = 'manual'
  const now = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM daily_health WHERE user_id=?').bind(userId),
    c.env.DB.prepare('DELETE FROM daily_budgets WHERE user_id=?').bind(userId),
    c.env.DB.prepare("DELETE FROM burns WHERE user_id=? AND source='healthkit'").bind(userId),
    c.env.DB.prepare("DELETE FROM body_metrics WHERE user_id=? AND source='healthkit'").bind(userId),
    // Upsert: a user who never wrote settings still gets budget_source='manual'.
    c.env.DB.prepare(
      `INSERT INTO user_settings (user_id,budget_source,updated_at,data_json) VALUES (?,'manual',?,?)
       ON CONFLICT(user_id) DO UPDATE SET budget_source='manual',data_json=excluded.data_json,updated_at=excluded.updated_at`,
    ).bind(userId,now,JSON.stringify(settings)),
  ])
  return c.json({ disconnected: true })
})

routes.get('/burns', async (c) => {
  const limit = parseLimit(c.req.query('limit'), 100)
  const rows = await c.env.DB.prepare('SELECT * FROM burns WHERE user_id=? ORDER BY created_at DESC LIMIT ?').bind(c.get('user').uid,limit).all<Record<string,unknown>>()
  return jsonWithETag(c, rows.results.map(burnResponse))
})

routes.get('/burns/today', async (c) => {
  const range = getDayRange(await resolveTimezone(c.env.DB, c.get('user').uid, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  const row = await c.env.DB.prepare('SELECT COALESCE(SUM(calories),0) calories,COUNT(*) burn_count FROM burns WHERE user_id=? AND created_at>=? AND created_at<?').bind(c.get('user').uid,range.start,range.end).first<{calories:number;burn_count:number}>()
  const budget = await c.env.DB.prepare('SELECT budget,data_json FROM daily_budgets WHERE user_id=? AND date=?').bind(c.get('user').uid,range.date).first<{budget:number;data_json:string}>()
  const budgetData = parseJson<{budgetSource?:string}>(budget?.data_json,{})
  return c.json({ calories: row?.calories ?? 0, burnCount: row?.burn_count ?? 0, budget: budget?.budget ?? null, budgetSource: budget ? budgetData.budgetSource ?? 'healthkit' : 'none' })
})

routes.get('/daily', async (c) => {
  const limit = parseLimit(c.req.query('limit'), 30)
  const rows = await c.env.DB.prepare('SELECT * FROM daily_health WHERE user_id=? ORDER BY date DESC LIMIT ?').bind(c.get('user').uid,limit).all<Record<string,unknown>>()
  return c.json(rows.results.map((row) => ({ ...parseJson(row.data_json, {}), id: `${row.user_id}_${row.date}`, userId: row.user_id, date: row.date })))
})

routes.get('/body-metrics', async (c) => {
  const limit = parseLimit(c.req.query('limit'), 100)
  const rows = await c.env.DB.prepare('SELECT * FROM body_metrics WHERE user_id=? ORDER BY measured_at DESC LIMIT ?').bind(c.get('user').uid,limit).all<Record<string,unknown>>()
  return c.json(rows.results.map((row) => ({ ...parseJson(row.data_json, {}), id: row.id, userId: row.user_id, type: row.type, value: row.value, unit: row.unit, measuredAt: row.measured_at, source: row.source, externalId: row.external_id })))
})

function burnResponse(row: Record<string,unknown>): Record<string,unknown> {
  return { ...parseJson(row.data_json, {}), id: row.id,userId:row.user_id,source:row.source,activityName:row.activity_name,calories:row.calories,durationMinutes:row.duration_minutes,durationSec:row.duration_sec,createdAt:row.created_at,externalId:row.external_id,distanceMeters:row.distance_meters,elevationGainMeters:row.elevation_gain_meters,avgHeartRate:row.avg_heart_rate,maxHeartRate:row.max_heart_rate,activeKcal:row.active_kcal,totalKcal:row.total_kcal,avgCadenceSpm:row.avg_cadence_spm }
}

export default routes
