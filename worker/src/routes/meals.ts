import { Hono } from 'hono'
import { z } from 'zod'
import type { AppBindings, Confidence, MealItem } from '../types'
import { analyzeMeal, totalsFor } from '../lib/ai'
import { getLogicalDate, getTimezone } from '../lib/time'
import { mealItemRow, mealRow } from '../lib/db'

const routes = new Hono<AppBindings>()
const mealTypeSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']).nullable().optional()
const clientItemSchema = z.object({
  name: z.string(),
  quantity: z.string(),
  calories: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  carbsG: z.number().nonnegative(),
  fatG: z.number().nonnegative(),
  fiberG: z.number().nonnegative().optional().default(0),
})
const clientAnalysisSchema = z.object({
  name: z.string(),
  items: z.array(clientItemSchema),
  calories: z.number().nonnegative(),
  proteinG: z.number().nonnegative(),
  carbsG: z.number().nonnegative(),
  fatG: z.number().nonnegative(),
  fiberG: z.number().nonnegative().optional().default(0),
  confidence: z.enum(['low', 'medium', 'high']),
  questions: z.array(z.unknown()).optional().default([]),
})

function clientItems(items: MealItem[]): Array<Record<string, unknown>> {
  return items.map((item) => ({
    name: item.name,
    quantity: item.quantity,
    calories: item.calories,
    proteinG: item.protein_g,
    carbsG: item.carbs_g,
    fatG: item.fat_g,
    fiberG: item.fiber_g,
  }))
}

function analysisResponse(analysis: Awaited<ReturnType<typeof analyzeMeal>>['analysis']) {
  const totals = totalsFor(analysis.items)
  return {
    name: analysis.name,
    items: clientItems(analysis.items),
    ...totals,
    confidence: analysis.confidence,
    questions: analysis.questions.map((question) => ({
      id: question.id,
      question: question.question,
      options: question.options,
      assumed: question.assumed,
      ...(question.item_index === undefined ? {} : { itemIndex: question.item_index }),
    })),
    saved: false,
  }
}

export async function saveMeal(
  db: D1Database,
  userId: string,
  input: {
    name: string
    description: string | null
    items: MealItem[]
    confidence: Confidence
    mealType?: string | null
    createdAt?: string
    id?: string
  },
  timezone: string,
): Promise<{ id: string; createdAt: string }> {
  const id = input.id ?? crypto.randomUUID()
  const createdAt = input.createdAt ?? new Date().toISOString()
  const totals = totalsFor(input.items)
  const date = getLogicalDate(createdAt, timezone)
  const statements = [
    db
      .prepare(
        `INSERT INTO meals
          (id, user_id, name, description, calories, protein_g, carbs_g, fat_g, fiber_g, confidence, portion_notes, meal_type, created_at, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, '{}')`,
      )
      .bind(
        id,
        userId,
        input.name,
        input.description,
        totals.calories,
        totals.proteinG,
        totals.carbsG,
        totals.fatG,
        totals.fiberG,
        input.confidence,
        input.mealType ?? null,
        createdAt,
      ),
    ...input.items.map((item, position) =>
      db
        .prepare(
          `INSERT INTO meal_items
            (meal_id, position, name, quantity, calories, protein_g, carbs_g, fat_g, fiber_g)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, position, item.name, item.quantity, item.calories, item.protein_g, item.carbs_g, item.fat_g, item.fiber_g),
    ),
    db
      .prepare(
        `INSERT INTO daily_summaries
          (user_id, date, calories, protein_g, carbs_g, fat_g, fiber_g, meal_count, updated_at, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, '{}')
         ON CONFLICT(user_id, date) DO UPDATE SET
          calories = daily_summaries.calories + excluded.calories,
          protein_g = daily_summaries.protein_g + excluded.protein_g,
          carbs_g = daily_summaries.carbs_g + excluded.carbs_g,
          fat_g = daily_summaries.fat_g + excluded.fat_g,
          fiber_g = daily_summaries.fiber_g + excluded.fiber_g,
          meal_count = daily_summaries.meal_count + 1,
          updated_at = excluded.updated_at`,
      )
      .bind(userId, date, totals.calories, totals.proteinG, totals.carbsG, totals.fatG, totals.fiberG, createdAt),
  ]
  await db.batch(statements)
  return { id, createdAt }
}

async function loadItems(db: D1Database, mealIds: string[]): Promise<Map<string, unknown[]>> {
  const result = new Map<string, unknown[]>()
  if (mealIds.length === 0) return result
  // D1 limits the number of bound parameters in one statement. Keep enough
  // headroom for platform changes while still avoiding one request per meal.
  const chunkSize = 80
  for (let offset = 0; offset < mealIds.length; offset += chunkSize) {
    const chunk = mealIds.slice(offset, offset + chunkSize)
    const placeholders = chunk.map(() => '?').join(',')
    const rows = await db
      .prepare(`SELECT * FROM meal_items WHERE meal_id IN (${placeholders}) ORDER BY meal_id, position`)
      .bind(...chunk)
      .all<Record<string, unknown>>()
    for (const row of rows.results) {
      const id = String(row.meal_id)
      const current = result.get(id) ?? []
      current.push(mealItemRow(row))
      result.set(id, current)
    }
  }
  return result
}

routes.post('/analyze', async (c) => {
  const body = (await c.req.json()) as { imageBase64?: string; mimeType?: string; description?: string }
  const description = body.description?.trim() ?? ''
  if (!body.imageBase64 && !description) return c.json({ error: 'Provide an image or a description' }, 400)
  if (body.imageBase64 && body.imageBase64.length > 5_600_000) return c.json({ error: 'Image is too large. Please use a smaller photo.' }, 400)
  if (description.length > 2000) return c.json({ error: 'Description is too long' }, 400)

  const result = await analyzeMeal(c.env, {
    ...(body.imageBase64 ? { imageBase64: body.imageBase64 } : {}),
    ...(body.mimeType ? { mimeType: body.mimeType } : {}),
    description,
  })
  const response = analysisResponse(result.analysis)
  if (result.analysis.confidence === 'high' && result.analysis.questions.length === 0) {
    const timezone = getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
    const saved = await saveMeal(c.env.DB, c.get('user').uid, {
      name: result.analysis.name,
      description: description || null,
      items: result.analysis.items,
      confidence: result.analysis.confidence,
    }, timezone)
    return c.json({ ...response, ...saved, saved: true })
  }
  return c.json(response)
})

routes.post('/confirm', async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>
  const parsed = clientAnalysisSchema.safeParse(body.analysis)
  if (!parsed.success) return c.json({ error: 'Missing or invalid analysis data' }, 400)
  const mealType = mealTypeSchema.parse(body.mealType)
  const answers = body.answers && typeof body.answers === 'object' ? (body.answers as Record<string, string>) : {}
  const dryRun = body.dryRun === true
  const description = typeof body.description === 'string' ? body.description : ''

  if (Object.keys(answers).length === 0) {
    const response = { ...parsed.data, questions: [], mealType: mealType ?? null, saved: false }
    if (dryRun) return c.json(response)
    const items: MealItem[] = parsed.data.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      calories: Math.round(item.calories),
      protein_g: Math.round(item.proteinG),
      carbs_g: Math.round(item.carbsG),
      fat_g: Math.round(item.fatG),
      fiber_g: Math.round(item.fiberG),
    }))
    const saved = await saveMeal(c.env.DB, c.get('user').uid, {
      name: parsed.data.name,
      description: description || null,
      items,
      confidence: parsed.data.confidence,
      mealType: mealType ?? null,
    }, getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
    return c.json({ ...response, ...saved, saved: true })
  }

  const refined = await analyzeMeal(c.env, {
    ...(typeof body.imageBase64 === 'string' ? { imageBase64: body.imageBase64 } : {}),
    ...(typeof body.mimeType === 'string' ? { mimeType: body.mimeType } : {}),
    description,
    prior: parsed.data,
    answers,
  })
  const response = { ...analysisResponse(refined.analysis), questions: [], mealType: mealType ?? null }
  if (dryRun) return c.json(response)
  const saved = await saveMeal(c.env.DB, c.get('user').uid, {
    name: refined.analysis.name,
    description: description || null,
    items: refined.analysis.items,
    confidence: refined.analysis.confidence,
    mealType: mealType ?? null,
  }, getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  return c.json({ ...response, ...saved, saved: true })
})

routes.get('/', async (c) => {
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') ?? 100)))
  const rows = await c.env.DB.prepare('SELECT * FROM meals WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .bind(c.get('user').uid, limit)
    .all<Record<string, unknown>>()
  const items = await loadItems(c.env.DB, rows.results.map((row) => String(row.id)))
  return c.json(rows.results.map((row) => mealRow(row, items.get(String(row.id)) ?? [])))
})

routes.get('/today', async (c) => {
  const timezone = getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const date = getLogicalDate(new Date().toISOString(), timezone)
  const summary = await c.env.DB.prepare('SELECT * FROM daily_summaries WHERE user_id = ? AND date = ?')
    .bind(c.get('user').uid, date)
    .first<Record<string, unknown>>()
  return c.json({
    calories: Number(summary?.calories ?? 0),
    proteinG: Number(summary?.protein_g ?? 0),
    carbsG: Number(summary?.carbs_g ?? 0),
    fatG: Number(summary?.fat_g ?? 0),
    fiberG: Number(summary?.fiber_g ?? 0),
    mealCount: Number(summary?.meal_count ?? 0),
  })
})

routes.delete('/:id', async (c) => {
  const userId = c.get('user').uid
  const row = await c.env.DB.prepare('SELECT * FROM meals WHERE id = ? AND user_id = ?').bind(c.req.param('id'), userId).first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'Meal not found' }, 404)
  const date = getLogicalDate(String(row.created_at), getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM meals WHERE id = ? AND user_id = ?').bind(c.req.param('id'), userId),
    c.env.DB.prepare(
      `UPDATE daily_summaries SET
       calories = MAX(0, calories - ?), protein_g = MAX(0, protein_g - ?), carbs_g = MAX(0, carbs_g - ?),
       fat_g = MAX(0, fat_g - ?), fiber_g = MAX(0, fiber_g - ?), meal_count = MAX(0, meal_count - 1), updated_at = ?
       WHERE user_id = ? AND date = ?`,
    ).bind(row.calories, row.protein_g, row.carbs_g, row.fat_g, row.fiber_g, new Date().toISOString(), userId, date),
  ])
  return c.json({ deleted: true })
})

routes.post('/relog/:id', async (c) => {
  const userId = c.get('user').uid
  const row = await c.env.DB.prepare('SELECT * FROM meals WHERE id = ? AND user_id = ?').bind(c.req.param('id'), userId).first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'Meal not found' }, 404)
  const itemRows = await c.env.DB.prepare('SELECT * FROM meal_items WHERE meal_id = ? ORDER BY position').bind(c.req.param('id')).all<Record<string, unknown>>()
  const items: MealItem[] = itemRows.results.map((item) => ({
    name: String(item.name), quantity: String(item.quantity), calories: Number(item.calories), protein_g: Number(item.protein_g),
    carbs_g: Number(item.carbs_g), fat_g: Number(item.fat_g), fiber_g: Number(item.fiber_g),
  }))
  const saved = await saveMeal(c.env.DB, userId, {
    name: String(row.name), description: row.description == null ? null : String(row.description), items,
    confidence: row.confidence as Confidence, mealType: row.meal_type == null ? null : String(row.meal_type),
  }, getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  return c.json({ ...mealRow({ ...row, id: saved.id, created_at: saved.createdAt }, clientItems(items)), ...saved })
})

routes.post('/:id/edit', async (c) => {
  const body = (await c.req.json()) as { prompt?: unknown }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) return c.json({ error: 'Provide an edit prompt' }, 400)
  if (prompt.length > 1000) return c.json({ error: 'Edit prompt is too long' }, 400)

  const userId = c.get('user').uid
  const mealId = c.req.param('id')
  const row = await c.env.DB.prepare('SELECT * FROM meals WHERE id=? AND user_id=?').bind(mealId,userId).first<Record<string,unknown>>()
  if (!row) return c.json({ error: 'Meal not found' },404)
  const itemRows = await c.env.DB.prepare('SELECT * FROM meal_items WHERE meal_id=? ORDER BY position').bind(mealId).all<Record<string,unknown>>()
  const currentItems = itemRows.results.map(mealItemRow)
  const prior = {
    name: row.name,
    items: currentItems,
    calories: row.calories,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
    fiberG: row.fiber_g,
    confidence: row.confidence,
  }
  const refined = await analyzeMeal(c.env, {
    description: `Edit the saved meal using this instruction: ${prompt}`,
    prior,
    answers: { edit: prompt },
  })
  const next = refined.analysis
  const totals = totalsFor(next.items)
  const date = getLogicalDate(String(row.created_at), getTimezone(c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  const now = new Date().toISOString()
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE meals SET name=?,calories=?,protein_g=?,carbs_g=?,fat_g=?,fiber_g=?,confidence=?,data_json=?
       WHERE id=? AND user_id=?`,
    ).bind(next.name,totals.calories,totals.proteinG,totals.carbsG,totals.fatG,totals.fiberG,next.confidence,JSON.stringify({ updatedAt: now }),mealId,userId),
    c.env.DB.prepare('DELETE FROM meal_items WHERE meal_id=?').bind(mealId),
    ...next.items.map((item, position) => c.env.DB.prepare(
      `INSERT INTO meal_items (meal_id,position,name,quantity,calories,protein_g,carbs_g,fat_g,fiber_g)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(mealId,position,item.name,item.quantity,item.calories,item.protein_g,item.carbs_g,item.fat_g,item.fiber_g)),
    c.env.DB.prepare(
      `UPDATE daily_summaries SET calories=MAX(0,calories+?),protein_g=MAX(0,protein_g+?),carbs_g=MAX(0,carbs_g+?),
       fat_g=MAX(0,fat_g+?),fiber_g=MAX(0,fiber_g+?),updated_at=? WHERE user_id=? AND date=?`,
    ).bind(
      totals.calories-Number(row.calories),totals.proteinG-Number(row.protein_g),totals.carbsG-Number(row.carbs_g),
      totals.fatG-Number(row.fat_g),totals.fiberG-Number(row.fiber_g),now,userId,date,
    ),
  ]
  await c.env.DB.batch(statements)
  return c.json(mealRow({ ...row,name:next.name,calories:totals.calories,protein_g:totals.proteinG,carbs_g:totals.carbsG,fat_g:totals.fatG,fiber_g:totals.fiberG,confidence:next.confidence,data_json:JSON.stringify({updatedAt:now}) },clientItems(next.items)))
})

export default routes
