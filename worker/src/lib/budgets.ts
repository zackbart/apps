import { budgetSourceFor, computeEffectiveBudget } from './calories'
import { parseJson } from './db'

export async function readBudgetSettings(db: D1Database, userId: string): Promise<Record<string, unknown>> {
  const row = await db.prepare('SELECT daily_steps,data_json FROM user_settings WHERE user_id=?')
    .bind(userId).first<{ daily_steps: number | null; data_json: string }>()
  const settings = parseJson<Record<string, unknown>>(row?.data_json,{})
  settings.dailySteps = row?.daily_steps ?? null
  return settings
}

export function budgetSnapshotStatement(
  db: D1Database,
  userId: string,
  date: string,
  computed: ReturnType<typeof computeEffectiveBudget>,
  updatedAt: string,
): D1PreparedStatement {
  if (computed.budget == null) {
    return db.prepare('DELETE FROM daily_budgets WHERE user_id=? AND date=?').bind(userId,date)
  }
  const budgetSource = budgetSourceFor(computed)
  return db.prepare(
    `INSERT INTO daily_budgets (user_id,date,budget,updated_at,data_json) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id,date) DO UPDATE SET budget=excluded.budget,updated_at=excluded.updated_at,data_json=excluded.data_json`,
  ).bind(userId,date,computed.budget,updatedAt,JSON.stringify({ ...computed, budgetSource }))
}

export async function computeBudgetForDate(db: D1Database, userId: string, date: string) {
  const [settings,health] = await Promise.all([
    readBudgetSettings(db,userId),
    db.prepare('SELECT steps,active_kcal FROM daily_health WHERE user_id=? AND date=?')
      .bind(userId,date).first<{ steps: number | null; active_kcal: number | null }>(),
  ])
  return computeEffectiveBudget({
    settings,
    healthSteps: health?.steps ?? null,
    activityCalories: health?.active_kcal ?? null,
  })
}

export async function refreshBudgetSnapshot(db: D1Database, userId: string, date: string): Promise<void> {
  const computed = await computeBudgetForDate(db,userId,date)
  await budgetSnapshotStatement(db,userId,date,computed,new Date().toISOString()).run()
}
