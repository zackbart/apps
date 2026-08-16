import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

type Document = { id: string; data: Record<string, unknown> }
type Export = { exportedAt: string; collections: Record<string, Document[]> }
const here = dirname(fileURLToPath(import.meta.url))
const source = resolve(here, '../.data/firestore-export.json')
const destination = resolve(here, '../.data/d1-import.sql')
const payload = JSON.parse(await readFile(source, 'utf8')) as Export
const statements: string[] = []
const q = (value: unknown): string => value == null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`
const n = (value: unknown, fallback = 0): string => typeof value === 'number' && Number.isFinite(value) ? String(value) : String(fallback)
const i = (value: unknown, fallback = 0): string => String(Math.round(typeof value === 'number' && Number.isFinite(value) ? value : fallback))
const b = (value: unknown): string => value === true ? '1' : '0'
const json = (value: unknown): string => q(JSON.stringify(value ?? {}))
const docs = (name: string): Document[] => payload.collections[name] ?? []

const userIds = new Set<string>(docs('users').map((doc) => doc.id))
for (const document of docs('user_settings')) userIds.add(document.id)
for (const collection of Object.values(payload.collections)) {
  for (const { data } of collection) if (typeof data.userId === 'string') userIds.add(data.userId)
}
for (const id of userIds) {
  const sourceUser = docs('users').find((doc) => doc.id === id)?.data ?? {}
  statements.push(`INSERT OR REPLACE INTO users (id,display_name,photo_url,email,created_at,updated_at,data_json) VALUES (${q(id)},${q(sourceUser.displayName)},${q(sourceUser.photoURL)},${q(sourceUser.email)},${q(sourceUser.createdAt)},${q(sourceUser.updatedAt)},${json(sourceUser)});`)
}

for (const [collectionName, collection] of Object.entries(payload.collections)) {
  for (const document of collection) {
    const userId = typeof document.data.userId === 'string' ? document.data.userId : null
    statements.push(`INSERT OR REPLACE INTO legacy_documents (collection_name,document_id,user_id,data_json,imported_at) VALUES (${q(collectionName)},${q(document.id)},${q(userId)},${json(document.data)},${q(payload.exportedAt)});`)
  }
}

for (const { id, data } of docs('user_settings')) {
  statements.push(`INSERT OR REPLACE INTO user_settings (user_id,daily_steps,daily_step_calories,budget_source,macro_goal_mode,protein_goal_g,carbs_goal_g,fat_goal_g,protein_ratio,carbs_ratio,fat_ratio,updated_at,data_json) VALUES (${q(id)},${data.dailySteps == null ? 'NULL' : i(data.dailySteps)},${data.dailyStepCalories == null ? 'NULL' : i(data.dailyStepCalories)},${q(data.budgetSource)},${q(data.macroGoalMode)},${data.proteinGoalG == null ? 'NULL' : i(data.proteinGoalG)},${data.carbsGoalG == null ? 'NULL' : i(data.carbsGoalG)},${data.fatGoalG == null ? 'NULL' : i(data.fatGoalG)},${data.proteinRatio == null ? 'NULL' : i(data.proteinRatio)},${data.carbsRatio == null ? 'NULL' : i(data.carbsRatio)},${data.fatRatio == null ? 'NULL' : i(data.fatRatio)},${q(data.bodyMetricsUpdatedAt)},${json(data)});`)
}

for (const { id, data } of docs('meals')) {
  const confidence = ['low','medium','high'].includes(String(data.confidence)) ? data.confidence : 'medium'
  statements.push(`INSERT OR REPLACE INTO meals (id,user_id,name,description,calories,protein_g,carbs_g,fat_g,fiber_g,confidence,portion_notes,meal_type,created_at,data_json) VALUES (${q(id)},${q(data.userId)},${q(data.name ?? 'Meal')},${q(data.description)},${i(data.calories)},${i(data.proteinG)},${i(data.carbsG)},${i(data.fatG)},${i(data.fiberG)},${q(confidence)},${q(data.portionNotes)},${q(data.mealType)},${q(data.createdAt)},${json(data)});`)
  const items = Array.isArray(data.items) ? data.items : []
  items.forEach((value, position) => {
    const item = value && typeof value === 'object' ? value as Record<string,unknown> : {}
    statements.push(`INSERT OR REPLACE INTO meal_items (meal_id,position,name,quantity,calories,protein_g,carbs_g,fat_g,fiber_g) VALUES (${q(id)},${position},${q(item.name ?? 'Item')},${q(item.quantity ?? '1 serving')},${i(item.calories)},${i(item.proteinG ?? item.protein_g)},${i(item.carbsG ?? item.carbs_g)},${i(item.fatG ?? item.fat_g)},${i(item.fiberG ?? item.fiber_g)});`)
  })
}

for (const { data } of docs('daily_summaries')) {
  statements.push(`INSERT OR REPLACE INTO daily_summaries (user_id,date,calories,protein_g,carbs_g,fat_g,fiber_g,meal_count,budget,budget_source,updated_at,data_json) VALUES (${q(data.userId)},${q(data.date)},${i(data.calories)},${i(data.proteinG)},${i(data.carbsG)},${i(data.fatG)},${i(data.fiberG)},${i(data.mealCount)},${data.budget == null ? 'NULL' : i(data.budget)},${q(data.budgetSource)},${q(data.updatedAt)},${json(data)});`)
}

for (const { id, data } of docs('burns')) {
  statements.push(`INSERT OR REPLACE INTO burns (id,user_id,source,activity_name,calories,duration_minutes,duration_sec,created_at,external_id,distance_meters,elevation_gain_meters,avg_heart_rate,max_heart_rate,active_kcal,total_kcal,avg_cadence_spm,data_json) VALUES (${q(id)},${q(data.userId)},${q(data.source ?? 'healthkit')},${q(data.activityName ?? 'Activity')},${i(data.calories)},${data.durationMinutes == null ? 'NULL' : i(data.durationMinutes)},${data.durationSec == null ? 'NULL' : i(data.durationSec)},${q(data.createdAt)},${q(data.externalId)},${data.distanceMeters == null ? 'NULL' : n(data.distanceMeters)},${data.elevationGainMeters == null ? 'NULL' : n(data.elevationGainMeters)},${data.avgHeartRate == null ? 'NULL' : i(data.avgHeartRate)},${data.maxHeartRate == null ? 'NULL' : i(data.maxHeartRate)},${data.activeKcal == null ? 'NULL' : i(data.activeKcal)},${data.totalKcal == null ? 'NULL' : i(data.totalKcal)},${data.avgCadenceSpm == null ? 'NULL' : i(data.avgCadenceSpm)},${json(data)});`)
}

for (const { data } of docs('daily_budgets')) statements.push(`INSERT OR REPLACE INTO daily_budgets (user_id,date,budget,updated_at,data_json) VALUES (${q(data.userId)},${q(data.date)},${i(data.budget)},${q(data.updatedAt)},${json(data)});`)
for (const { data } of docs('daily_health')) statements.push(`INSERT OR REPLACE INTO daily_health (user_id,date,basal_kcal,active_kcal,steps,exercise_minutes,stand_hours,distance_meters,flights_climbed,sleep_minutes,deep_sleep_minutes,rem_sleep_minutes,awake_minutes,resting_heart_rate,heart_rate_variability_ms,vo2_max,updated_at,data_json) VALUES (${q(data.userId)},${q(data.date)},${data.basalKcal==null?'NULL':i(data.basalKcal)},${data.activeKcal==null?'NULL':i(data.activeKcal)},${data.steps==null?'NULL':i(data.steps)},${data.exerciseMinutes==null?'NULL':i(data.exerciseMinutes)},${data.standHours==null?'NULL':i(data.standHours)},${data.distanceMeters==null?'NULL':n(data.distanceMeters)},${data.flightsClimbed==null?'NULL':i(data.flightsClimbed)},${data.sleepMinutes==null?'NULL':i(data.sleepMinutes)},${data.deepSleepMinutes==null?'NULL':i(data.deepSleepMinutes)},${data.remSleepMinutes==null?'NULL':i(data.remSleepMinutes)},${data.awakeMinutes==null?'NULL':i(data.awakeMinutes)},${data.restingHeartRate==null?'NULL':i(data.restingHeartRate)},${data.heartRateVariabilityMs==null?'NULL':n(data.heartRateVariabilityMs)},${data.vo2Max==null?'NULL':n(data.vo2Max)},${q(data.updatedAt)},${json(data)});`)

for (const { id, data } of docs('body_metrics')) statements.push(`INSERT OR REPLACE INTO body_metrics (id,user_id,type,value,unit,measured_at,source,external_id,data_json) VALUES (${q(id)},${q(data.userId)},${q(data.type)},${n(data.value)},${q(data.unit)},${q(data.measuredAt)},${q(data.source)},${q(data.externalId)},${json(data)});`)
for (const { id, data } of docs('planned_workouts')) statements.push(`INSERT OR REPLACE INTO planned_workouts (id,user_id,date,type,status,estimated_duration_min,note,planned_time,matched_burn_id,suggested_burn_id,strength_session_id,created_at,completed_at,data_json) VALUES (${q(id)},${q(data.userId)},${q(data.date)},${q(data.type)},${q(data.status ?? 'planned')},${data.estimatedDurationMin==null?'NULL':i(data.estimatedDurationMin)},${q(data.note)},${q(data.plannedTime)},${q(data.matchedBurnId)},${q(data.suggestedBurnId)},${q(data.strengthSessionId)},${q(data.createdAt)},${q(data.completedAt)},${json(data)});`)
for (const { id, data } of docs('strength_sessions')) statements.push(`INSERT OR REPLACE INTO strength_sessions (id,user_id,planned_workout_id,date,created_at,duration_minutes,total_volume_lb,apple_burn_id,data_json) VALUES (${q(id)},${q(data.userId)},${q(data.plannedWorkoutId)},${q(data.date)},${q(data.createdAt)},${data.durationMinutes==null?'NULL':i(data.durationMinutes)},${n(data.totalVolumeLb)},${q(data.appleBurnId)},${json(data)});`)

for (const { id, data } of docs('crews')) statements.push(`INSERT OR REPLACE INTO crews (id,name,created_by,created_at,data_json) VALUES (${q(id)},${q(data.name ?? 'Crew')},${q(data.createdBy)},${q(data.createdAt)},${json(data)});`)
for (const { id, data } of docs('crew_memberships')) {
  const userId = typeof data.userId === 'string' ? data.userId : id
  if (typeof data.crewId === 'string') statements.push(`INSERT OR REPLACE INTO crew_memberships (id,crew_id,user_id,role,joined_at,data_json) VALUES (${q(id)},${q(data.crewId)},${q(userId)},${q(data.role)},${q(data.joinedAt)},${json(data)});`)
}
for (const { id, data } of docs('challenges')) statements.push(`INSERT OR REPLACE INTO challenges (id,name,start_date,end_date,data_json) VALUES (${q(id)},${q(data.name ?? 'Challenge')},${q(data.startDate)},${q(data.endDate)},${json(data)});`)
for (const { id, data } of docs('challenge_participants')) statements.push(`INSERT OR REPLACE INTO challenge_participants (id,challenge_id,user_id,completed,data_json) VALUES (${q(id)},${q(data.challengeId)},${q(data.userId)},${b(data.completed)},${json(data)});`)
for (const { id, data } of docs('reactions')) statements.push(`INSERT OR REPLACE INTO reactions (id,user_id,target_type,target_id,emoji,created_at,data_json) VALUES (${q(id)},${q(data.userId)},${q(data.targetType)},${q(data.targetId)},${q(data.emoji)},${q(data.createdAt)},${json(data)});`)

// `wrangler d1 execute --file` applies the upload atomically. D1 rejects explicit
// BEGIN/COMMIT in remote import files.
await mkdir(dirname(destination), { recursive: true })
await writeFile(destination, `${statements.join('\n')}\n`, { mode: 0o600 })
console.log(`Wrote ${statements.length} import statements to ${destination}`)
