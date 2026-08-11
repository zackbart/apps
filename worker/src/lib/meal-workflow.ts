import type { Env, MealAnalysis } from '../types'
import { analyzeMeal, totalsFor } from './ai'
import { mealItemRow, mealRow } from './db'
import {
  createDraft,
  deleteDraftStatement,
  getDraft,
  isUniqueViolation,
  mealStatements,
  saveMeal,
  type MealDraft,
  type SavedMeal,
} from './meals'

export type MealIntake = {
  imageBase64?: string
  mimeType?: string
  description: string
  consumedAt: string
  consumedDate: string
  mealType: string | null
}

export type MealStartPolicy = 'draft-if-needed' | 'save-with-assumptions'

export type SavedWorkflowResult = {
  status: 'saved'
  analysis: MealAnalysis
  saved: SavedMeal
  response: Record<string, unknown>
}

export type DraftWorkflowResult = {
  status: 'needs_clarification'
  analysis: MealAnalysis
  draft: MealDraft
  response: Record<string, unknown>
}

export type StartMealResult = SavedWorkflowResult | DraftWorkflowResult

export function analysisResponse(analysis: MealAnalysis): Record<string, unknown> {
  return {
    name: analysis.name,
    items: analysis.items,
    ...totalsFor(analysis.items),
    confidence: analysis.confidence,
    questions: analysis.questions,
  }
}

// One intake operation for every channel. Interactive clients park uncertain
// meals as drafts; asynchronous channels can save the stated assumptions and
// offer the same questions as optional corrections afterwards.
export async function startMeal(
  env: Env,
  userId: string,
  intake: MealIntake,
  timezone: string,
  policy: MealStartPolicy,
): Promise<StartMealResult> {
  const result = await analyzeMeal(env, {
    ...(intake.imageBase64 ? { imageBase64: intake.imageBase64 } : {}),
    ...(intake.mimeType ? { mimeType: intake.mimeType } : {}),
    description: intake.description,
  })
  const analysis = result.analysis
  const needsClarification = analysis.confidence !== 'high' || analysis.questions.length > 0

  if (policy === 'draft-if-needed' && needsClarification) {
    const draft = await createDraft(env.DB, userId, {
      description: intake.description || null,
      analysis,
      consumedAt: intake.consumedAt,
      consumedDate: intake.consumedDate,
      mealType: intake.mealType,
    })
    return {
      status: 'needs_clarification',
      analysis,
      draft,
      response: {
        status: 'needs_clarification',
        draftId: draft.id,
        ...analysisResponse(analysis),
        mealType: intake.mealType,
        consumedAt: intake.consumedAt,
        consumedDate: intake.consumedDate,
      },
    }
  }

  const saved = await saveMeal(env.DB, userId, {
    name: analysis.name,
    description: intake.description || null,
    items: analysis.items,
    confidence: analysis.confidence,
    mealType: intake.mealType,
    consumedAt: intake.consumedAt,
    consumedDate: intake.consumedDate,
  }, timezone)
  return {
    status: 'saved',
    analysis,
    saved,
    response: {
      status: 'saved',
      ...analysisResponse(analysis),
      mealType: intake.mealType,
      ...saved,
    },
  }
}

export async function loadMealItems(db: D1Database, mealIds: string[]): Promise<Map<string, unknown[]>> {
  const result = new Map<string, unknown[]>()
  if (mealIds.length === 0) return result
  // D1 limits bound parameters. Keep headroom for platform changes while
  // still avoiding one item query per meal.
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

export async function loadSavedMealResponse(
  db: D1Database,
  userId: string,
  mealId: string,
): Promise<Record<string, unknown> | null> {
  const row = await db.prepare('SELECT * FROM meals WHERE id = ? AND user_id = ?')
    .bind(mealId, userId).first<Record<string, unknown>>()
  if (!row) return null
  const items = (await loadMealItems(db, [mealId])).get(mealId) ?? []
  return { status: 'saved', ...mealRow(row, items), questions: [] }
}

async function saveResolvedDraft(
  env: Env,
  userId: string,
  draft: MealDraft,
  analysis: MealAnalysis,
  timezone: string,
): Promise<SavedWorkflowResult> {
  const { saved, statements } = mealStatements(env.DB, userId, {
    name: analysis.name,
    description: draft.description,
    items: analysis.items,
    confidence: analysis.confidence,
    mealType: draft.mealType,
    consumedAt: draft.consumedAt,
    consumedDate: draft.consumedDate,
    id: draft.id,
  }, timezone)
  try {
    await env.DB.batch([...statements, deleteDraftStatement(env.DB, userId, draft.id)])
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const existing = await loadSavedMealResponse(env.DB, userId, draft.id)
    if (!existing) throw error
    return { status: 'saved', analysis, saved, response: existing }
  }
  return {
    status: 'saved',
    analysis,
    saved,
    response: {
      status: 'saved',
      ...analysisResponse(analysis),
      questions: [],
      mealType: draft.mealType,
      ...saved,
    },
  }
}

// Returns null only when neither the draft nor its idempotently-created meal
// exists. A retry after a successful commit returns the saved meal.
export async function resolveMealDraft(
  env: Env,
  userId: string,
  draftId: string,
  timezone: string,
  answers?: Record<string, string>,
): Promise<SavedWorkflowResult | null> {
  const draft = await getDraft(env.DB, userId, draftId)
  if (!draft) {
    const response = await loadSavedMealResponse(env.DB, userId, draftId)
    if (!response) return null
    const saved = {
      id: draftId,
      createdAt: String(response.createdAt),
      consumedAt: String(response.consumedAt),
      consumedDate: String(response.consumedDate),
    }
    return {
      status: 'saved',
      analysis: mealAnalysisFromResponse(response),
      saved,
      response,
    }
  }

  const analysis = answers && Object.keys(answers).length > 0
    ? (await analyzeMeal(env, {
      description: draft.description ?? '',
      prior: draft.analysis,
      answers,
    })).analysis
    : draft.analysis
  return saveResolvedDraft(env, userId, draft, analysis, timezone)
}

export async function inspectMealDraft(
  db: D1Database,
  userId: string,
  draftId: string,
): Promise<Record<string, unknown> | null> {
  const draft = await getDraft(db, userId, draftId)
  if (!draft) return null
  return {
    status: 'needs_clarification',
    draftId: draft.id,
    ...analysisResponse(draft.analysis),
    mealType: draft.mealType,
    consumedAt: draft.consumedAt,
    consumedDate: draft.consumedDate,
    createdAt: draft.createdAt,
  }
}

export async function refineSavedMeal(
  env: Env,
  userId: string,
  mealId: string,
  instruction: string,
): Promise<Record<string, unknown> | null> {
  const row = await env.DB.prepare('SELECT * FROM meals WHERE id = ? AND user_id = ?')
    .bind(mealId, userId).first<Record<string, unknown>>()
  if (!row) return null
  const currentItems = (await loadMealItems(env.DB, [mealId])).get(mealId) ?? []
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
  const next = (await analyzeMeal(env, {
    description: `Edit the saved meal using this instruction: ${instruction}`,
    prior,
    answers: { edit: instruction },
  })).analysis
  const totals = totalsFor(next.items)
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE meals SET name=?,calories=?,protein_g=?,carbs_g=?,fat_g=?,fiber_g=?,confidence=?,updated_at=?
       WHERE id=? AND user_id=?`,
    ).bind(next.name, totals.calories, totals.proteinG, totals.carbsG, totals.fatG, totals.fiberG, next.confidence, now, mealId, userId),
    env.DB.prepare('DELETE FROM meal_items WHERE meal_id=?').bind(mealId),
    ...next.items.map((item, position) => env.DB.prepare(
      `INSERT INTO meal_items (meal_id,position,name,quantity,calories,protein_g,carbs_g,fat_g,fiber_g)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(mealId, position, item.name, item.quantity, item.calories, item.proteinG, item.carbsG, item.fatG, item.fiberG)),
  ])
  return mealRow({
    ...row,
    name: next.name,
    calories: totals.calories,
    protein_g: totals.proteinG,
    carbs_g: totals.carbsG,
    fat_g: totals.fatG,
    fiber_g: totals.fiberG,
    confidence: next.confidence,
    updated_at: now,
  }, next.items)
}

function mealAnalysisFromResponse(response: Record<string, unknown>): MealAnalysis {
  return {
    name: String(response.name),
    items: Array.isArray(response.items) ? response.items as MealAnalysis['items'] : [],
    confidence: response.confidence === 'high' || response.confidence === 'medium' ? response.confidence : 'low',
    questions: [],
  }
}
