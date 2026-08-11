import type { Confidence, MealAnalysis, MealItem } from '../types'
import { totalsFor } from './ai'
import { getLogicalDate } from './time'
import { parseJson } from './db'

export interface SaveMealInput {
  name: string
  description: string | null
  items: MealItem[]
  confidence: Confidence
  mealType?: string | null
  consumedAt?: string
  // Overrides the derived local day. Draft confirmation passes the value
  // captured at intake so a later confirm keeps the original day bucket.
  consumedDate?: string
  id?: string
}

export interface SavedMeal {
  id: string
  createdAt: string
  consumedAt: string
  consumedDate: string
}

// Builds the insert statements without executing them, so callers can add
// their own statements (e.g. a draft delete) to the same atomic batch.
export function mealStatements(
  db: D1Database,
  userId: string,
  input: SaveMealInput,
  timezone: string,
): { saved: SavedMeal; statements: D1PreparedStatement[] } {
  const id = input.id ?? crypto.randomUUID()
  const createdAt = new Date().toISOString()
  const consumedAt = input.consumedAt ?? createdAt
  const consumedDate = input.consumedDate ?? getLogicalDate(consumedAt, timezone)
  const totals = totalsFor(input.items)
  const statements = [
    db
      .prepare(
        `INSERT INTO meals
          (id, user_id, name, description, calories, protein_g, carbs_g, fat_g, fiber_g, confidence, portion_notes, meal_type, created_at, consumed_at, consumed_date, updated_at, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, '{}')`,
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
        consumedAt,
        consumedDate,
        createdAt,
      ),
    ...input.items.map((item, position) =>
      db
        .prepare(
          `INSERT INTO meal_items
            (meal_id, position, name, quantity, calories, protein_g, carbs_g, fat_g, fiber_g)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, position, item.name, item.quantity, item.calories, item.proteinG, item.carbsG, item.fatG, item.fiberG),
    ),
  ]
  return { saved: { id, createdAt, consumedAt, consumedDate }, statements }
}

// A batch that inserts a meal with a known id fails this way when a
// concurrent request already saved it, which is how draft resolution stays
// idempotent instead of minting a second meal.
export function isUniqueViolation(error: unknown): boolean {
  const messages = [error, error instanceof Error ? error.cause : undefined]
    .map((value) => (value instanceof Error ? value.message : typeof value === 'string' ? value : ''))
  return messages.some((message) => /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(message))
}

export async function saveMeal(
  db: D1Database,
  userId: string,
  input: SaveMealInput,
  timezone: string,
): Promise<SavedMeal> {
  const { saved, statements } = mealStatements(db, userId, input, timezone)
  await db.batch(statements)
  return saved
}

// A draft is an analysis parked for clarification: the server holds the
// state, so any channel can answer questions without round-tripping the
// analysis. Drafts exist only while questions are unresolved.
export interface MealDraft {
  id: string
  userId: string
  description: string | null
  analysis: MealAnalysis
  consumedAt: string
  consumedDate: string
  mealType: string | null
  createdAt: string
  updatedAt: string
}

export async function createDraft(
  db: D1Database,
  userId: string,
  input: {
    description: string | null
    analysis: MealAnalysis
    consumedAt: string
    consumedDate: string
    mealType?: string | null
  },
): Promise<MealDraft> {
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await db.prepare(
    `INSERT INTO meal_drafts (id, user_id, description, analysis_json, consumed_at, consumed_date, meal_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, userId, input.description, JSON.stringify(input.analysis), input.consumedAt, input.consumedDate, input.mealType ?? null, now, now).run()
  return {
    id, userId, description: input.description, analysis: input.analysis,
    consumedAt: input.consumedAt, consumedDate: input.consumedDate,
    mealType: input.mealType ?? null, createdAt: now, updatedAt: now,
  }
}

export async function getDraft(db: D1Database, userId: string, id: string): Promise<MealDraft | null> {
  const row = await db.prepare('SELECT * FROM meal_drafts WHERE id = ? AND user_id = ?')
    .bind(id, userId).first<Record<string, unknown>>()
  if (!row) return null
  return {
    id: String(row.id),
    userId: String(row.user_id),
    description: row.description == null ? null : String(row.description),
    analysis: parseJson<MealAnalysis>(row.analysis_json, { name: '', items: [], confidence: 'low', questions: [] }),
    consumedAt: String(row.consumed_at),
    consumedDate: String(row.consumed_date),
    mealType: row.meal_type == null ? null : String(row.meal_type),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

export function deleteDraftStatement(db: D1Database, userId: string, id: string): D1PreparedStatement {
  return db.prepare('DELETE FROM meal_drafts WHERE id = ? AND user_id = ?').bind(id, userId)
}
