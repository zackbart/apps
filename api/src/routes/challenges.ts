import { Hono } from 'hono'
import { getDb, safeDocGet, safeTxGet } from '../lib/db.js'
import { getLogicalDate } from '../lib/day-boundary.js'
import type { AuthEnv, Challenge, ChallengeProgress } from '../types.js'

const challenges = new Hono<AuthEnv>()

// GET / — list active and upcoming challenges
challenges.get('/', async (c) => {
  const userId = c.get('userId')
  const tz = c.req.header('X-Timezone') || undefined
  const today = getLogicalDate(new Date().toISOString(), tz)
  const db = getDb()

  // Active or upcoming: endDate >= today
  // Firestore requires first orderBy to match the inequality field
  const snapshot = await db
    .collection('challenges')
    .where('endDate', '>=', today)
    .orderBy('endDate', 'asc')
    .orderBy('startDate', 'asc')
    .get()

  const challengeIds = snapshot.docs.map((doc) => doc.id)

  // Batch-fetch participation for current user
  const participantDocs = await Promise.all(
    challengeIds.map((id) =>
      safeDocGet(db.collection('challenge_participants').doc(`${id}_${userId}`)),
    ),
  )

  const data = snapshot.docs.map((doc, i) => {
    const d = doc.data()
    const participant = participantDocs[i]!
    const joined = participant.exists
    const pData = joined ? participant.data()! : null
    return {
      id: doc.id,
      name: d.name as string,
      description: d.description as string,
      criteria: d.criteria as Challenge['criteria'],
      startDate: d.startDate as string,
      endDate: d.endDate as string,
      createdAt: d.createdAt as string,
      joined,
      completed: joined ? (pData!.completed as boolean) : false,
    }
  })

  return c.json(data)
})

// POST /:id/join — join a challenge
challenges.post('/:id/join', async (c) => {
  const userId = c.get('userId')
  const challengeId = c.req.param('id')
  const tz = c.req.header('X-Timezone') || undefined
  const today = getLogicalDate(new Date().toISOString(), tz)
  const db = getDb()

  // Verify challenge exists and hasn't ended
  const challengeDoc = await safeDocGet(db.collection('challenges').doc(challengeId))
  if (!challengeDoc.exists) {
    return c.json({ error: 'Challenge not found' }, 404)
  }

  const challenge = challengeDoc.data()!
  if ((challenge.endDate as string) < today) {
    return c.json({ error: 'Challenge has ended' }, 400)
  }

  // Use deterministic doc ID for idempotency
  const participantRef = db
    .collection('challenge_participants')
    .doc(`${challengeId}_${userId}`)

  const existing = await safeDocGet(participantRef)
  if (existing.exists) {
    return c.json({ ok: true, alreadyJoined: true })
  }

  await participantRef.set({
    challengeId,
    userId,
    joinedAt: new Date().toISOString(),
    completed: false,
    completedAt: null,
  })

  return c.json({ ok: true, alreadyJoined: false })
})

// GET /:id/progress — get current user's challenge progress
challenges.get('/:id/progress', async (c) => {
  const userId = c.get('userId')
  const challengeId = c.req.param('id')
  const tz = c.req.header('X-Timezone') || undefined
  const today = getLogicalDate(new Date().toISOString(), tz)
  const db = getDb()

  // Fetch challenge
  const challengeDoc = await safeDocGet(db.collection('challenges').doc(challengeId))
  if (!challengeDoc.exists) {
    return c.json({ error: 'Challenge not found' }, 404)
  }

  const d = challengeDoc.data()!
  const challenge: Challenge = {
    id: challengeDoc.id,
    name: d.name as string,
    description: d.description as string,
    criteria: d.criteria as Challenge['criteria'],
    startDate: d.startDate as string,
    endDate: d.endDate as string,
    createdAt: d.createdAt as string,
  }

  // Fetch participation
  const participantDoc = await safeDocGet(
    db.collection('challenge_participants').doc(`${challengeId}_${userId}`),
  )

  const joined = participantDoc.exists
  const pData = joined ? participantDoc.data()! : null

  if (!joined) {
    const result: ChallengeProgress = {
      challenge,
      joined: false,
      joinedAt: null,
      completed: false,
      completedAt: null,
      progress: null,
    }
    return c.json(result)
  }

  // Challenge hasn't started yet — no progress to compute
  if (challenge.startDate > today) {
    const result: ChallengeProgress = {
      challenge,
      joined: true,
      joinedAt: pData!.joinedAt as string,
      completed: false,
      completedAt: null,
      progress: {
        qualifyingDays: 0,
        targetDays: challenge.criteria.targetDays,
        totalDays: challenge.criteria.totalDays ?? 0,
        daysElapsed: 0,
        details: [],
      },
    }
    return c.json(result)
  }

  // Compute progress from daily_summaries
  const effectiveEnd = challenge.endDate < today ? challenge.endDate : today
  const summariesSnapshot = await db
    .collection('daily_summaries')
    .where('userId', '==', userId)
    .where('date', '>=', challenge.startDate)
    .where('date', '<=', effectiveEnd)
    .get()

  // Index summaries by date
  const summariesByDate = new Map<string, { mealCount: number; proteinG: number }>()
  summariesSnapshot.forEach((doc) => {
    const data = doc.data()
    summariesByDate.set(data.date as string, {
      mealCount: (data.mealCount as number) ?? 0,
      proteinG: (data.proteinG as number) ?? 0,
    })
  })

  // Generate all dates in the challenge window up to today
  const dates: string[] = []
  const startD = new Date(challenge.startDate + 'T12:00:00Z')
  const endD = new Date(effectiveEnd + 'T12:00:00Z')
  for (let cursor = new Date(startD); cursor <= endD; cursor.setDate(cursor.getDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10))
  }

  const { criteria } = challenge
  const totalDays = criteria.totalDays ?? dates.length

  const details = dates.map((date) => {
    const summary = summariesByDate.get(date)
    let met = false

    if (criteria.type === 'logging_streak') {
      met = (summary?.mealCount ?? 0) > 0
    } else if (criteria.type === 'protein_target') {
      met = (summary?.proteinG ?? 0) >= (criteria.targetG ?? 0)
    }

    return { date, met }
  })

  const qualifyingDays = details.filter((d) => d.met).length
  const completed = qualifyingDays >= criteria.targetDays

  // Mark completed if newly achieved (transaction to avoid race condition)
  if (completed && !pData!.completed) {
    const participantRef = db
      .collection('challenge_participants')
      .doc(`${challengeId}_${userId}`)
    await db.runTransaction(async (tx) => {
      const fresh = await safeTxGet(tx, participantRef)
      if (fresh.exists && !fresh.data()!.completed) {
        tx.update(participantRef, { completed: true, completedAt: new Date().toISOString() })
      }
    })
  }

  const result: ChallengeProgress = {
    challenge,
    joined: true,
    joinedAt: pData!.joinedAt as string,
    completed,
    completedAt: completed
      ? (pData!.completedAt as string) ?? new Date().toISOString()
      : null,
    progress: {
      qualifyingDays,
      targetDays: criteria.targetDays,
      totalDays,
      daysElapsed: dates.length,
      details,
    },
  }

  return c.json(result)
})

export { challenges }
