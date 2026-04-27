import { getDb, safeDocGet } from '../lib/db'
import { getLogicalDate } from '../lib/day-boundary'
import {
  computeRemaining,
  computeTodayBudget,
  computeTodayTotals,
  getMacroGoals,
  resolveMacroTargets,
} from '../lib/aggregates'
import type { Burn, DailySummary, Meal } from '../types'

export type ToolCtx = { userId: string; tz?: string }

export async function getTodaySummary(ctx: ToolCtx) {
  const [totals, budget, goals] = await Promise.all([
    computeTodayTotals(ctx.userId, ctx.tz),
    computeTodayBudget(ctx.userId, ctx.tz, { snapshotToSummary: false }),
    getMacroGoals(ctx.userId),
  ])
  const targets = resolveMacroTargets(goals, budget.calories)
  const remaining = computeRemaining(totals, budget.calories, targets)

  return {
    date: getLogicalDate(new Date().toISOString(), ctx.tz),
    totals: {
      calories: Math.round(totals.calories),
      proteinG: Math.round(totals.proteinG * 10) / 10,
      carbsG: Math.round(totals.carbsG * 10) / 10,
      fatG: Math.round(totals.fatG * 10) / 10,
      mealCount: totals.mealCount,
    },
    budget: {
      calories: budget.calories,
      source: budget.budgetSource,
    },
    goals: {
      mode: goals.mode,
      proteinG: targets.proteinG,
      carbsG: targets.carbsG,
      fatG: targets.fatG,
    },
    remaining: {
      calories: remaining.caloriesRemaining,
      proteinG: remaining.proteinGRemaining,
      carbsG: remaining.carbsGRemaining,
      fatG: remaining.fatGRemaining,
    },
  }
}

export async function listMeals(
  ctx: ToolCtx,
  input: { limit?: number; before?: string; after?: string },
) {
  const db = getDb()
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100)

  let query = db
    .collection('meals')
    .where('userId', '==', ctx.userId)
    .orderBy('createdAt', 'desc')
    .limit(limit)

  if (input.before) query = query.where('createdAt', '<', input.before)
  if (input.after) query = query.where('createdAt', '>=', input.after)

  const snapshot = await query.get()
  const meals = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Meal[]
  const last = meals[meals.length - 1]
  return {
    meals,
    nextCursor: meals.length === limit && last ? last.createdAt : null,
  }
}

export async function getMeal(ctx: ToolCtx, input: { id: string }) {
  const db = getDb()
  const snap = await safeDocGet(db.collection('meals').doc(input.id))
  if (!snap.exists) return null
  const data = snap.data() as Omit<Meal, 'id'>
  if (data.userId !== ctx.userId) return null
  return { id: snap.id, ...data } as Meal
}

export async function listDailySummaries(
  ctx: ToolCtx,
  input: { from?: string; to?: string; limit?: number },
) {
  const db = getDb()
  const limit = Math.min(Math.max(input.limit ?? 30, 1), 365)

  let query = db
    .collection('daily_summaries')
    .where('userId', '==', ctx.userId)
    .orderBy('date', 'desc')
    .limit(limit)

  if (input.from) query = query.where('date', '>=', input.from)
  if (input.to) query = query.where('date', '<=', input.to)

  const snapshot = await query.get()
  const days = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as DailySummary[]
  return { days }
}

export async function getProfile(ctx: ToolCtx) {
  const db = getDb()
  const doc = await safeDocGet(db.collection('user_settings').doc(ctx.userId))
  const data = doc.exists ? doc.data()! : {}
  const goals = await getMacroGoals(ctx.userId)
  return {
    displayName: (data.displayName as string) ?? null,
    budgetSource: (data.budgetSource as string) ?? 'manual',
    macroGoals: goals,
  }
}

export async function listRecentBurns(ctx: ToolCtx, input: { limit?: number }) {
  const db = getDb()
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100)
  const snapshot = await db
    .collection('burns')
    .where('userId', '==', ctx.userId)
    .orderBy('createdAt', 'desc')
    .limit(limit)
    .get()
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as Burn[]
}
