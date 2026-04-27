import { getDb, safeDocGet } from './db'
import { getDayRange, getLogicalDate } from './day-boundary'
import { stepsToCalories } from './calories'
import type { DayTotals } from '../types'

export type BudgetResult = {
  calories: number
  budgetSource: 'healthkit' | 'steps' | 'none'
}

export type MacroGoals = {
  mode: 'none' | 'ratios' | 'grams'
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  proteinRatio: number | null
  carbsRatio: number | null
  fatRatio: number | null
}

export async function computeTodayTotals(userId: string, tz?: string): Promise<DayTotals> {
  const { start, end } = getDayRange(tz)
  const db = getDb()

  const snapshot = await db
    .collection('meals')
    .where('userId', '==', userId)
    .where('createdAt', '>=', start)
    .where('createdAt', '<=', end)
    .get()

  const totals: DayTotals = {
    calories: 0,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    mealCount: snapshot.size,
  }

  snapshot.forEach((doc) => {
    const data = doc.data()
    totals.calories += data.calories ?? 0
    totals.proteinG += data.proteinG ?? 0
    totals.carbsG += data.carbsG ?? 0
    totals.fatG += data.fatG ?? 0
  })

  return totals
}

export async function computeTodayBudget(
  userId: string,
  tz?: string,
  opts: { snapshotToSummary?: boolean } = { snapshotToSummary: true },
): Promise<BudgetResult> {
  const { start, end } = getDayRange(tz)
  const logicalDate = getLogicalDate(new Date().toISOString(), tz)
  const db = getDb()

  const settingsDoc = await safeDocGet(db.collection('user_settings').doc(userId))
  const settingsData = settingsDoc.exists ? settingsDoc.data()! : {}
  const budgetSource = (settingsData.budgetSource as string) ?? 'manual'
  const dailySteps = (settingsData.dailySteps as number) ?? 0

  let totalBudget = 0
  let resolvedBudgetSource: 'healthkit' | 'steps' | 'none' = 'none'

  if (budgetSource === 'healthkit') {
    const budgetDoc = await safeDocGet(db.collection('daily_budgets').doc(`${userId}_${logicalDate}`))
    if (budgetDoc.exists) {
      totalBudget = (budgetDoc.data()!.budget as number) ?? 0
      resolvedBudgetSource = 'healthkit'
    }
  }

  if (totalBudget === 0 && dailySteps > 0) {
    const baselineCalories = stepsToCalories(dailySteps)

    const activitySnapshot = await db
      .collection('burns')
      .where('userId', '==', userId)
      .where('createdAt', '>=', start)
      .where('createdAt', '<=', end)
      .get()

    let activityCalories = 0
    activitySnapshot.forEach((doc) => {
      activityCalories += (doc.data().calories as number) ?? 0
    })

    totalBudget = baselineCalories + activityCalories
    resolvedBudgetSource = 'steps'
  }

  if (opts.snapshotToSummary && totalBudget > 0) {
    const summaryRef = db.collection('daily_summaries').doc(`${userId}_${logicalDate}`)
    summaryRef
      .set(
        {
          userId,
          date: logicalDate,
          budget: totalBudget,
          budgetSource: resolvedBudgetSource,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      )
      .catch((err) => console.error('budget snapshot error:', err))
  }

  return { calories: totalBudget, budgetSource: resolvedBudgetSource }
}

export type MacroGoalAmounts = {
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
}

/**
 * Resolve concrete gram targets from macro goals + budget.
 * - 'grams' mode → use stored gram values directly.
 * - 'ratios' mode → derive from budget calories. Calories per gram: P=4, C=4, F=9.
 * - 'none'   → all null.
 */
export function resolveMacroTargets(goals: MacroGoals, budgetCalories: number): MacroGoalAmounts {
  if (goals.mode === 'grams') {
    return {
      proteinG: goals.proteinG,
      carbsG: goals.carbsG,
      fatG: goals.fatG,
    }
  }
  if (goals.mode === 'ratios' && budgetCalories > 0) {
    const fromRatio = (ratio: number | null, calsPerGram: number) =>
      ratio != null ? Math.round((budgetCalories * (ratio / 100)) / calsPerGram) : null
    return {
      proteinG: fromRatio(goals.proteinRatio, 4),
      carbsG: fromRatio(goals.carbsRatio, 4),
      fatG: fromRatio(goals.fatRatio, 9),
    }
  }
  return { proteinG: null, carbsG: null, fatG: null }
}

export function computeRemaining(
  totals: DayTotals,
  budgetCalories: number,
  targets: MacroGoalAmounts,
) {
  return {
    caloriesRemaining: Math.max(0, budgetCalories - totals.calories),
    proteinGRemaining: targets.proteinG != null ? Math.max(0, targets.proteinG - totals.proteinG) : null,
    carbsGRemaining: targets.carbsG != null ? Math.max(0, targets.carbsG - totals.carbsG) : null,
    fatGRemaining: targets.fatG != null ? Math.max(0, targets.fatG - totals.fatG) : null,
  }
}

export async function getMacroGoals(userId: string): Promise<MacroGoals> {
  const db = getDb()
  const doc = await safeDocGet(db.collection('user_settings').doc(userId))
  const data = doc.exists ? doc.data()! : {}

  const validModes = ['none', 'ratios', 'grams'] as const
  const stored = data.macroGoalMode
  let mode: MacroGoals['mode']
  if (validModes.includes(stored as MacroGoals['mode'])) {
    mode = stored as MacroGoals['mode']
  } else if (data.proteinGoalG != null || data.carbsGoalG != null || data.fatGoalG != null) {
    mode = 'grams'
  } else {
    mode = 'none'
  }

  return {
    mode,
    proteinG: (data.proteinGoalG as number) ?? null,
    carbsG: (data.carbsGoalG as number) ?? null,
    fatG: (data.fatGoalG as number) ?? null,
    proteinRatio: (data.proteinRatio as number) ?? null,
    carbsRatio: (data.carbsRatio as number) ?? null,
    fatRatio: (data.fatRatio as number) ?? null,
  }
}
