import { FieldValue } from 'firebase-admin/firestore'
import { getDb } from '../lib/db.js'
import { getLogicalDate } from '../lib/day-boundary.js'
import {
  computeRemaining,
  computeTodayBudget,
  computeTodayTotals,
  getMacroGoals,
  resolveMacroTargets,
} from '../lib/aggregates.js'
import type {
  DailySummary,
  EnduranceTarget,
  Meal,
  PlannedExercise,
  PlannedWorkout,
  PlannedWorkoutStatus,
  StrengthPlan,
  WorkoutType,
} from '../types.js'

export type ToolCtx = { userId: string; tz?: string; scopes: string[] }

export async function getTodaySummary(ctx: ToolCtx) {
  const [totals, budget, goals] = await Promise.all([
    computeTodayTotals(ctx.userId, ctx.tz),
    computeTodayBudget(ctx.userId, ctx.tz),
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
      fiberG: Math.round((totals.fiberG ?? 0) * 10) / 10,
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
  const doc = await db.collection('user_settings').doc(ctx.userId).get()
  const data = doc.exists ? doc.data()! : {}
  const goals = await getMacroGoals(ctx.userId)
  return {
    displayName: (data.displayName as string) ?? null,
    budgetSource: (data.budgetSource as string) ?? 'manual',
    macroGoals: goals,
  }
}

/**
 * Lists the user's planned (scheduled) workouts. These are self-authored
 * intentions. Status is filtered in memory so the query needs only the
 * userId+date index.
 */
export async function listPlannedWorkouts(
  ctx: ToolCtx,
  input: { status?: PlannedWorkoutStatus; from?: string; to?: string; limit?: number },
) {
  const db = getDb()
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200)

  let query = db
    .collection('planned_workouts')
    .where('userId', '==', ctx.userId)
    .orderBy('date', 'asc')

  if (input.from) query = query.where('date', '>=', input.from)
  if (input.to) query = query.where('date', '<=', input.to)

  const snapshot = await query.get()
  let workouts = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as PlannedWorkout[]
  if (input.status) workouts = workouts.filter((w) => w.status === input.status)

  return { plannedWorkouts: workouts.slice(0, limit) }
}

/**
 * Creates a planned workout for the user. Mirrors the iOS PlannedWorkoutService
 * shape so both clients operate on the same documents.
 */
export async function planWorkout(
  ctx: ToolCtx,
  input: {
    type: WorkoutType
    date?: string
    estimatedDurationMin?: number
    note?: string
    plannedTime?: string
    enduranceTarget?: {
      distanceMeters?: number
      targetPaceSecPerMi?: number
      goalTimeSec?: number
      kind?: string
    }
    strengthPlan?: {
      exercises: Array<{
        name: string
        sets: Array<{
          targetReps?: number
          targetWeightLb?: number
        }>
      }>
    }
  },
) {
  const db = getDb()
  const date = input.date ?? getLogicalDate(new Date().toISOString(), ctx.tz)

  const doc: Record<string, unknown> = {
    userId: ctx.userId,
    date,
    type: input.type,
    status: 'planned' satisfies PlannedWorkoutStatus,
    createdAt: new Date().toISOString(),
  }
  if (input.estimatedDurationMin && input.estimatedDurationMin > 0) {
    doc['estimatedDurationMin'] = Math.round(input.estimatedDurationMin)
  }
  const note = input.note?.trim()
  if (note) doc['note'] = note

  if (input.plannedTime) {
    doc['plannedTime'] = input.plannedTime
  }

  if (input.enduranceTarget) {
    const et = input.enduranceTarget
    const nested: EnduranceTarget = {}
    if (et.distanceMeters !== undefined) nested.distanceMeters = et.distanceMeters
    if (et.targetPaceSecPerMi !== undefined) nested.targetPaceSecPerMi = et.targetPaceSecPerMi
    if (et.goalTimeSec !== undefined) nested.goalTimeSec = et.goalTimeSec
    if (et.kind !== undefined) nested.kind = et.kind
    if (Object.keys(nested).length > 0) {
      doc['enduranceTarget'] = nested
    }
  }

  if (input.strengthPlan && input.strengthPlan.exercises.length > 0) {
    const nested: StrengthPlan = {
      exercises: input.strengthPlan.exercises.map(
        (e): PlannedExercise => ({
          name: e.name,
          sets: e.sets.map((s) => {
            const set: { targetReps?: number; targetWeightLb?: number } = {}
            if (s.targetReps !== undefined) set.targetReps = s.targetReps
            if (s.targetWeightLb !== undefined) set.targetWeightLb = s.targetWeightLb
            return set
          }),
        }),
      ),
    }
    doc['strengthPlan'] = nested
  }

  const ref = await db.collection('planned_workouts').add(doc)
  return { id: ref.id, ...doc } as PlannedWorkout
}

/** Marks a planned workout as completed (manual check-off). Owner-scoped. */
export async function completePlannedWorkout(ctx: ToolCtx, input: { id: string }) {
  const db = getDb()
  const ref = db.collection('planned_workouts').doc(input.id)
  const snap = await ref.get()
  if (!snap.exists || (snap.data() as PlannedWorkout).userId !== ctx.userId) return null

  // Idempotent: don't overwrite completedAt (or re-fire) on an already-resolved
  // workout. Only a still-planned workout transitions to completed.
  const current = snap.data() as PlannedWorkout
  if (current.status !== 'planned') {
    return { ...current, id: snap.id } as PlannedWorkout
  }

  // Mirror the iOS markCompleted() write: clear any pending suggestion so a
  // workout completed via MCP doesn't retain a stale suggestedBurnId.
  await ref.update({
    status: 'completed',
    completedAt: new Date().toISOString(),
    suggestedBurnId: FieldValue.delete(),
  })
  const updated = await ref.get()
  return { id: updated.id, ...updated.data() } as PlannedWorkout
}

/** Marks a planned workout as skipped. Owner-scoped, idempotent. */
export async function skipPlannedWorkout(ctx: ToolCtx, input: { id: string }) {
  const db = getDb()
  const ref = db.collection('planned_workouts').doc(input.id)
  const snap = await ref.get()
  if (!snap.exists || (snap.data() as PlannedWorkout).userId !== ctx.userId) return null

  const current = snap.data() as PlannedWorkout
  if (current.status !== 'planned') {
    return { ...current, id: snap.id } as PlannedWorkout
  }

  await ref.update({ status: 'skipped' satisfies PlannedWorkoutStatus })
  const updated = await ref.get()
  return { id: updated.id, ...updated.data() } as PlannedWorkout
}

/** Deletes a planned workout. Owner-scoped. */
export async function cancelPlannedWorkout(ctx: ToolCtx, input: { id: string }) {
  const db = getDb()
  const ref = db.collection('planned_workouts').doc(input.id)
  const snap = await ref.get()
  if (!snap.exists || (snap.data() as PlannedWorkout).userId !== ctx.userId) return null

  await ref.delete()
  return { id: input.id, deleted: true }
}
