import { Hono } from 'hono'
import { log } from 'evlog'
import { getDb, safeDocGet, safeTxGet } from '../lib/db.js'
import { FieldValue } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { getDayRange } from '../lib/day-boundary.js'
import type { AuthEnv } from '../types.js'

export const crews = new Hono<AuthEnv>()

const MAX_MEMBERS = 30
const BROWSE_LIMIT = 50
const MEMBER_PREVIEW_COUNT = 4
const ALLOWED_EMOJIS = ['❤️', '🔥', '😂', '👀', '💪', '👏']

// ─── Helpers ───────────────────────────────────────────────────────────────

/** Crew creation is admin-only. Admins are listed in ADMIN_UIDS (comma-separated Firebase uids). */
function isAdmin(uid: string): boolean {
  return (process.env.ADMIN_UIDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(uid)
}

/** Refresh the caller's own users/{uid} doc with their latest displayName + photoURL. */
async function refreshUserDoc(uid: string): Promise<void> {
  const db = getDb()
  try {
    const [settingsSnap, authUser] = await Promise.all([
      safeDocGet(db.collection('user_settings').doc(uid)),
      getAuth().getUser(uid),
    ])
    const settingsData = settingsSnap.exists ? settingsSnap.data()! : {}
    const displayName =
      (settingsData.displayName as string | undefined) ?? authUser.displayName ?? null
    const photoURL = authUser.photoURL ?? null
    await db
      .collection('users')
      .doc(uid)
      .set({ displayName, photoURL, updatedAt: new Date().toISOString() }, { merge: true })
  } catch (err) {
    // Best-effort helper (no request context) — standalone structured line.
    log.error('crews', `refreshUserDoc error: ${err instanceof Error ? err.message : String(err)}`)
  }
}

type CallerCrew = {
  crewId: string
  crewDoc: FirebaseFirestore.DocumentSnapshot
  memberSet: Set<string>
}

/** Resolve the caller's current crew. Returns null if not in any crew. */
async function resolveCallerCrew(uid: string): Promise<CallerCrew | null> {
  const db = getDb()
  const membershipSnap = await safeDocGet(db.collection('crew_memberships').doc(uid))
  if (!membershipSnap.exists) return null

  const crewId = membershipSnap.data()!.crewId as string
  const crewDoc = await safeDocGet(db.collection('crews').doc(crewId))
  if (!crewDoc.exists) return null

  const members = (crewDoc.data()!.members as string[]) ?? []
  return { crewId, crewDoc, memberSet: new Set(members) }
}

/** Firestore `in` filter value cap. MAX_MEMBERS happens to match today, but these
 *  are independent limits — chunking keeps the batch correct if a crew ever exceeds 30. */
const IN_QUERY_CHUNK = 30

type MemberDailyDocs = {
  meals: FirebaseFirestore.QueryDocumentSnapshot[]
  burns: FirebaseFirestore.QueryDocumentSnapshot[]
}

/**
 * Fetch today's meals + burns for many members in batched `in` queries (chunked to
 * Firestore's 30-value `in` cap), grouped by uid. Replaces the per-member fan-out:
 * 2 queries per chunk instead of 2 per member. Every uid in `uids` is present in the
 * returned map (empty arrays if the member logged nothing today). Reuses the existing
 * (userId, createdAt) composite index — `in` is served by the same index as `==`.
 */
async function fetchMembersDailyDocs(
  uids: string[],
  start: string,
  end: string,
): Promise<Map<string, MemberDailyDocs>> {
  const db = getDb()
  const result = new Map<string, MemberDailyDocs>()
  uids.forEach((uid) => result.set(uid, { meals: [], burns: [] }))
  if (uids.length === 0) return result

  const queries: Promise<void>[] = []
  for (let i = 0; i < uids.length; i += IN_QUERY_CHUNK) {
    const chunk = uids.slice(i, i + IN_QUERY_CHUNK)
    for (const collection of ['meals', 'burns'] as const) {
      queries.push(
        db
          .collection(collection)
          .where('userId', 'in', chunk)
          .where('createdAt', '>=', start)
          .where('createdAt', '<=', end)
          .get()
          .then((snap) => {
            snap.forEach((doc) => {
              const uid = doc.data().userId as string
              result.get(uid)?.[collection].push(doc)
            })
          }),
      )
    }
  }
  await Promise.all(queries)
  return result
}

type MemberToday = {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  mealCount: number
  burnedCalories: number
}

/** Reduce a member's day docs into today totals. */
function reduceMemberToday(docs: MemberDailyDocs): MemberToday {
  let calories = 0
  let proteinG = 0
  let carbsG = 0
  let fatG = 0
  docs.meals.forEach((doc) => {
    const d = doc.data()
    calories += (d.calories as number) ?? 0
    proteinG += (d.proteinG as number) ?? 0
    carbsG += (d.carbsG as number) ?? 0
    fatG += (d.fatG as number) ?? 0
  })

  let burnedCalories = 0
  docs.burns.forEach((doc) => {
    burnedCalories += (doc.data().calories as number) ?? 0
  })

  return {
    calories: Math.round(calories),
    proteinG: Math.round(proteinG),
    carbsG: Math.round(carbsG),
    fatG: Math.round(fatG),
    mealCount: docs.meals.length,
    burnedCalories: Math.round(burnedCalories),
  }
}

/** Compute today totals for a single member (used by the single-member profile route). */
async function computeMemberToday(uid: string, start: string, end: string): Promise<MemberToday> {
  const docs = await fetchMembersDailyDocs([uid], start, end)
  return reduceMemberToday(docs.get(uid)!)
}

// ─── Routes ────────────────────────────────────────────────────────────────

// GET / — browse joinable crews
crews.get('/', async (c) => {
  const db = getDb()
  try {
    const snapshot = await db.collection('crews').limit(BROWSE_LIMIT).get()

    const data = await Promise.all(
      snapshot.docs.map(async (doc) => {
        const d = doc.data()
        const members = (d.members as string[]) ?? []
        const previewUids = members.slice(0, MEMBER_PREVIEW_COUNT)

        const previewProfiles = await Promise.all(
          previewUids.map(async (uid) => {
            const userSnap = await safeDocGet(db.collection('users').doc(uid))
            if (userSnap.exists) {
              const u = userSnap.data()!
              return {
                displayName: (u.displayName as string | null) ?? null,
                photoURL: (u.photoURL as string | null) ?? null,
              }
            }
            return { displayName: null, photoURL: null }
          }),
        )

        return {
          id: doc.id,
          name: d.name as string,
          memberCount: members.length,
          memberPreview: previewProfiles,
        }
      }),
    )

    return c.json(data)
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'browseCrews' })
    return c.json([])
  }
})

// POST / — create a new crew
crews.post('/', async (c) => {
  const userId = c.get('userId')

  if (!isAdmin(userId)) {
    return c.json({ error: 'only an admin can create a crew' }, 403)
  }

  const body = await c.req.json()
  const rawName = typeof body.name === 'string' ? body.name.trim() : ''

  if (rawName.length === 0 || rawName.length > 50) {
    return c.json({ error: 'name must be between 1 and 50 characters' }, 400)
  }

  const db = getDb()
  const membershipRef = db.collection('crew_memberships').doc(userId)

  let crewId: string
  let crewData: Record<string, unknown>

  try {
    await db.runTransaction(async (tx) => {
      const membershipSnap = await safeTxGet(tx, membershipRef)
      if (membershipSnap.exists) {
        throw Object.assign(new Error('already in a crew'), { statusCode: 409 })
      }

      const crewRef = db.collection('crews').doc()
      crewId = crewRef.id
      const now = new Date().toISOString()
      crewData = {
        name: rawName,
        members: [userId],
        createdBy: userId,
        createdAt: now,
      }

      tx.set(crewRef, crewData)
      tx.set(membershipRef, { crewId, joinedAt: now })
    })
  } catch (err: unknown) {
    if (err instanceof Error && (err as NodeJS.ErrnoException & { statusCode?: number }).statusCode === 409) {
      return c.json({ error: 'already in a crew' }, 409)
    }
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'createCrew' })
    return c.json({ error: 'Internal Server Error' }, 500)
  }

  // Best-effort refresh user doc
  refreshUserDoc(userId).catch(() => {})

  return c.json({ id: crewId!, ...crewData! }, 201)
})

// POST /:id/join — join an existing crew
crews.post('/:id/join', async (c) => {
  const userId = c.get('userId')
  const crewId = c.req.param('id')
  const db = getDb()
  const membershipRef = db.collection('crew_memberships').doc(userId)
  const crewRef = db.collection('crews').doc(crewId)

  try {
    await db.runTransaction(async (tx) => {
      const [membershipSnap, crewSnap] = await Promise.all([
        safeTxGet(tx, membershipRef),
        safeTxGet(tx, crewRef),
      ])

      if (membershipSnap.exists) {
        throw Object.assign(new Error('already in a crew'), { statusCode: 409 })
      }
      if (!crewSnap.exists) {
        throw Object.assign(new Error('crew not found'), { statusCode: 404 })
      }

      const members = (crewSnap.data()!.members as string[]) ?? []
      if (members.length >= MAX_MEMBERS) {
        throw Object.assign(new Error('crew is full'), { statusCode: 409 })
      }

      const now = new Date().toISOString()
      tx.update(crewRef, { members: FieldValue.arrayUnion(userId) })
      tx.set(membershipRef, { crewId, joinedAt: now })
    })
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode
    if (statusCode === 409) {
      return c.json({ error: (err as Error).message }, 409)
    }
    if (statusCode === 404) {
      return c.json({ error: 'crew not found' }, 404)
    }
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'joinCrew' })
    return c.json({ error: 'Internal Server Error' }, 500)
  }

  // Best-effort refresh user doc
  refreshUserDoc(userId).catch(() => {})

  return c.json({ ok: true })
})

// POST /leave — leave the caller's current crew
crews.post('/leave', async (c) => {
  const userId = c.get('userId')
  const db = getDb()
  const membershipRef = db.collection('crew_memberships').doc(userId)

  try {
    await db.runTransaction(async (tx) => {
      const membershipSnap = await safeTxGet(tx, membershipRef)
      if (!membershipSnap.exists) {
        throw Object.assign(new Error('not in a crew'), { statusCode: 404 })
      }

      const crewId = membershipSnap.data()!.crewId as string
      const crewRef = db.collection('crews').doc(crewId)
      const crewSnap = await safeTxGet(tx, crewRef)

      // If this is the last member, delete the orphaned crew doc instead of
      // leaving an empty crew visible in the browse list.
      const members = (crewSnap.exists ? (crewSnap.data()!.members as string[]) : []) || []
      const remaining = members.filter((m) => m !== userId)
      if (crewSnap.exists && remaining.length === 0) {
        tx.delete(crewRef)
      } else {
        tx.update(crewRef, { members: FieldValue.arrayRemove(userId) })
      }
      tx.delete(membershipRef)
    })
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode
    if (statusCode === 404) {
      return c.json({ error: 'not in a crew' }, 404)
    }
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'leaveCrew' })
    return c.json({ error: 'Internal Server Error' }, 500)
  }

  return c.json({ ok: true })
})

// GET /mine — current crew with today totals for all members
crews.get('/mine', async (c) => {
  const userId = c.get('userId')
  const tz = c.req.header('X-Timezone') || undefined
  const { start, end } = getDayRange(tz)

  try {
    const callerCrew = await resolveCallerCrew(userId)

    // Best-effort refresh caller's own user doc
    refreshUserDoc(userId).catch(() => {})

    if (!callerCrew) {
      return c.json({ crew: null, isAdmin: isAdmin(userId) })
    }

    const { crewId, crewDoc, memberSet } = callerCrew
    const d = crewDoc.data()!
    const members = (d.members as string[]) ?? []

    // Fetch user docs and today totals in parallel. Member day docs come from
    // batched `in` queries (2 per chunk) instead of 2 queries per member.
    const db = getDb()
    const [userSnaps, memberDocs] = await Promise.all([
      Promise.all(members.map((uid) => safeDocGet(db.collection('users').doc(uid)))),
      fetchMembersDailyDocs(members, start, end),
    ])

    const memberData = members.map((uid, i) => {
      const userSnap = userSnaps[i]!
      const u = userSnap.exists ? userSnap.data()! : {}
      return {
        uid,
        displayName: (u.displayName as string | null) ?? null,
        photoURL: (u.photoURL as string | null) ?? null,
        today: reduceMemberToday(memberDocs.get(uid)!),
      }
    })

    return c.json({
      crew: {
        id: crewId,
        name: d.name as string,
        members: memberData,
      },
      isAdmin: isAdmin(userId),
    })
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getMine' })
    return c.json({ error: 'Internal Server Error' }, 500)
  }
})

// GET /feed — today's meals + burns across all crew members, sorted desc
crews.get('/feed', async (c) => {
  const userId = c.get('userId')
  const tz = c.req.header('X-Timezone') || undefined
  const { start, end } = getDayRange(tz)

  try {
    const callerCrew = await resolveCallerCrew(userId)
    if (!callerCrew) {
      return c.json([])
    }

    const { crewDoc } = callerCrew
    const members = (crewDoc.data()!.members as string[]) ?? []
    const db = getDb()

    // Fetch member day docs (batched `in` queries, 2 per chunk) and user docs in parallel.
    const [memberDocs, userSnaps] = await Promise.all([
      fetchMembersDailyDocs(members, start, end),
      Promise.all(members.map((uid) => safeDocGet(db.collection('users').doc(uid)))),
    ])
    const userMap = new Map<string, { displayName: string | null; photoURL: string | null }>()
    members.forEach((uid, i) => {
      const snap = userSnaps[i]!
      const u = snap.exists ? snap.data()! : {}
      userMap.set(uid, {
        displayName: (u.displayName as string | null) ?? null,
        photoURL: (u.photoURL as string | null) ?? null,
      })
    })

    // Build feed items
    type FeedItem = {
      type: 'meal' | 'burn'
      id: string
      uid: string
      memberName: string | null
      memberPhotoURL: string | null
      createdAt: string
      reactions: Array<{ uid: string; emoji: string }>
      [key: string]: unknown
    }

    const feedItems: FeedItem[] = []

    for (const uid of members) {
      const { meals: mealsSnap, burns: burnsSnap } = memberDocs.get(uid)!
      const member = userMap.get(uid) ?? { displayName: null, photoURL: null }

      mealsSnap.forEach((doc) => {
        const d = doc.data()
        feedItems.push({
          type: 'meal',
          id: doc.id,
          uid,
          memberName: member.displayName,
          memberPhotoURL: member.photoURL,
          createdAt: d.createdAt as string,
          name: d.name as string,
          calories: Math.round((d.calories as number) ?? 0),
          proteinG: Math.round((d.proteinG as number) ?? 0),
          carbsG: Math.round((d.carbsG as number) ?? 0),
          fatG: Math.round((d.fatG as number) ?? 0),
          mealType: (d.mealType as string | null) ?? null,
          items: (d.items as unknown[] | null) ?? null,
          description: (d.description as string | null) ?? null,
          portionNotes: (d.portionNotes as string | null) ?? null,
          reactions: [],
        })
      })

      burnsSnap.forEach((doc) => {
        const d = doc.data()
        feedItems.push({
          type: 'burn',
          id: doc.id,
          uid,
          memberName: member.displayName,
          memberPhotoURL: member.photoURL,
          createdAt: d.createdAt as string,
          activityName: d.activityName as string,
          calories: Math.round((d.calories as number) ?? 0),
          durationMinutes: d.durationMinutes != null ? Math.round(d.durationMinutes as number) : null,
          source: d.source as string,
          reactions: [],
        })
      })
    }

    // Sort by createdAt descending, with a stable id tiebreaker so ties are
    // deterministic regardless of batched-query result order.
    feedItems.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))

    // Fetch reactions for all item ids (chunked in batches of 30)
    const allIds = feedItems.map((item) => item.id)
    if (allIds.length > 0) {
      const reactionDocs: FirebaseFirestore.QueryDocumentSnapshot[] = []
      for (let i = 0; i < allIds.length; i += 30) {
        const batch = allIds.slice(i, i + 30)
        const reactSnap = await db
          .collection('reactions')
          .where('targetId', 'in', batch)
          .get()
        reactSnap.forEach((doc) => reactionDocs.push(doc))
      }

      // Build a map: targetId -> reactions[]. Scope to THIS crew so reactions
      // left while in a different crew (e.g. on a shared item) never leak in.
      const crewId = crewDoc.id
      const reactionMap = new Map<string, Array<{ uid: string; emoji: string }>>()
      reactionDocs.forEach((doc) => {
        const r = doc.data()
        if ((r.crewId as string) !== crewId) return
        const targetId = r.targetId as string
        if (!reactionMap.has(targetId)) reactionMap.set(targetId, [])
        reactionMap.get(targetId)!.push({ uid: r.uid as string, emoji: r.emoji as string })
      })

      // Attach reactions to feed items
      feedItems.forEach((item) => {
        item.reactions = reactionMap.get(item.id) ?? []
      })
    }

    return c.json(feedItems)
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getFeed' })
    return c.json({ error: 'Internal Server Error' }, 500)
  }
})

// GET /members/:uid/profile — view another member's profile
crews.get('/members/:uid/profile', async (c) => {
  const callerId = c.get('userId')
  const targetUid = c.req.param('uid')
  const tz = c.req.header('X-Timezone') || undefined
  const { start, end } = getDayRange(tz)

  try {
    const callerCrew = await resolveCallerCrew(callerId)
    if (!callerCrew || !callerCrew.memberSet.has(targetUid)) {
      return c.json({ error: 'not in your crew' }, 403)
    }

    const db = getDb()
    const [userSnap, today, recentMealsSnap, recentBurnsSnap] = await Promise.all([
      safeDocGet(db.collection('users').doc(targetUid)),
      computeMemberToday(targetUid, start, end),
      db
        .collection('meals')
        .where('userId', '==', targetUid)
        .orderBy('createdAt', 'desc')
        .limit(20)
        .get(),
      db
        .collection('burns')
        .where('userId', '==', targetUid)
        .orderBy('createdAt', 'desc')
        .limit(10)
        .get(),
    ])

    const u = userSnap.exists ? userSnap.data()! : {}
    const profile = {
      uid: targetUid,
      displayName: (u.displayName as string | null) ?? null,
      photoURL: (u.photoURL as string | null) ?? null,
    }

    const recentMeals = recentMealsSnap.docs.map((doc) => {
      const d = doc.data()
      return {
        id: doc.id,
        userId: d.userId as string,
        createdAt: d.createdAt as string,
        name: d.name as string,
        description: (d.description as string | null) ?? null,
        calories: Math.round((d.calories as number) ?? 0),
        proteinG: Math.round((d.proteinG as number) ?? 0),
        carbsG: Math.round((d.carbsG as number) ?? 0),
        fatG: Math.round((d.fatG as number) ?? 0),
        confidence: d.confidence as 'low' | 'medium' | 'high',
        portionNotes: (d.portionNotes as string | null) ?? null,
        items: (d.items as unknown[] | null) ?? null,
        mealType: (d.mealType as string | null) ?? null,
      }
    })

    const recentBurns = recentBurnsSnap.docs.map((doc) => {
      const d = doc.data()
      return {
        id: doc.id,
        userId: d.userId as string,
        source: d.source as string,
        activityName: d.activityName as string,
        calories: Math.round((d.calories as number) ?? 0),
        durationMinutes: d.durationMinutes != null ? Math.round(d.durationMinutes as number) : null,
        createdAt: d.createdAt as string,
        externalId: (d.externalId as string | null) ?? null,
      }
    })

    return c.json({ profile, today, recentMeals, recentBurns })
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'getMemberProfile' })
    return c.json({ error: 'Internal Server Error' }, 500)
  }
})

// POST /reactions — toggle an emoji reaction on a meal or burn
crews.post('/reactions', async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json()
  const { targetType, targetId, emoji } = body as {
    targetType?: string
    targetId?: string
    emoji?: string
  }

  if (targetType !== 'meal' && targetType !== 'burn') {
    return c.json({ error: "targetType must be 'meal' or 'burn'" }, 400)
  }
  if (!targetId || typeof targetId !== 'string' || targetId.length > 200 || targetId.includes('/')) {
    return c.json({ error: 'targetId is invalid' }, 400)
  }
  if (!emoji || !ALLOWED_EMOJIS.includes(emoji)) {
    return c.json({ error: `emoji must be one of: ${ALLOWED_EMOJIS.join(' ')}` }, 400)
  }

  const db = getDb()
  const collection = targetType === 'meal' ? 'meals' : 'burns'

  try {
    // Verify the target doc exists and the owner shares the caller's crew
    const targetSnap = await safeDocGet(db.collection(collection).doc(targetId))
    if (!targetSnap.exists) {
      return c.json({ error: `${targetType} not found` }, 404)
    }

    const targetOwnerId = targetSnap.data()!.userId as string

    const callerCrew = await resolveCallerCrew(userId)
    if (!callerCrew || !callerCrew.memberSet.has(targetOwnerId)) {
      return c.json({ error: 'target owner is not in your crew' }, 403)
    }

    const docId = `${targetType}_${targetId}_${userId}`
    const reactionRef = db.collection('reactions').doc(docId)
    const existing = await safeDocGet(reactionRef)

    let reacted: boolean
    if (existing.exists && (existing.data()!.emoji as string) === emoji) {
      // Same emoji → un-react
      await reactionRef.delete()
      reacted = false
    } else {
      // New or different emoji → set/overwrite
      await reactionRef.set({
        targetType,
        targetId,
        crewId: callerCrew.crewId,
        uid: userId,
        emoji,
        createdAt: new Date().toISOString(),
      })
      reacted = true
    }

    return c.json({ reacted, emoji })
  } catch (err) {
    c.get('log')?.error(err instanceof Error ? err : new Error(String(err)), { op: 'postReaction' })
    return c.json({ error: 'Internal Server Error' }, 500)
  }
})
