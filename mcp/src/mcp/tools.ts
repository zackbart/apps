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
  Burn,
  Challenge,
  DailySummary,
  Meal,
  PlannedWorkout,
  PlannedWorkoutStatus,
  WorkoutType,
} from '../types.js'

export type ToolCtx = { userId: string; tz?: string }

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
  const snap = await db.collection('meals').doc(input.id).get()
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
  const doc = await db.collection('user_settings').doc(ctx.userId).get()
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

/**
 * Lists active and upcoming challenges with the user's progress on each one.
 * Read-only: does not write the `completed` flag back to challenge_participants
 * (the iOS/web clients do that when the user opens the challenge view).
 */
export async function listChallengeProgress(ctx: ToolCtx) {
  const db = getDb()
  const today = getLogicalDate(new Date().toISOString(), ctx.tz)

  const challengesSnap = await db
    .collection('challenges')
    .where('endDate', '>=', today)
    .orderBy('endDate', 'asc')
    .orderBy('startDate', 'asc')
    .get()

  if (challengesSnap.empty) return { challenges: [] }

  const challenges = challengesSnap.docs.map((doc) => {
    const d = doc.data()
    return {
      id: doc.id,
      name: d.name as string,
      description: d.description as string,
      criteria: d.criteria as Challenge['criteria'],
      startDate: d.startDate as string,
      endDate: d.endDate as string,
    }
  })

  const participantDocs = await Promise.all(
    challenges.map((c) =>
      db.collection('challenge_participants').doc(`${c.id}_${ctx.userId}`).get(),
    ),
  )

  const minStart = challenges.reduce((m, c) => (c.startDate < m ? c.startDate : m), today)
  const summariesSnap = await db
    .collection('daily_summaries')
    .where('userId', '==', ctx.userId)
    .where('date', '>=', minStart)
    .where('date', '<=', today)
    .get()

  const summariesByDate = new Map<string, { mealCount: number; proteinG: number }>()
  summariesSnap.forEach((doc) => {
    const data = doc.data()
    summariesByDate.set(data.date as string, {
      mealCount: (data.mealCount as number) ?? 0,
      proteinG: (data.proteinG as number) ?? 0,
    })
  })

  return {
    challenges: challenges.map((c, i) => {
      const participant = participantDocs[i]!
      const joined = participant.exists
      const pData = joined ? participant.data()! : null

      let progress: {
        qualifyingDays: number
        targetDays: number
        totalDays: number
        daysElapsed: number
      } | null = null

      if (joined && c.startDate <= today) {
        const effectiveEnd = c.endDate < today ? c.endDate : today
        const dates: string[] = []
        const startD = new Date(c.startDate + 'T12:00:00Z')
        const endD = new Date(effectiveEnd + 'T12:00:00Z')
        for (let cur = new Date(startD); cur <= endD; cur.setDate(cur.getDate() + 1)) {
          dates.push(cur.toISOString().slice(0, 10))
        }
        let qualifyingDays = 0
        for (const date of dates) {
          const s = summariesByDate.get(date)
          if (c.criteria.type === 'logging_streak' && (s?.mealCount ?? 0) > 0) qualifyingDays++
          else if (c.criteria.type === 'protein_target' && (s?.proteinG ?? 0) >= (c.criteria.targetG ?? 0))
            qualifyingDays++
        }
        progress = {
          qualifyingDays,
          targetDays: c.criteria.targetDays,
          totalDays: c.criteria.totalDays ?? dates.length,
          daysElapsed: dates.length,
        }
      }

      return {
        ...c,
        joined,
        joinedAt: pData ? (pData.joinedAt as string) : null,
        completed: progress ? progress.qualifyingDays >= progress.targetDays : false,
        progress,
      }
    }),
  }
}

/**
 * Lists the user's planned (scheduled) workouts. These are self-authored
 * intentions, distinct from actual completed workouts in `list_recent_burns`.
 * Status is filtered in memory so the query needs only the userId+date index.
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
  input: { type: WorkoutType; date?: string; estimatedDurationMin?: number; note?: string },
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

/** Deletes a planned workout. Owner-scoped. */
export async function cancelPlannedWorkout(ctx: ToolCtx, input: { id: string }) {
  const db = getDb()
  const ref = db.collection('planned_workouts').doc(input.id)
  const snap = await ref.get()
  if (!snap.exists || (snap.data() as PlannedWorkout).userId !== ctx.userId) return null

  await ref.delete()
  return { id: input.id, deleted: true }
}

/**
 * Lists the user's third-party provider connections (Strava, etc.).
 * Tokens are NEVER returned — only the provider name and sync metadata.
 */
export async function listConnections(ctx: ToolCtx) {
  const db = getDb()
  const snapshot = await db.collection('connections').where('userId', '==', ctx.userId).get()
  return {
    connections: snapshot.docs.map((doc) => {
      const d = doc.data()
      return {
        provider: d.provider as string,
        athleteId: (d.athleteId as string) ?? null,
        lastSyncedAt: (d.lastSyncedAt as string) ?? null,
      }
    }),
  }
}
