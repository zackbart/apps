import { Hono } from 'hono'
import type { AppBindings } from '../types'
import { getDayRange, getLogicalDate, getTimezone } from '../lib/time'
import { parseJson } from '../lib/db'

const routes = new Hono<AppBindings>()
const text = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null

routes.post('/health/sync', async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>
  const userId = c.get('user').uid
  const statements: D1PreparedStatement[] = []
  const now = new Date().toISOString()

  for (const raw of Array.isArray(body.burns) ? body.burns : []) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const id = text(item.id) || crypto.randomUUID()
    const createdAt = text(item.createdAt, now)
    const externalId = text(item.externalId) || null
    statements.push(c.env.DB.prepare(
      `INSERT INTO burns (id,user_id,source,activity_name,calories,duration_minutes,duration_sec,created_at,external_id,distance_meters,elevation_gain_meters,avg_heart_rate,max_heart_rate,active_kcal,total_kcal,avg_cadence_spm,data_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id,external_id) WHERE external_id IS NOT NULL DO UPDATE SET calories=excluded.calories,duration_minutes=excluded.duration_minutes,duration_sec=excluded.duration_sec,
        activity_name=excluded.activity_name,created_at=excluded.created_at,distance_meters=excluded.distance_meters,elevation_gain_meters=excluded.elevation_gain_meters,
        avg_heart_rate=excluded.avg_heart_rate,max_heart_rate=excluded.max_heart_rate,active_kcal=excluded.active_kcal,total_kcal=excluded.total_kcal,
        avg_cadence_spm=excluded.avg_cadence_spm,data_json=excluded.data_json`,
    ).bind(id,userId,text(item.source,'healthkit'),text(item.activityName,'Activity'),Math.max(0,Math.round(number(item.calories) ?? 0)),number(item.durationMinutes),number(item.durationSec),createdAt,externalId,number(item.distanceMeters),number(item.elevationGainMeters),number(item.avgHeartRate),number(item.maxHeartRate),number(item.activeKcal),number(item.totalKcal),number(item.avgCadenceSpm),JSON.stringify(item)))
  }

  for (const raw of Array.isArray(body.dailyHealth) ? body.dailyHealth : []) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const date = text(item.date)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    statements.push(c.env.DB.prepare(
      `INSERT INTO daily_health (user_id,date,basal_kcal,active_kcal,steps,exercise_minutes,stand_hours,distance_meters,flights_climbed,sleep_minutes,deep_sleep_minutes,rem_sleep_minutes,awake_minutes,resting_heart_rate,heart_rate_variability_ms,vo2_max,updated_at,data_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id,date) DO UPDATE SET basal_kcal=excluded.basal_kcal,active_kcal=excluded.active_kcal,steps=excluded.steps,
        exercise_minutes=excluded.exercise_minutes,stand_hours=excluded.stand_hours,distance_meters=excluded.distance_meters,flights_climbed=excluded.flights_climbed,
        sleep_minutes=excluded.sleep_minutes,deep_sleep_minutes=excluded.deep_sleep_minutes,rem_sleep_minutes=excluded.rem_sleep_minutes,awake_minutes=excluded.awake_minutes,
        resting_heart_rate=excluded.resting_heart_rate,heart_rate_variability_ms=excluded.heart_rate_variability_ms,vo2_max=excluded.vo2_max,
        updated_at=excluded.updated_at,data_json=excluded.data_json`,
    ).bind(userId,date,number(item.basalKcal),number(item.activeKcal),number(item.steps),number(item.exerciseMinutes),number(item.standHours),number(item.distanceMeters),number(item.flightsClimbed),number(item.sleepMinutes),number(item.deepSleepMinutes),number(item.remSleepMinutes),number(item.awakeMinutes),number(item.restingHeartRate),number(item.heartRateVariabilityMs),number(item.vo2Max),text(item.updatedAt,now),JSON.stringify(item)))
  }

  for (const raw of Array.isArray(body.bodyMetrics) ? body.bodyMetrics : []) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const id = text(item.id) || crypto.randomUUID()
    statements.push(c.env.DB.prepare(
      `INSERT INTO body_metrics (id,user_id,type,value,unit,measured_at,source,external_id,data_json) VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id,external_id) WHERE external_id IS NOT NULL DO UPDATE SET value=excluded.value,unit=excluded.unit,measured_at=excluded.measured_at,source=excluded.source,data_json=excluded.data_json`,
    ).bind(id,userId,text(item.type,'unknown'),number(item.value) ?? 0,text(item.unit),text(item.measuredAt,now),text(item.source,'healthkit'),text(item.externalId) || null,JSON.stringify(item)))
  }

  for (const raw of Array.isArray(body.dailyBudgets) ? body.dailyBudgets : []) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const date = text(item.date)
    const budget = number(item.budget)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || budget == null) continue
    statements.push(c.env.DB.prepare(
      `INSERT INTO daily_budgets (user_id,date,budget,updated_at,data_json) VALUES (?,?,?,?,?)
       ON CONFLICT(user_id,date) DO UPDATE SET budget=excluded.budget,updated_at=excluded.updated_at,data_json=excluded.data_json`,
    ).bind(userId,date,Math.round(budget),text(item.updatedAt,now),JSON.stringify(item)))
  }

  if (statements.length > 500) return c.json({ error: 'Sync batch is too large' }, 400)
  if (statements.length > 0) await c.env.DB.batch(statements)

  const timezone = getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  for (const raw of Array.isArray(body.burns) ? body.burns : []) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const externalId = text(item.externalId)
    if (!externalId) continue
    const burn = await c.env.DB.prepare('SELECT id,activity_name,created_at,duration_minutes FROM burns WHERE user_id=? AND external_id=?')
      .bind(userId,externalId).first<{id:string;activity_name:string;created_at:string;duration_minutes:number|null}>()
    if (burn) await attachWorkoutMatches(c.env.DB,userId,burn,timezone)
  }
  return c.json({ synced: statements.length })
})

routes.delete('/health', async (c) => {
  const userId = c.get('user').uid
  const value = await c.env.DB.prepare('SELECT data_json FROM user_settings WHERE user_id=?').bind(userId).first<{data_json:string}>()
  const settings = parseJson<Record<string,unknown>>(value?.data_json,{})
  for (const key of ['latestWeightKg','latestBodyFatPct','latestLeanMassKg','heightCm','age','biologicalSex','bodyMetricsUpdatedAt','healthKitAuthorized','healthKitLastSyncAt']) delete settings[key]
  settings.budgetSource = 'manual'
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM burns WHERE user_id=? AND source='healthkit'").bind(userId),
    c.env.DB.prepare("DELETE FROM body_metrics WHERE user_id=? AND source='healthkit'").bind(userId),
    c.env.DB.prepare("UPDATE user_settings SET budget_source='manual',data_json=?,updated_at=? WHERE user_id=?").bind(JSON.stringify(settings),new Date().toISOString(),userId),
  ])
  return c.json({ disconnected: true })
})

routes.get('/burns', async (c) => {
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') ?? 100)))
  const rows = await c.env.DB.prepare('SELECT * FROM burns WHERE user_id=? ORDER BY created_at DESC LIMIT ?').bind(c.get('user').uid,limit).all<Record<string,unknown>>()
  return c.json(rows.results.map(burnResponse))
})

routes.get('/burns/today', async (c) => {
  const range = getDayRange(getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  const row = await c.env.DB.prepare('SELECT COALESCE(SUM(calories),0) calories,COUNT(*) burn_count FROM burns WHERE user_id=? AND created_at>=? AND created_at<?').bind(c.get('user').uid,range.start,range.end).first<{calories:number;burn_count:number}>()
  const budget = await c.env.DB.prepare('SELECT budget FROM daily_budgets WHERE user_id=? AND date=?').bind(c.get('user').uid,range.date).first<{budget:number}>()
  return c.json({ calories: row?.calories ?? 0, burnCount: row?.burn_count ?? 0, budget: budget?.budget ?? null, budgetSource: budget ? 'healthkit' : 'none' })
})

routes.get('/daily', async (c) => {
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') ?? 30)))
  const rows = await c.env.DB.prepare('SELECT * FROM daily_health WHERE user_id=? ORDER BY date DESC LIMIT ?').bind(c.get('user').uid,limit).all<Record<string,unknown>>()
  return c.json(rows.results.map((row) => ({ ...parseJson(row.data_json, {}), id: `${row.user_id}_${row.date}`, userId: row.user_id, date: row.date })))
})

routes.get('/body-metrics', async (c) => {
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') ?? 100)))
  const rows = await c.env.DB.prepare('SELECT * FROM body_metrics WHERE user_id=? ORDER BY measured_at DESC LIMIT ?').bind(c.get('user').uid,limit).all<Record<string,unknown>>()
  return c.json(rows.results.map((row) => ({ ...parseJson(row.data_json, {}), id: row.id, userId: row.user_id, type: row.type, value: row.value, unit: row.unit, measuredAt: row.measured_at, source: row.source, externalId: row.external_id })))
})

function burnResponse(row: Record<string,unknown>): Record<string,unknown> {
  return { ...parseJson(row.data_json, {}), id: row.id,userId:row.user_id,source:row.source,activityName:row.activity_name,calories:row.calories,durationMinutes:row.duration_minutes,durationSec:row.duration_sec,createdAt:row.created_at,externalId:row.external_id,distanceMeters:row.distance_meters,elevationGainMeters:row.elevation_gain_meters,avgHeartRate:row.avg_heart_rate,maxHeartRate:row.max_heart_rate,activeKcal:row.active_kcal,totalKcal:row.total_kcal,avgCadenceSpm:row.avg_cadence_spm }
}

const workoutType = (name: string): string | null => ({
  Running:'run',Walking:'walk',Hiking:'hike',Cycling:'cycle',Swimming:'swim',
  'Strength Training':'strength',HIIT:'hiit',Yoga:'yoga',Pilates:'pilates',Rowing:'rowing',Elliptical:'elliptical',Dance:'dance',
}[name] ?? null)

async function attachWorkoutMatches(
  db: D1Database,
  userId: string,
  burn: {id:string;activity_name:string;created_at:string;duration_minutes:number|null},
  timezone: string,
): Promise<void> {
  const type = workoutType(burn.activity_name)
  if (type) {
    const date = getLogicalDate(burn.created_at,timezone)
    const plans = await db.prepare(
      `SELECT id,planned_time,estimated_duration_min FROM planned_workouts
       WHERE user_id=? AND date=? AND type=? AND status='planned'
        AND COALESCE(matched_burn_id,'')='' AND COALESCE(suggested_burn_id,'')=''`,
    ).bind(userId,date,type).all<{id:string;planned_time:string|null;estimated_duration_min:number|null}>()
    if (plans.results.length > 0) {
      const localTime = new Intl.DateTimeFormat('en-US',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(burn.created_at))
      const [hour,minute] = localTime.split(':').map(Number)
      const actualMinute = (hour ?? 0)*60+(minute ?? 0)
      const timed = plans.results.flatMap((plan) => {
        const match = plan.planned_time?.match(/^(\d{2}):(\d{2})$/)
        if (!match) return []
        const plannedMinute = Number(match[1])*60+Number(match[2])
        const raw = Math.abs(plannedMinute-actualMinute)
        return [{plan,distance:Math.min(raw,1440-raw)}]
      })
      const chosen = timed.length > 0
        ? timed.sort((a,b) => a.distance-b.distance)[0]?.plan
        : plans.results.sort((a,b) => Math.abs((a.estimated_duration_min??0)-(burn.duration_minutes??0))-Math.abs((b.estimated_duration_min??0)-(burn.duration_minutes??0)))[0]
      if (chosen) await db.prepare('UPDATE planned_workouts SET suggested_burn_id=? WHERE id=? AND user_id=?').bind(burn.id,chosen.id,userId).run()
    }
  }
  if (burn.activity_name === 'Strength Training') {
    const session = await db.prepare(
      `SELECT id FROM strength_sessions WHERE user_id=? AND COALESCE(apple_burn_id,'')=''
       AND ABS((julianday(created_at)-julianday(?))*86400)<=14400 ORDER BY ABS(julianday(created_at)-julianday(?)) LIMIT 1`,
    ).bind(userId,burn.created_at,burn.created_at).first<{id:string}>()
    if (session) await db.prepare('UPDATE strength_sessions SET apple_burn_id=? WHERE id=? AND user_id=?').bind(burn.id,session.id,userId).run()
  }
}

export default routes
