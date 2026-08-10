import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'

const execFileAsync = promisify(execFile)
const baseURL = (process.env.EATER_BASE_URL ?? 'https://eater.onemany.workers.dev').replace(/\/$/, '')
const firebaseApiKey = process.env.FIREBASE_WEB_API_KEY?.trim()
const runAI = process.env.SMOKE_AI === '1'
const imagePath = process.env.SMOKE_IMAGE_PATH?.trim()

if (!firebaseApiKey) throw new Error('FIREBASE_WEB_API_KEY is required')
if (getApps().length === 0) {
  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
  const credential = credentialsPath
    ? cert(JSON.parse(await readFile(credentialsPath, 'utf8')))
    : applicationDefault()
  initializeApp({ credential })
}

const uid = `ios-smoke-${Date.now()}`
const timezone = 'America/New_York'
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: timezone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date())
const createdMealIds = new Set<string>()
let idToken = ''

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function request<T>(path: string, init: RequestInit = {}, expected = 200): Promise<T> {
  const response = await fetch(`${baseURL}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${idToken}`,
      'content-type': 'application/json',
      'x-timezone': timezone,
      ...init.headers,
    },
  })
  const body = await response.text()
  if (response.status !== expected) throw new Error(`${init.method ?? 'GET'} ${path}: expected ${expected}, got ${response.status}: ${body.slice(0, 300)}`)
  return (body ? JSON.parse(body) : {}) as T
}

async function exchangeCustomToken(customToken: string): Promise<string> {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(firebaseApiKey!)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
  })
  const body = await response.json() as { idToken?: string; error?: { message?: string } }
  if (!response.ok || !body.idToken) throw new Error(`Firebase token exchange failed: ${body.error?.message ?? response.status}`)
  return body.idToken
}

async function cleanup(): Promise<void> {
  await getAuth().deleteUser(uid).catch(() => undefined)
  const sql = [
    `DELETE FROM reactions WHERE user_id='${uid}'`,
    `DELETE FROM challenge_participants WHERE user_id='${uid}'`,
    `DELETE FROM crew_memberships WHERE user_id='${uid}'`,
    `DELETE FROM inbound_messages WHERE user_id='${uid}'`,
    `DELETE FROM users WHERE id='${uid}'`,
  ].join('; ') + ';'
  await execFileAsync('npx', ['wrangler', 'd1', 'execute', 'DB', '--remote', `--command=${sql}`], {
    cwd: new URL('..', import.meta.url),
  }).catch((error) => {
    console.error('D1 smoke-user cleanup failed:', error instanceof Error ? error.message : error)
  })
}

try {
  const unauthenticated = await fetch(`${baseURL}/settings`)
  check(unauthenticated.status === 401, `Unauthenticated request returned ${unauthenticated.status}`)

  await getAuth().createUser({ uid, displayName: 'iOS Smoke Test' })
  idToken = await exchangeCustomToken(await getAuth().createCustomToken(uid))

  const initialSettings = await request<Record<string, unknown>>('/settings')
  check(typeof initialSettings === 'object', 'Settings response is invalid')

  const settings = await request<Record<string, unknown>>('/settings', {
    method: 'PATCH',
    body: JSON.stringify({
      hasSeenOnboarding: true,
      budgetSource: 'healthkit',
      macroGoalMode: 'ratios',
      proteinRatio: 30,
      carbsRatio: 40,
      fatRatio: 30,
      healthKitAuthorized: true,
    }),
  })
  check(settings.hasSeenOnboarding === true, 'Onboarding setting did not persist')

  const stepSettings = await request<{ steps: number; calories: number }>('/settings/steps', {
    method: 'POST',
    body: JSON.stringify({ steps: 4321 }),
  })
  check(stepSettings.steps === 4321 && stepSettings.calories > 0, 'Step settings response is invalid')
  const loadedSteps = await request<{ steps: number; calories: number }>('/settings/steps')
  check(loadedSteps.steps === 4321, 'Step settings did not reload')

  const burnId = `${uid}-burn`
  const health = await request<{ synced: number }>('/health/sync', {
    method: 'POST',
    body: JSON.stringify({
      dailyHealth: [{ date: today, basalKcal: 1500, activeKcal: 320, steps: 4321, exerciseMinutes: 30, updatedAt: new Date().toISOString() }],
      dailyBudgets: [{ date: today, budget: 1820, updatedAt: new Date().toISOString() }],
      burns: [{ id: burnId, source: 'healthkit', activityName: 'Walking', calories: 120, durationMinutes: 30, createdAt: new Date().toISOString(), externalId: burnId }],
      bodyMetrics: [{ id: `${uid}-weight`, type: 'weight', value: 180, unit: 'lb', measuredAt: new Date().toISOString(), source: 'healthkit', externalId: `${uid}-weight` }],
    }),
  })
  check(health.synced === 4, `Health sync wrote ${health.synced} records instead of 4`)

  const dailyHealth = await request<Array<{ date: string }>>('/daily?limit=5')
  const burns = await request<Array<{ id: string; calories: number }>>('/burns?limit=5')
  const bodyMetrics = await request<Array<{ id: string; value: number }>>('/body-metrics?limit=5')
  const budgets = await request<Array<{ date: string; budget: number }>>('/budgets?limit=5')
  const todayBudget = await request<{ budget: number }>('/budget/today')
  check(dailyHealth.some((value) => value.date === today), 'Daily Health record is missing')
  check(burns.some((value) => value.id === burnId && value.calories === 120), 'Burn record is missing')
  check(bodyMetrics.some((value) => value.id === `${uid}-weight`), 'Body metric is missing')
  check(budgets.some((value) => value.date === today && value.budget === 1820), 'Daily budget is missing')
  check(todayBudget.budget === 1820, 'Today budget is incorrect')

  const plannedId = `${uid}-planned`
  const planned = await request<{ id: string; status: string }>(`/planned-workouts/${plannedId}`, {
    method: 'PUT',
    body: JSON.stringify({ id: plannedId, date: today, type: 'walk', status: 'planned', estimatedDurationMin: 30, createdAt: new Date().toISOString() }),
  })
  check(planned.id === plannedId && planned.status === 'planned', 'Planned workout response is invalid')
  const plannedList = await request<Array<{ id: string }>>(`/planned-workouts?from=${today}&to=${today}`)
  check(plannedList.some((value) => value.id === plannedId), 'Planned workout did not reload')

  const strengthId = `${uid}-strength`
  const strength = await request<{ id: string; totalVolumeLb: number }>(`/strength-sessions/${strengthId}`, {
    method: 'PUT',
    body: JSON.stringify({
      id: strengthId,
      date: today,
      createdAt: new Date().toISOString(),
      durationMinutes: 20,
      totalVolumeLb: 1200,
      exercises: [{ name: 'Squat', sets: [{ reps: 10, weightLb: 120, rpe: 7 }] }],
    }),
  })
  check(strength.id === strengthId && strength.totalVolumeLb === 1200, 'Strength session response is invalid')
  const strengthList = await request<Array<{ id: string }>>('/strength-sessions?limit=5')
  check(strengthList.some((value) => value.id === strengthId), 'Strength session did not reload')

  const analysis = {
    name: 'Smoke Test Meal',
    items: [{ name: 'Test food', quantity: '1 serving', calories: 250, proteinG: 20, carbsG: 25, fatG: 8, fiberG: 3 }],
    calories: 250,
    proteinG: 20,
    carbsG: 25,
    fatG: 8,
    fiberG: 3,
    confidence: 'high',
    questions: [],
  }
  const confirmed = await request<{ id: string; saved: boolean }>('/meals/confirm', {
    method: 'POST',
    body: JSON.stringify({ analysis, description: 'Smoke test meal', mealType: 'lunch' }),
  })
  check(confirmed.saved && confirmed.id, 'Meal confirmation did not save')
  createdMealIds.add(confirmed.id)

  const meals = await request<Array<{ id: string; items: unknown[] }>>('/meals?limit=10')
  check(meals.some((value) => value.id === confirmed.id && Array.isArray(value.items)), 'Saved meal did not reload')
  const summary = await request<{ calories: number; mealCount: number }>('/meals/today')
  check(summary.mealCount >= 1 && summary.calories >= 250, 'Today meal summary is invalid')
  const summaries = await request<Array<{ date: string }>>('/daily-summaries?limit=5')
  check(summaries.some((value) => value.date === today), 'Daily summary is missing')

  const relogged = await request<{ id: string }>(`/meals/relog/${confirmed.id}`, { method: 'POST', body: '{}' })
  check(relogged.id && relogged.id !== confirmed.id, 'Meal relog did not create a new meal')
  createdMealIds.add(relogged.id)

  if (runAI) {
    const ai = await request<{ id?: string; saved: boolean; items: unknown[]; calories: number }>('/meals/analyze', {
      method: 'POST',
      body: JSON.stringify({ description: 'Two large scrambled eggs cooked with one teaspoon of butter' }),
    }, 200)
    check(Array.isArray(ai.items) && ai.items.length > 0 && ai.calories > 0, 'AI meal analysis is invalid')
    if (ai.saved && ai.id) createdMealIds.add(ai.id)

    if (imagePath) {
      const image = await readFile(imagePath)
      const imageAI = await request<{ id?: string; saved: boolean; items: unknown[]; calories: number }>('/meals/analyze', {
        method: 'POST',
        body: JSON.stringify({ imageBase64: image.toString('base64'), mimeType: 'image/png', description: 'Production image transport smoke test' }),
      })
      check(Array.isArray(imageAI.items) && imageAI.items.length > 0 && imageAI.calories > 0, 'AI image analysis is invalid')
      if (imageAI.saved && imageAI.id) createdMealIds.add(imageAI.id)
    }
  }

  await request<unknown>('/profile')
  await request<unknown>('/crews')
  await request<unknown>('/crews/mine')
  await request<unknown>('/crews/feed')
  await request<unknown>('/challenges')

  for (const mealId of createdMealIds) await request(`/meals/${mealId}`, { method: 'DELETE' })
  createdMealIds.clear()
  await request(`/planned-workouts/${plannedId}`, { method: 'DELETE' })
  await request('/health', { method: 'DELETE' })

  console.log(JSON.stringify({ ok: true, baseURL, auth: true, d1: true, health: true, meals: true, workouts: true, socialReads: true, ai: runAI, imageAI: runAI && !!imagePath }))
} finally {
  if (idToken) {
    for (const mealId of createdMealIds) await request(`/meals/${mealId}`, { method: 'DELETE' }).catch(() => undefined)
  }
  await cleanup()
}
