import { readFile } from 'node:fs/promises'
import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'

const baseURL = (process.env.EATER_BASE_URL ?? 'https://eater.onemany.workers.dev').replace(/\/$/, '')
const firebaseApiKey = process.env.FIREBASE_WEB_API_KEY?.trim()
const uid = process.env.EATER_AUDIT_UID?.trim()
const auditLimit = Math.max(1, Math.min(5000, Number(process.env.EATER_AUDIT_LIMIT ?? 5000)))
if (!firebaseApiKey) throw new Error('FIREBASE_WEB_API_KEY is required')
if (!uid) throw new Error('EATER_AUDIT_UID is required')

if (getApps().length === 0) {
  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
  const credential = credentialsPath
    ? cert(JSON.parse(await readFile(credentialsPath, 'utf8')))
    : applicationDefault()
  initializeApp({ credential })
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function object(value: unknown, name: string): Record<string, unknown> {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), `${name} is not an object`)
  return value as Record<string, unknown>
}

function array(value: unknown, name: string): unknown[] {
  check(Array.isArray(value), `${name} is not an array`)
  return value
}

function required(row: Record<string, unknown>, name: string, fields: Array<[string, 'string' | 'number' | 'boolean' | 'array' | 'object']>): void {
  for (const [field, type] of fields) {
    const value = row[field]
    const valid = type === 'array' ? Array.isArray(value) : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : typeof value === type
    check(valid, `${name}.${field} must be ${type}`)
  }
}

const customToken = await getAuth().createCustomToken(uid)
const tokenResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(firebaseApiKey)}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token: customToken, returnSecureToken: true }),
})
const tokenBody = await tokenResponse.json() as { idToken?: string; error?: { message?: string } }
check(tokenResponse.ok && tokenBody.idToken, `Firebase token exchange failed: ${tokenBody.error?.message ?? tokenResponse.status}`)

async function get(path: string): Promise<unknown> {
  const response = await fetch(`${baseURL}${path}`, {
    headers: { authorization: `Bearer ${tokenBody.idToken}`, 'x-timezone': 'America/New_York' },
  })
  const body = await response.text()
  check(response.ok, `GET ${path} returned ${response.status}: ${body.slice(0, 200)}`)
  return JSON.parse(body)
}

const meals = array(await get(`/meals?limit=${auditLimit}`), 'meals')
for (const [index, value] of meals.entries()) {
  const row = object(value, `meals[${index}]`)
  required(row, `meals[${index}]`, [['userId','string'],['createdAt','string'],['name','string'],['calories','number'],['proteinG','number'],['carbsG','number'],['fatG','number'],['confidence','string']])
  if (row.items != null) {
    for (const [itemIndex, itemValue] of array(row.items, `meals[${index}].items`).entries()) {
      required(object(itemValue, `meals[${index}].items[${itemIndex}]`), `meals[${index}].items[${itemIndex}]`, [['name','string'],['quantity','string'],['calories','number'],['proteinG','number'],['carbsG','number'],['fatG','number']])
    }
  }
}

const burns = array(await get('/burns?limit=5000'), 'burns')
for (const [index, value] of burns.entries()) required(object(value, `burns[${index}]`), `burns[${index}]`, [['userId','string'],['source','string'],['activityName','string'],['calories','number'],['createdAt','string']])

const daily = array(await get('/daily?limit=5000'), 'daily health')
for (const [index, value] of daily.entries()) required(object(value, `daily[${index}]`), `daily[${index}]`, [['userId','string'],['date','string'],['updatedAt','string']])

const bodyMetrics = array(await get('/body-metrics?limit=1000'), 'body metrics')
for (const [index, value] of bodyMetrics.entries()) required(object(value, `bodyMetrics[${index}]`), `bodyMetrics[${index}]`, [['userId','string'],['type','string'],['value','number'],['unit','string'],['measuredAt','string'],['source','string']])

const planned = array(await get('/planned-workouts?from=0000-00-00'), 'planned workouts')
for (const [index, value] of planned.entries()) required(object(value, `planned[${index}]`), `planned[${index}]`, [['userId','string'],['date','string'],['type','string'],['status','string'],['createdAt','string']])

const strength = array(await get('/strength-sessions?limit=5000'), 'strength sessions')
for (const [index, value] of strength.entries()) required(object(value, `strength[${index}]`), `strength[${index}]`, [['userId','string'],['date','string'],['createdAt','string'],['exercises','array'],['totalVolumeLb','number']])

const budgets = array(await get('/budgets?limit=5000'), 'budgets')
for (const [index, value] of budgets.entries()) required(object(value, `budgets[${index}]`), `budgets[${index}]`, [['date','string'],['budget','number']])
required(object(await get('/meals/today'), 'today meals'), 'today meals', [['calories','number'],['proteinG','number'],['carbsG','number'],['fatG','number'],['mealCount','number']])
required(object(await get('/budget/today'), 'today budget'), 'today budget', [['budget','number']])
object(await get('/settings'), 'settings')

const summaries = array(await get('/daily-summaries?limit=5000'), 'daily summaries')
for (const [index, value] of summaries.entries()) required(object(value, `summaries[${index}]`), `summaries[${index}]`, [['userId','string'],['date','string'],['calories','number'],['proteinG','number'],['carbsG','number'],['fatG','number'],['mealCount','number']])

const crews = array(await get('/crews'), 'crews')
for (const [index, value] of crews.entries()) required(object(value, `crews[${index}]`), `crews[${index}]`, [['id','string'],['name','string'],['memberCount','number'],['memberPreview','array']])
const mine = object(await get('/crews/mine'), 'my crew')
check(mine.crew === null || typeof mine.crew === 'object', 'my crew has an invalid crew value')
check(typeof mine.isAdmin === 'boolean', 'my crew is missing isAdmin')

const feed = array(await get('/crews/feed'), 'crew feed')
for (const [index, value] of feed.entries()) required(object(value, `feed[${index}]`), `feed[${index}]`, [['type','string'],['id','string'],['uid','string'],['createdAt','string'],['reactions','array'],['calories','number']])

if (mine.crew) {
  const crew = object(mine.crew, 'my crew.crew')
  required(crew, 'my crew.crew', [['id','string'],['name','string'],['members','array']])
  await get(`/crews/members/${encodeURIComponent(uid)}/profile`)
}

const challenges = array(await get('/challenges'), 'challenges')
for (const [index, value] of challenges.entries()) {
  const challenge = object(value, `challenges[${index}]`)
  required(challenge, `challenges[${index}]`, [['id','string'],['name','string'],['description','string'],['criteria','object'],['startDate','string'],['endDate','string'],['createdAt','string'],['joined','boolean'],['completed','boolean']])
  await get(`/challenges/${encodeURIComponent(String(challenge.id))}/progress`)
}

console.log(JSON.stringify({
  ok: true,
  meals: meals.length,
  burns: burns.length,
  dailyHealth: daily.length,
  bodyMetrics: bodyMetrics.length,
  plannedWorkouts: planned.length,
  strengthSessions: strength.length,
  dailySummaries: summaries.length,
  crewFeed: feed.length,
  challenges: challenges.length,
}))
