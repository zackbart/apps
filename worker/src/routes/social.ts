import { Hono } from 'hono'
import type { AppBindings } from '../types'
import { parseJson } from '../lib/db'
import { getDayRange, getLogicalDate, getTimezone } from '../lib/time'

const routes = new Hono<AppBindings>()
const MAX_MEMBERS = 30
const ALLOWED_EMOJIS = new Set(['❤️','🔥','😂','👀','💪','👏'])
const placeholders = (count: number) => Array.from({length:count},() => '?').join(',')
const isAdmin = (uids: string | undefined, uid: string) => (uids ?? '').split(',').map((value) => value.trim()).includes(uid)

type CrewRow = { id:string; name:string; created_by:string|null; created_at:string|null; data_json:string }
type UserRow = { id:string; display_name:string|null; photo_url:string|null }

async function membership(db: D1Database, userId: string): Promise<{crew_id:string}|null> {
  return db.prepare('SELECT crew_id FROM crew_memberships WHERE user_id=?').bind(userId).first<{crew_id:string}>()
}

async function crewMembers(db: D1Database, crewId: string): Promise<string[]> {
  const rows = await db.prepare('SELECT user_id FROM crew_memberships WHERE crew_id=? ORDER BY joined_at,id').bind(crewId).all<{user_id:string}>()
  return rows.results.map((row) => row.user_id)
}

async function users(db: D1Database, ids: string[]): Promise<Map<string,UserRow>> {
  if (ids.length === 0) return new Map()
  const rows = await db.prepare(`SELECT id,display_name,photo_url FROM users WHERE id IN (${placeholders(ids.length)})`).bind(...ids).all<UserRow>()
  return new Map(rows.results.map((row) => [row.id,row]))
}

routes.get('/crews', async (c) => {
  const crews = await c.env.DB.prepare('SELECT * FROM crews ORDER BY created_at LIMIT 50').all<CrewRow>()
  const result = []
  for (const crew of crews.results) {
    const members = await crewMembers(c.env.DB,crew.id)
    const profiles = await users(c.env.DB,members.slice(0,4))
    result.push({
      id:crew.id,
      name:crew.name,
      memberCount:members.length,
      memberPreview:members.slice(0,4).map((uid) => ({displayName:profiles.get(uid)?.display_name??null,photoURL:profiles.get(uid)?.photo_url??null})),
    })
  }
  return c.json(result)
})

routes.post('/crews', async (c) => {
  const userId = c.get('user').uid
  if (!isAdmin(c.env.ADMIN_UIDS,userId)) return c.json({error:'only an admin can create a crew'},403)
  const body = (await c.req.json()) as {name?:unknown}
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 50) return c.json({error:'name must be between 1 and 50 characters'},400)
  if (await membership(c.env.DB,userId)) return c.json({error:'already in a crew'},409)
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO crews (id,name,created_by,created_at,data_json) VALUES (?,?,?,?,?)').bind(id,name,userId,now,JSON.stringify({name,createdBy:userId,createdAt:now,members:[userId]})),
    c.env.DB.prepare('INSERT INTO crew_memberships (id,crew_id,user_id,role,joined_at,data_json) VALUES (?,?,?,?,?,?)').bind(userId,id,userId,'owner',now,JSON.stringify({crewId:id,userId,role:'owner',joinedAt:now})),
  ])
  return c.json({id,name,members:[userId],createdBy:userId,createdAt:now},201)
})

routes.post('/crews/:id/join', async (c) => {
  const userId = c.get('user').uid
  if (await membership(c.env.DB,userId)) return c.json({error:'already in a crew'},409)
  const crew = await c.env.DB.prepare('SELECT * FROM crews WHERE id=?').bind(c.req.param('id')).first<CrewRow>()
  if (!crew) return c.json({error:'crew not found'},404)
  const members = await crewMembers(c.env.DB,crew.id)
  if (members.length >= MAX_MEMBERS) return c.json({error:'crew is full'},409)
  const now = new Date().toISOString()
  const nextMembers = [...members,userId]
  const data = {...parseJson<Record<string,unknown>>(crew.data_json,{}),members:nextMembers}
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO crew_memberships (id,crew_id,user_id,role,joined_at,data_json) VALUES (?,?,?,?,?,?)').bind(userId,crew.id,userId,'member',now,JSON.stringify({crewId:crew.id,userId,role:'member',joinedAt:now})),
    c.env.DB.prepare('UPDATE crews SET data_json=? WHERE id=?').bind(JSON.stringify(data),crew.id),
  ])
  return c.json({ok:true})
})

routes.post('/crews/leave', async (c) => {
  const userId = c.get('user').uid
  const member = await membership(c.env.DB,userId)
  if (!member) return c.json({error:'not in a crew'},404)
  const crew = await c.env.DB.prepare('SELECT * FROM crews WHERE id=?').bind(member.crew_id).first<CrewRow>()
  const remaining = (await crewMembers(c.env.DB,member.crew_id)).filter((uid) => uid !== userId)
  const statements = [c.env.DB.prepare('DELETE FROM crew_memberships WHERE user_id=?').bind(userId)]
  if (remaining.length === 0) {
    statements.push(c.env.DB.prepare('DELETE FROM crews WHERE id=?').bind(member.crew_id))
  } else if (crew) {
    statements.push(c.env.DB.prepare('UPDATE crews SET data_json=? WHERE id=?').bind(JSON.stringify({...parseJson(crew.data_json,{}),members:remaining}),crew.id))
  }
  await c.env.DB.batch(statements)
  return c.json({ok:true})
})

routes.get('/crews/mine', async (c) => {
  const userId = c.get('user').uid
  const member = await membership(c.env.DB,userId)
  if (!member) return c.json({crew:null,isAdmin:isAdmin(c.env.ADMIN_UIDS,userId)})
  const crew = await c.env.DB.prepare('SELECT * FROM crews WHERE id=?').bind(member.crew_id).first<CrewRow>()
  if (!crew) return c.json({crew:null,isAdmin:isAdmin(c.env.ADMIN_UIDS,userId)})
  const memberIds = await crewMembers(c.env.DB,crew.id)
  const profiles = await users(c.env.DB,memberIds)
  const timezone = getTimezone(c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE)
  const range = getDayRange(timezone)
  const summaries = memberIds.length === 0 ? [] : (await c.env.DB.prepare(
    `SELECT user_id,calories,protein_g,carbs_g,fat_g,meal_count FROM daily_summaries WHERE date=? AND user_id IN (${placeholders(memberIds.length)})`,
  ).bind(range.date,...memberIds).all<Record<string,unknown>>()).results
  const burns = memberIds.length === 0 ? [] : (await c.env.DB.prepare(
    `SELECT user_id,COALESCE(SUM(calories),0) calories FROM burns WHERE created_at>=? AND created_at<? AND user_id IN (${placeholders(memberIds.length)}) GROUP BY user_id`,
  ).bind(range.start,range.end,...memberIds).all<{user_id:string;calories:number}>()).results
  const summaryMap = new Map(summaries.map((row) => [String(row.user_id),row]))
  const burnMap = new Map(burns.map((row) => [row.user_id,row.calories]))
  return c.json({
    crew:{id:crew.id,name:crew.name,members:memberIds.map((uid) => {
      const summary = summaryMap.get(uid)
      return {uid,displayName:profiles.get(uid)?.display_name??null,photoURL:profiles.get(uid)?.photo_url??null,today:{
        calories:Number(summary?.calories??0),proteinG:Number(summary?.protein_g??0),carbsG:Number(summary?.carbs_g??0),fatG:Number(summary?.fat_g??0),mealCount:Number(summary?.meal_count??0),burnedCalories:burnMap.get(uid)??0,
      }}
    })},
    isAdmin:isAdmin(c.env.ADMIN_UIDS,userId),
  })
})

routes.get('/crews/feed', async (c) => {
  const userId = c.get('user').uid
  const member = await membership(c.env.DB,userId)
  if (!member) return c.json([])
  const memberIds = await crewMembers(c.env.DB,member.crew_id)
  if (memberIds.length === 0) return c.json([])
  const range = getDayRange(getTimezone(c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE))
  const [mealRows,burnRows,profiles] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM meals WHERE created_at>=? AND created_at<? AND user_id IN (${placeholders(memberIds.length)})`).bind(range.start,range.end,...memberIds).all<Record<string,unknown>>(),
    c.env.DB.prepare(`SELECT * FROM burns WHERE created_at>=? AND created_at<? AND user_id IN (${placeholders(memberIds.length)})`).bind(range.start,range.end,...memberIds).all<Record<string,unknown>>(),
    users(c.env.DB,memberIds),
  ])
  const ids = [...mealRows.results,...burnRows.results].map((row) => String(row.id))
  const reactionRows = ids.length === 0 ? [] : (await c.env.DB.prepare(`SELECT target_id,user_id,emoji FROM reactions WHERE target_id IN (${placeholders(ids.length)})`).bind(...ids).all<{target_id:string;user_id:string;emoji:string}>()).results
  const reactions = new Map<string,Array<{uid:string;emoji:string}>>()
  for (const reaction of reactionRows) reactions.set(reaction.target_id,[...(reactions.get(reaction.target_id)??[]),{uid:reaction.user_id,emoji:reaction.emoji}])
  const common = (row: Record<string,unknown>) => ({id:String(row.id),uid:String(row.user_id),memberName:profiles.get(String(row.user_id))?.display_name??null,memberPhotoURL:profiles.get(String(row.user_id))?.photo_url??null,createdAt:String(row.created_at),reactions:reactions.get(String(row.id))??[]})
  return c.json([
    ...mealRows.results.map((row) => ({type:'meal',...common(row),name:row.name,calories:row.calories,proteinG:row.protein_g,carbsG:row.carbs_g,fatG:row.fat_g,mealType:row.meal_type,description:row.description,portionNotes:row.portion_notes})),
    ...burnRows.results.map((row) => ({type:'burn',...common(row),activityName:row.activity_name,calories:row.calories,durationMinutes:row.duration_minutes,source:row.source})),
  ].sort((a,b) => b.createdAt.localeCompare(a.createdAt)))
})

routes.get('/crews/members/:uid/profile', async (c) => {
  const caller = await membership(c.env.DB,c.get('user').uid)
  const target = await membership(c.env.DB,c.req.param('uid'))
  if (!caller || !target || caller.crew_id !== target.crew_id) return c.json({error:'member not found'},404)
  const uid = c.req.param('uid')
  const range = getDayRange(getTimezone(c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE))
  const [profile,summary,burnTotal,meals,burns] = await Promise.all([
    c.env.DB.prepare('SELECT id,display_name,photo_url FROM users WHERE id=?').bind(uid).first<UserRow>(),
    c.env.DB.prepare('SELECT * FROM daily_summaries WHERE user_id=? AND date=?').bind(uid,range.date).first<Record<string,unknown>>(),
    c.env.DB.prepare('SELECT COALESCE(SUM(calories),0) calories FROM burns WHERE user_id=? AND created_at>=? AND created_at<?').bind(uid,range.start,range.end).first<{calories:number}>(),
    c.env.DB.prepare('SELECT * FROM meals WHERE user_id=? ORDER BY created_at DESC LIMIT 30').bind(uid).all<Record<string,unknown>>(),
    c.env.DB.prepare('SELECT * FROM burns WHERE user_id=? ORDER BY created_at DESC LIMIT 30').bind(uid).all<Record<string,unknown>>(),
  ])
  return c.json({
    profile:{uid,displayName:profile?.display_name??null,photoURL:profile?.photo_url??null},
    today:{calories:Number(summary?.calories??0),proteinG:Number(summary?.protein_g??0),carbsG:Number(summary?.carbs_g??0),fatG:Number(summary?.fat_g??0),mealCount:Number(summary?.meal_count??0),burnedCalories:burnTotal?.calories??0},
    recentMeals:meals.results.map((row) => ({id:row.id,userId:row.user_id,createdAt:row.created_at,name:row.name,description:row.description,calories:row.calories,proteinG:row.protein_g,carbsG:row.carbs_g,fatG:row.fat_g,confidence:row.confidence,portionNotes:row.portion_notes,mealType:row.meal_type})),
    recentBurns:burns.results.map((row) => ({id:row.id,userId:row.user_id,source:row.source,activityName:row.activity_name,calories:row.calories,durationMinutes:row.duration_minutes,createdAt:row.created_at,externalId:row.external_id})),
  })
})

routes.post('/crews/reactions', async (c) => {
  const userId = c.get('user').uid
  const body = (await c.req.json()) as {targetType?:unknown;targetId?:unknown;emoji?:unknown}
  const targetType = body.targetType === 'meal' || body.targetType === 'burn' ? body.targetType : null
  const targetId = typeof body.targetId === 'string' ? body.targetId : ''
  const emoji = typeof body.emoji === 'string' ? body.emoji : ''
  if (!targetType || !targetId || !ALLOWED_EMOJIS.has(emoji)) return c.json({error:'invalid reaction'},400)
  const targetTable = targetType === 'meal' ? 'meals' : 'burns'
  const target = await c.env.DB.prepare(`SELECT user_id FROM ${targetTable} WHERE id=?`).bind(targetId).first<{user_id:string}>()
  const callerCrew = await membership(c.env.DB,userId)
  const targetCrew = target ? await membership(c.env.DB,target.user_id) : null
  if (!target || !callerCrew || !targetCrew || callerCrew.crew_id !== targetCrew.crew_id) return c.json({error:'target not found'},404)
  const existing = await c.env.DB.prepare('SELECT id FROM reactions WHERE user_id=? AND target_type=? AND target_id=? AND emoji=?').bind(userId,targetType,targetId,emoji).first<{id:string}>()
  if (existing) {
    await c.env.DB.prepare('DELETE FROM reactions WHERE id=? AND user_id=?').bind(existing.id,userId).run()
    return c.json({reacted:false,emoji})
  }
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await c.env.DB.prepare('INSERT INTO reactions (id,user_id,target_type,target_id,emoji,created_at,data_json) VALUES (?,?,?,?,?,?,?)').bind(id,userId,targetType,targetId,emoji,now,JSON.stringify({userId,targetType,targetId,emoji,createdAt:now})).run()
  return c.json({reacted:true,emoji})
})

type ChallengeData = {description?:string;criteria?:{type?:string;targetDays?:number;totalDays?:number;targetG?:number};createdAt?:string}
const challengeResponse = (row: {id:string;name:string;start_date:string|null;end_date:string|null;data_json:string}) => {
  const data = parseJson<ChallengeData>(row.data_json,{})
  return {id:row.id,name:row.name,description:data.description??'',criteria:{type:data.criteria?.type??'logging_streak',targetDays:data.criteria?.targetDays??1,...(data.criteria?.totalDays==null?{}:{totalDays:data.criteria.totalDays}),...(data.criteria?.targetG==null?{}:{targetG:data.criteria.targetG})},startDate:row.start_date??'',endDate:row.end_date??'',createdAt:data.createdAt??''}
}

routes.get('/challenges', async (c) => {
  const today = getLogicalDate(new Date().toISOString(),getTimezone(c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE))
  const rows = await c.env.DB.prepare('SELECT * FROM challenges WHERE end_date>=? ORDER BY end_date,start_date').bind(today).all<{id:string;name:string;start_date:string|null;end_date:string|null;data_json:string}>()
  const result = []
  for (const row of rows.results) {
    const participant = await c.env.DB.prepare('SELECT completed,data_json FROM challenge_participants WHERE challenge_id=? AND user_id=?').bind(row.id,c.get('user').uid).first<{completed:number;data_json:string}>()
    result.push({...challengeResponse(row),joined:!!participant,completed:participant?.completed===1})
  }
  return c.json(result)
})

routes.post('/challenges/:id/join', async (c) => {
  const id = c.req.param('id')
  const userId = c.get('user').uid
  const challenge = await c.env.DB.prepare('SELECT end_date FROM challenges WHERE id=?').bind(id).first<{end_date:string|null}>()
  if (!challenge) return c.json({error:'Challenge not found'},404)
  const today = getLogicalDate(new Date().toISOString(),getTimezone(c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE))
  if ((challenge.end_date??'') < today) return c.json({error:'Challenge has ended'},400)
  const existing = await c.env.DB.prepare('SELECT id FROM challenge_participants WHERE challenge_id=? AND user_id=?').bind(id,userId).first<{id:string}>()
  if (existing) return c.json({ok:true,alreadyJoined:true})
  const joinedAt = new Date().toISOString()
  const participantId = `${id}_${userId}`
  await c.env.DB.prepare('INSERT INTO challenge_participants (id,challenge_id,user_id,completed,data_json) VALUES (?,?,?,?,?)').bind(participantId,id,userId,0,JSON.stringify({challengeId:id,userId,joinedAt,completed:false,completedAt:null})).run()
  return c.json({ok:true,alreadyJoined:false})
})

routes.get('/challenges/:id/progress', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM challenges WHERE id=?').bind(c.req.param('id')).first<{id:string;name:string;start_date:string|null;end_date:string|null;data_json:string}>()
  if (!row) return c.json({error:'Challenge not found'},404)
  const challenge = challengeResponse(row)
  const userId = c.get('user').uid
  const participant = await c.env.DB.prepare('SELECT id,completed,data_json FROM challenge_participants WHERE challenge_id=? AND user_id=?').bind(row.id,userId).first<{id:string;completed:number;data_json:string}>()
  if (!participant) return c.json({challenge,joined:false,joinedAt:null,completed:false,completedAt:null,progress:null})
  const participantData = parseJson<{joinedAt?:string;completedAt?:string|null}>(participant.data_json,{})
  const today = getLogicalDate(new Date().toISOString(),getTimezone(c.req.header('x-timezone'),c.env.DEFAULT_TIMEZONE))
  if (challenge.startDate > today) return c.json({challenge,joined:true,joinedAt:participantData.joinedAt??null,completed:false,completedAt:null,progress:{qualifyingDays:0,targetDays:challenge.criteria.targetDays,totalDays:challenge.criteria.totalDays??0,daysElapsed:0,details:[]}})
  const effectiveEnd = challenge.endDate < today ? challenge.endDate : today
  const summaries = await c.env.DB.prepare('SELECT date,meal_count,protein_g FROM daily_summaries WHERE user_id=? AND date>=? AND date<=?').bind(userId,challenge.startDate,effectiveEnd).all<{date:string;meal_count:number;protein_g:number}>()
  const summaryMap = new Map(summaries.results.map((summary) => [summary.date,summary]))
  const dates: string[] = []
  for (let cursor=new Date(`${challenge.startDate}T12:00:00Z`),end=new Date(`${effectiveEnd}T12:00:00Z`);cursor<=end;cursor.setUTCDate(cursor.getUTCDate()+1)) dates.push(cursor.toISOString().slice(0,10))
  const details = dates.map((date) => ({date,met:challenge.criteria.type==='protein_target' ? (summaryMap.get(date)?.protein_g??0)>=(challenge.criteria.targetG??0) : (summaryMap.get(date)?.meal_count??0)>0}))
  const qualifyingDays = details.filter((detail) => detail.met).length
  const completed = qualifyingDays >= challenge.criteria.targetDays
  let completedAt = participantData.completedAt??null
  if (completed && participant.completed !== 1) {
    completedAt = new Date().toISOString()
    await c.env.DB.prepare('UPDATE challenge_participants SET completed=1,data_json=? WHERE id=? AND user_id=?').bind(JSON.stringify({...participantData,challengeId:row.id,userId,completed:true,completedAt}),participant.id,userId).run()
  }
  return c.json({challenge,joined:true,joinedAt:participantData.joinedAt??null,completed,completedAt:completed?completedAt:null,progress:{qualifyingDays,targetDays:challenge.criteria.targetDays,totalDays:challenge.criteria.totalDays??dates.length,daysElapsed:dates.length,details}})
})

export default routes
