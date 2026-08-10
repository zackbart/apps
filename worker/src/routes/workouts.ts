import { Hono } from 'hono'
import type { AppBindings } from '../types'
import { parseJson } from '../lib/db'

const routes = new Hono<AppBindings>()
const string = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback
const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null

routes.get('/planned-workouts', async (c) => {
  const from = c.req.query('from') ?? '0000-00-00'
  const to = c.req.query('to') ?? '9999-99-99'
  const rows = await c.env.DB.prepare('SELECT * FROM planned_workouts WHERE user_id=? AND date>=? AND date<=? ORDER BY date, created_at')
    .bind(c.get('user').uid, from, to).all<Record<string,unknown>>()
  return c.json(rows.results.map(plannedResponse))
})

routes.put('/planned-workouts/:id', async (c) => {
  const body = (await c.req.json()) as Record<string,unknown>
  const id = c.req.param('id') || crypto.randomUUID()
  const userId = c.get('user').uid
  const date = string(body.date)
  const type = string(body.type)
  const status = string(body.status, 'planned')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !type || !['planned','completed','skipped'].includes(status)) {
    return c.json({ error: 'Invalid workout' }, 400)
  }
  const owner = await c.env.DB.prepare('SELECT user_id FROM planned_workouts WHERE id=?').bind(id).first<{user_id:string}>()
  if (owner && owner.user_id !== userId) return c.json({ error: 'Workout not found' },404)
  await c.env.DB.prepare(
    `INSERT INTO planned_workouts (id,user_id,date,type,status,estimated_duration_min,note,planned_time,matched_burn_id,suggested_burn_id,strength_session_id,created_at,completed_at,data_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET date=excluded.date,type=excluded.type,status=excluded.status,estimated_duration_min=excluded.estimated_duration_min,
      note=excluded.note,planned_time=excluded.planned_time,matched_burn_id=excluded.matched_burn_id,suggested_burn_id=excluded.suggested_burn_id,
      strength_session_id=excluded.strength_session_id,completed_at=excluded.completed_at,data_json=excluded.data_json`,
  ).bind(id,userId,date,type,status,number(body.estimatedDurationMin),string(body.note)||null,string(body.plannedTime)||null,string(body.matchedBurnId)||null,string(body.suggestedBurnId)||null,string(body.strengthSessionId)||null,string(body.createdAt,new Date().toISOString()),string(body.completedAt)||null,JSON.stringify({...body,userId,id})).run()
  const row = await c.env.DB.prepare('SELECT * FROM planned_workouts WHERE id=? AND user_id=?').bind(id,userId).first<Record<string,unknown>>()
  return c.json(plannedResponse(row!))
})

routes.delete('/planned-workouts/:id', async (c) => {
  const result = await c.env.DB.prepare('DELETE FROM planned_workouts WHERE id=? AND user_id=?').bind(c.req.param('id'),c.get('user').uid).run()
  if (!result.meta.changes) return c.json({ error: 'Workout not found' }, 404)
  return c.json({ deleted: true })
})

routes.get('/strength-sessions', async (c) => {
  const limit = Math.min(5000,Math.max(1,Number(c.req.query('limit')??100)))
  const rows = await c.env.DB.prepare('SELECT * FROM strength_sessions WHERE user_id=? ORDER BY date DESC,created_at DESC LIMIT ?').bind(c.get('user').uid,limit).all<Record<string,unknown>>()
  return c.json(rows.results.map(strengthResponse))
})

routes.put('/strength-sessions/:id', async (c) => {
  const body = (await c.req.json()) as Record<string,unknown>
  const id = c.req.param('id') || crypto.randomUUID()
  const userId = c.get('user').uid
  const date = string(body.date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: 'Invalid session date' },400)
  const owner = await c.env.DB.prepare('SELECT user_id FROM strength_sessions WHERE id=?').bind(id).first<{user_id:string}>()
  if (owner && owner.user_id !== userId) return c.json({ error: 'Session not found' },404)
  await c.env.DB.prepare(
    `INSERT INTO strength_sessions (id,user_id,planned_workout_id,date,created_at,duration_minutes,total_volume_lb,apple_burn_id,data_json)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET planned_workout_id=excluded.planned_workout_id,date=excluded.date,duration_minutes=excluded.duration_minutes,
       total_volume_lb=excluded.total_volume_lb,apple_burn_id=excluded.apple_burn_id,data_json=excluded.data_json`,
  ).bind(id,userId,string(body.plannedWorkoutId)||null,date,string(body.createdAt,new Date().toISOString()),number(body.durationMinutes),number(body.totalVolumeLb)??0,string(body.appleBurnId)||null,JSON.stringify({...body,userId,id})).run()
  const row = await c.env.DB.prepare('SELECT * FROM strength_sessions WHERE id=? AND user_id=?').bind(id,userId).first<Record<string,unknown>>()
  return c.json(strengthResponse(row!))
})

function plannedResponse(row: Record<string,unknown>): Record<string,unknown> {
  return {...parseJson(row.data_json,{}),id:row.id,userId:row.user_id,date:row.date,type:row.type,status:row.status,estimatedDurationMin:row.estimated_duration_min,note:row.note,plannedTime:row.planned_time,matchedBurnId:row.matched_burn_id,suggestedBurnId:row.suggested_burn_id,strengthSessionId:row.strength_session_id,createdAt:row.created_at,completedAt:row.completed_at}
}

function strengthResponse(row: Record<string,unknown>): Record<string,unknown> {
  return {...parseJson(row.data_json,{}),id:row.id,userId:row.user_id,plannedWorkoutId:row.planned_workout_id,date:row.date,createdAt:row.created_at,durationMinutes:row.duration_minutes,totalVolumeLb:row.total_volume_lb,appleBurnId:row.apple_burn_id}
}

export default routes
