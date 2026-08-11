import { Hono } from 'hono'
import { z } from 'zod'
import type { AppBindings, Confidence, MealItem } from '../types'
import { getLogicalDate, resolveTimezone } from '../lib/time'
import { mealRow } from '../lib/db'
import { deleteDraftStatement, saveMeal } from '../lib/meals'
import {
  inspectMealDraft,
  loadMealItems,
  refineSavedMeal,
  resolveMealDraft,
  startMeal,
} from '../lib/meal-workflow'
import { jsonWithETag } from '../lib/etag'
import { INVALID_JSON, jsonBody, parseLimit } from '../lib/http'

const routes = new Hono<AppBindings>()
const mealTypeSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']).nullable().optional()

// Accepts any parseable timestamp and normalizes to a UTC ISO string.
function parseInstant(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed).toISOString()
}

type IntakeInput = {
  imageBase64?: string
  mimeType?: string
  description: string
  consumedAt: string | null
  mealType: string | null
}

function parseIntake(raw: unknown): IntakeInput | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: INVALID_JSON }
  const body = raw as Record<string, unknown>
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined
  if (!imageBase64 && !description) return { error: 'Provide an image or a description' }
  if (imageBase64 && imageBase64.length > 5_600_000) return { error: 'Image is too large. Please use a smaller photo.' }
  if (description.length > 2000) return { error: 'Description is too long' }
  const consumedAt = parseInstant(body.consumedAt)
  if (body.consumedAt !== undefined && !consumedAt) return { error: 'consumedAt must be a valid timestamp' }
  const mealType = mealTypeSchema.safeParse(body.mealType)
  if (!mealType.success) return { error: 'mealType must be breakfast, lunch, dinner, or snack' }
  return {
    ...(imageBase64 ? { imageBase64 } : {}),
    ...(typeof body.mimeType === 'string' ? { mimeType: body.mimeType } : {}),
    description,
    consumedAt,
    mealType: mealType.data ?? null,
  }
}

// ---- Draft flow: the composable analysis loop ------------------------------
// POST /meals/drafts            analyze; save when confident, else park a draft
// POST /meals/drafts/:id/answers answer the open questions; refine and save
// POST /meals/drafts/:id/confirm accept the assumed answers; save as-is
// GET/DELETE /meals/drafts/:id   inspect or discard
// Any interactive client drives this with an opaque draft id. The server
// holds the analysis state.

routes.post('/drafts', async (c) => {
  const intake = parseIntake(await jsonBody(c))
  if ('error' in intake) return c.json({ error: intake.error }, 400)
  const userId = c.get('user').uid
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const consumedAt = intake.consumedAt ?? new Date().toISOString()
  const consumedDate = getLogicalDate(consumedAt, timezone)

  const result = await startMeal(c.env, userId, {
    ...(intake.imageBase64 ? { imageBase64: intake.imageBase64 } : {}),
    ...(intake.mimeType ? { mimeType: intake.mimeType } : {}),
    description: intake.description,
    consumedAt,
    consumedDate,
    mealType: intake.mealType,
  }, timezone, 'draft-if-needed')
  return c.json(result.response)
})

routes.post('/drafts/:id/answers', async (c) => {
  const body = await jsonBody(c)
  if (!body) return c.json({ error: INVALID_JSON }, 400)
  const answers = body.answers && typeof body.answers === 'object' ? (body.answers as Record<string, string>) : {}
  if (Object.keys(answers).length === 0) return c.json({ error: 'Provide answers' }, 400)
  const userId = c.get('user').uid
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const result = await resolveMealDraft(c.env, userId, c.req.param('id'), timezone, answers)
  return result ? c.json(result.response) : c.json({ error: 'Draft not found' }, 404)
})

routes.post('/drafts/:id/confirm', async (c) => {
  const userId = c.get('user').uid
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const result = await resolveMealDraft(c.env, userId, c.req.param('id'), timezone)
  return result ? c.json(result.response) : c.json({ error: 'Draft not found' }, 404)
})

routes.get('/drafts/:id', async (c) => {
  const result = await inspectMealDraft(c.env.DB, c.get('user').uid, c.req.param('id'))
  return result ? c.json(result) : c.json({ error: 'Draft not found' }, 404)
})

routes.delete('/drafts/:id', async (c) => {
  const result = await deleteDraftStatement(c.env.DB, c.get('user').uid, c.req.param('id')).run()
  if (!result.meta.changes) return c.json({ error: 'Draft not found' }, 404)
  return c.json({ deleted: true })
})

// ---- Prompt edit: refine a saved meal with a free-text instruction ---------

routes.post('/:id/edit', async (c) => {
  const body = await jsonBody(c)
  if (!body) return c.json({ error: INVALID_JSON }, 400)
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) return c.json({ error: 'Provide an edit prompt' }, 400)
  if (prompt.length > 1000) return c.json({ error: 'Edit prompt is too long' }, 400)

  const result = await refineSavedMeal(c.env, c.get('user').uid, c.req.param('id'), prompt)
  return result ? c.json(result) : c.json({ error: 'Meal not found' }, 404)
})

// ---- Reads, direct edits, delete, relog ------------------------------------

routes.get('/', async (c) => {
  const limit = parseLimit(c.req.query('limit'), 100)
  const rows = await c.env.DB.prepare('SELECT * FROM meals WHERE user_id = ? ORDER BY consumed_at DESC LIMIT ?')
    .bind(c.get('user').uid, limit)
    .all<Record<string, unknown>>()
  const items = await loadMealItems(c.env.DB, rows.results.map((row) => String(row.id)))
  return jsonWithETag(c, rows.results.map((row) => mealRow(row, items.get(String(row.id)) ?? [])))
})

routes.get('/today', async (c) => {
  const userId = c.get('user').uid
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const date = getLogicalDate(new Date().toISOString(), timezone)
  const summary = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(calories), 0) calories, COALESCE(SUM(protein_g), 0) protein_g, COALESCE(SUM(carbs_g), 0) carbs_g,
      COALESCE(SUM(fat_g), 0) fat_g, COALESCE(SUM(fiber_g), 0) fiber_g, COUNT(*) meal_count
     FROM meals WHERE user_id = ? AND consumed_date = ?`,
  ).bind(userId, date).first<Record<string, number>>()
  return jsonWithETag(c, {
    calories: summary?.calories ?? 0,
    proteinG: summary?.protein_g ?? 0,
    carbsG: summary?.carbs_g ?? 0,
    fatG: summary?.fat_g ?? 0,
    fiberG: summary?.fiber_g ?? 0,
    mealCount: summary?.meal_count ?? 0,
  })
})

routes.patch('/:id', async (c) => {
  const body = await jsonBody(c)
  if (!body) return c.json({ error: INVALID_JSON }, 400)
  const userId = c.get('user').uid
  const mealId = c.req.param('id')
  const row = await c.env.DB.prepare('SELECT * FROM meals WHERE id = ? AND user_id = ?').bind(mealId, userId).first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'Meal not found' }, 404)

  const consumedAt = parseInstant(body.consumedAt)
  if (body.consumedAt !== undefined && !consumedAt) return c.json({ error: 'consumedAt must be a valid timestamp' }, 400)
  const mealTypeParsed = mealTypeSchema.safeParse(body.mealType)
  if (!mealTypeParsed.success) return c.json({ error: 'mealType must be breakfast, lunch, dinner, or snack' }, 400)
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 200) : undefined
  if (body.name !== undefined && !name) return c.json({ error: 'name must not be empty' }, 400)
  if (!consumedAt && body.mealType === undefined && name === undefined) return c.json({ error: 'Provide consumedAt, mealType, or name' }, 400)

  const nextConsumedAt = consumedAt ?? String(row.consumed_at)
  const nextConsumedDate = consumedAt
    ? getLogicalDate(consumedAt, await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
    : String(row.consumed_date)
  const nextMealType = body.mealType === undefined ? (row.meal_type as string | null) : mealTypeParsed.data ?? null
  const nextName = name ?? String(row.name)
  const now = new Date().toISOString()
  await c.env.DB.prepare(
    'UPDATE meals SET name = ?, meal_type = ?, consumed_at = ?, consumed_date = ?, updated_at = ? WHERE id = ? AND user_id = ?',
  ).bind(nextName, nextMealType, nextConsumedAt, nextConsumedDate, now, mealId, userId).run()

  const items = await loadMealItems(c.env.DB, [mealId])
  return c.json(mealRow(
    { ...row, name: nextName, meal_type: nextMealType, consumed_at: nextConsumedAt, consumed_date: nextConsumedDate, updated_at: now },
    items.get(mealId) ?? [],
  ))
})

routes.delete('/:id', async (c) => {
  const result = await c.env.DB.prepare('DELETE FROM meals WHERE id = ? AND user_id = ?')
    .bind(c.req.param('id'), c.get('user').uid).run()
  if (!result.meta.changes) return c.json({ error: 'Meal not found' }, 404)
  return c.json({ deleted: true })
})

routes.post('/relog/:id', async (c) => {
  const userId = c.get('user').uid
  const row = await c.env.DB.prepare('SELECT * FROM meals WHERE id = ? AND user_id = ?').bind(c.req.param('id'), userId).first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'Meal not found' }, 404)
  const itemRows = await c.env.DB.prepare('SELECT * FROM meal_items WHERE meal_id = ? ORDER BY position').bind(c.req.param('id')).all<Record<string, unknown>>()
  const items: MealItem[] = itemRows.results.map((item) => ({
    name: String(item.name), quantity: String(item.quantity), calories: Number(item.calories), proteinG: Number(item.protein_g),
    carbsG: Number(item.carbs_g), fatG: Number(item.fat_g), fiberG: Number(item.fiber_g),
  }))
  const saved = await saveMeal(c.env.DB, userId, {
    name: String(row.name), description: row.description == null ? null : String(row.description), items,
    confidence: row.confidence as Confidence, mealType: row.meal_type == null ? null : String(row.meal_type),
  }, await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  return c.json({
    ...mealRow({
      ...row, id: saved.id, created_at: saved.createdAt, consumed_at: saved.consumedAt,
      consumed_date: saved.consumedDate, updated_at: saved.createdAt,
    }, items),
    ...saved,
  })
})

export default routes
