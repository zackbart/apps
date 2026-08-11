import { Hono } from 'hono'
import { z } from 'zod'
import type { AppBindings, Confidence, MealAnalysis, MealItem } from '../types'
import { analyzeMeal, totalsFor } from '../lib/ai'
import { getLogicalDate, resolveTimezone } from '../lib/time'
import { mealItemRow, mealRow } from '../lib/db'
import { createDraft, deleteDraftStatement, getDraft, mealStatements, saveMeal } from '../lib/meals'
import { jsonWithETag } from '../lib/etag'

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

// Accepts any parseable timestamp and normalizes to a UTC ISO string.
function parseInstant(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed).toISOString()
}

function analysisBody(analysis: MealAnalysis) {
  return {
    name: analysis.name,
    items: analysis.items,
    ...totalsFor(analysis.items),
    confidence: analysis.confidence,
    questions: analysis.questions,
  }
}

type IntakeInput = {
  imageBase64?: string
  mimeType?: string
  description: string
  consumedAt: string | null
  mealType: string | null
}

function parseIntake(body: Record<string, unknown>): IntakeInput | { error: string } {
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
// Any channel (app, SMS, MCP) drives this with an opaque draft id — the
// server holds the analysis state.

routes.post('/drafts', async (c) => {
  const intake = parseIntake((await c.req.json()) as Record<string, unknown>)
  if ('error' in intake) return c.json({ error: intake.error }, 400)
  const userId = c.get('user').uid
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const consumedAt = intake.consumedAt ?? new Date().toISOString()
  const consumedDate = getLogicalDate(consumedAt, timezone)

  const result = await analyzeMeal(c.env, {
    ...(intake.imageBase64 ? { imageBase64: intake.imageBase64 } : {}),
    ...(intake.mimeType ? { mimeType: intake.mimeType } : {}),
    description: intake.description,
  })
  const analysis = result.analysis
  if (analysis.confidence === 'high' && analysis.questions.length === 0) {
    const saved = await saveMeal(c.env.DB, userId, {
      name: analysis.name,
      description: intake.description || null,
      items: analysis.items,
      confidence: analysis.confidence,
      mealType: intake.mealType,
      consumedAt,
      consumedDate,
    }, timezone)
    return c.json({ status: 'saved', ...analysisBody(analysis), mealType: intake.mealType, ...saved })
  }
  const draft = await createDraft(c.env.DB, userId, {
    description: intake.description || null,
    analysis,
    consumedAt,
    consumedDate,
    mealType: intake.mealType,
  })
  return c.json({ status: 'needs_clarification', draftId: draft.id, ...analysisBody(analysis), mealType: intake.mealType, consumedAt, consumedDate })
})

routes.post('/drafts/:id/answers', async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>
  const answers = body.answers && typeof body.answers === 'object' ? (body.answers as Record<string, string>) : {}
  if (Object.keys(answers).length === 0) return c.json({ error: 'Provide answers' }, 400)
  const userId = c.get('user').uid
  const draft = await getDraft(c.env.DB, userId, c.req.param('id'))
  if (!draft) return c.json({ error: 'Draft not found' }, 404)

  const refined = await analyzeMeal(c.env, {
    ...(typeof body.imageBase64 === 'string' ? { imageBase64: body.imageBase64 } : {}),
    ...(typeof body.mimeType === 'string' ? { mimeType: body.mimeType } : {}),
    description: draft.description ?? '',
    prior: draft.analysis,
    answers,
  })
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const { saved, statements } = mealStatements(c.env.DB, userId, {
    name: refined.analysis.name,
    description: draft.description,
    items: refined.analysis.items,
    confidence: refined.analysis.confidence,
    mealType: draft.mealType,
    consumedAt: draft.consumedAt,
    consumedDate: draft.consumedDate,
  }, timezone)
  await c.env.DB.batch([...statements, deleteDraftStatement(c.env.DB, userId, draft.id)])
  return c.json({ status: 'saved', ...analysisBody(refined.analysis), questions: [], mealType: draft.mealType, ...saved })
})

routes.post('/drafts/:id/confirm', async (c) => {
  const userId = c.get('user').uid
  const draft = await getDraft(c.env.DB, userId, c.req.param('id'))
  if (!draft) return c.json({ error: 'Draft not found' }, 404)
  const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
  const { saved, statements } = mealStatements(c.env.DB, userId, {
    name: draft.analysis.name,
    description: draft.description,
    items: draft.analysis.items,
    confidence: draft.analysis.confidence,
    mealType: draft.mealType,
    consumedAt: draft.consumedAt,
    consumedDate: draft.consumedDate,
  }, timezone)
  await c.env.DB.batch([...statements, deleteDraftStatement(c.env.DB, userId, draft.id)])
  return c.json({ status: 'saved', ...analysisBody(draft.analysis), questions: [], mealType: draft.mealType, ...saved })
})

routes.get('/drafts/:id', async (c) => {
  const draft = await getDraft(c.env.DB, c.get('user').uid, c.req.param('id'))
  if (!draft) return c.json({ error: 'Draft not found' }, 404)
  return c.json({
    status: 'needs_clarification', draftId: draft.id, ...analysisBody(draft.analysis),
    mealType: draft.mealType, consumedAt: draft.consumedAt, consumedDate: draft.consumedDate,
    createdAt: draft.createdAt,
  })
})

routes.delete('/drafts/:id', async (c) => {
  const result = await deleteDraftStatement(c.env.DB, c.get('user').uid, c.req.param('id')).run()
  if (!result.meta.changes) return c.json({ error: 'Draft not found' }, 404)
  return c.json({ deleted: true })
})

// ---- Prompt edit: refine a saved meal with a free-text instruction ---------

routes.post('/:id/edit', async (c) => {
  const body = (await c.req.json()) as { prompt?: unknown }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) return c.json({ error: 'Provide an edit prompt' }, 400)
  if (prompt.length > 1000) return c.json({ error: 'Edit prompt is too long' }, 400)

  const userId = c.get('user').uid
  const mealId = c.req.param('id')
  const row = await c.env.DB.prepare('SELECT * FROM meals WHERE id=? AND user_id=?').bind(mealId, userId).first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'Meal not found' }, 404)
  const itemRows = await c.env.DB.prepare('SELECT * FROM meal_items WHERE meal_id=? ORDER BY position').bind(mealId).all<Record<string, unknown>>()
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
  const now = new Date().toISOString()
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE meals SET name=?,calories=?,protein_g=?,carbs_g=?,fat_g=?,fiber_g=?,confidence=?,updated_at=?
       WHERE id=? AND user_id=?`,
    ).bind(next.name, totals.calories, totals.proteinG, totals.carbsG, totals.fatG, totals.fiberG, next.confidence, now, mealId, userId),
    c.env.DB.prepare('DELETE FROM meal_items WHERE meal_id=?').bind(mealId),
    ...next.items.map((item, position) => c.env.DB.prepare(
      `INSERT INTO meal_items (meal_id,position,name,quantity,calories,protein_g,carbs_g,fat_g,fiber_g)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(mealId, position, item.name, item.quantity, item.calories, item.proteinG, item.carbsG, item.fatG, item.fiberG)),
  ]
  await c.env.DB.batch(statements)
  return c.json(mealRow({ ...row, name: next.name, calories: totals.calories, protein_g: totals.proteinG, carbs_g: totals.carbsG, fat_g: totals.fatG, fiber_g: totals.fiberG, confidence: next.confidence, updated_at: now }, next.items))
})

// ---- Reads, direct edits, delete, relog ------------------------------------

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

routes.get('/', async (c) => {
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') ?? 100)))
  const rows = await c.env.DB.prepare('SELECT * FROM meals WHERE user_id = ? ORDER BY consumed_at DESC LIMIT ?')
    .bind(c.get('user').uid, limit)
    .all<Record<string, unknown>>()
  const items = await loadItems(c.env.DB, rows.results.map((row) => String(row.id)))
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
  const body = (await c.req.json()) as Record<string, unknown>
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

  const items = await loadItems(c.env.DB, [mealId])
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

// ---- Legacy iOS contract: /analyze + /confirm ------------------------------
// Thin wrappers kept only until the app moves to the draft flow. /confirm
// still trusts the client-sent analysis; the draft flow removes that.

routes.post('/analyze', async (c) => {
  const intake = parseIntake((await c.req.json()) as Record<string, unknown>)
  if ('error' in intake) return c.json({ error: intake.error }, 400)
  const result = await analyzeMeal(c.env, {
    ...(intake.imageBase64 ? { imageBase64: intake.imageBase64 } : {}),
    ...(intake.mimeType ? { mimeType: intake.mimeType } : {}),
    description: intake.description,
  })
  const analysis = result.analysis
  const response = { ...analysisBody(analysis), saved: false }
  if (analysis.confidence === 'high' && analysis.questions.length === 0) {
    const userId = c.get('user').uid
    const timezone = await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE)
    const saved = await saveMeal(c.env.DB, userId, {
      name: analysis.name,
      description: intake.description || null,
      items: analysis.items,
      confidence: analysis.confidence,
      ...(intake.consumedAt ? { consumedAt: intake.consumedAt } : {}),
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
  const consumedAt = parseInstant(body.consumedAt)
  if (body.consumedAt !== undefined && !consumedAt) return c.json({ error: 'consumedAt must be a valid timestamp' }, 400)
  const userId = c.get('user').uid

  if (Object.keys(answers).length === 0) {
    const response = { ...parsed.data, questions: [], mealType: mealType ?? null, saved: false }
    if (dryRun) return c.json(response)
    const items: MealItem[] = parsed.data.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      calories: Math.round(item.calories),
      proteinG: Math.round(item.proteinG),
      carbsG: Math.round(item.carbsG),
      fatG: Math.round(item.fatG),
      fiberG: Math.round(item.fiberG),
    }))
    const saved = await saveMeal(c.env.DB, userId, {
      name: parsed.data.name,
      description: description || null,
      items,
      confidence: parsed.data.confidence,
      mealType: mealType ?? null,
      ...(consumedAt ? { consumedAt } : {}),
    }, await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
    return c.json({ ...response, ...saved, saved: true })
  }

  const refined = await analyzeMeal(c.env, {
    ...(typeof body.imageBase64 === 'string' ? { imageBase64: body.imageBase64 } : {}),
    ...(typeof body.mimeType === 'string' ? { mimeType: body.mimeType } : {}),
    description,
    prior: parsed.data,
    answers,
  })
  const response = { ...analysisBody(refined.analysis), questions: [], mealType: mealType ?? null, saved: false }
  if (dryRun) return c.json(response)
  const saved = await saveMeal(c.env.DB, userId, {
    name: refined.analysis.name,
    description: description || null,
    items: refined.analysis.items,
    confidence: refined.analysis.confidence,
    mealType: mealType ?? null,
    ...(consumedAt ? { consumedAt } : {}),
  }, await resolveTimezone(c.env.DB, userId, c.req.header('x-timezone'), c.env.DEFAULT_TIMEZONE))
  return c.json({ ...response, ...saved, saved: true })
})

export default routes
